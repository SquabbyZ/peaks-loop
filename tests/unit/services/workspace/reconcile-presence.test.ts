// tests/unit/services/workspace/reconcile-presence.test.ts
//
// Idempotent presence-lease migration for `peaks workspace reconcile`:
// validates the canonical active-skill.json, migrates legacy presence markers
// into canonical lease files, writes a migration receipt, and reports typed
// conflicts instead of silently falling back on corrupted input.
//
// Dimensions covered:
//   - behavior:    conflict codes, idempotent early return, receipt accumulation, defaults
//   - integration: real canonical directory tree and lease files on a temp project root
//   - a11y:        typed conflict codes and human-readable messages on malformed input
// Omitted:
//   - render: no formatted output surface; results are structured objects

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { reconcilePresenceLeases } from '../../../../src/services/workspace/reconcile-presence.js';

declareDimensions(
  'tests/unit/services/workspace/reconcile-presence.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'no formatted output; results are plain structured objects' }]
);

const SID = 'reconcile-session';

describe('Scenario: behavior — reconcilePresenceLeases conflicts and idempotence', () => {
  let root: string;
  let sessionRoot: string;
  let leasesDir: string;
  let receiptPath: string;
  let canonicalPath: string;

  const writeAt = (rel: string, content: string): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-presence-unit-'));
    const runtimeRoot = join(root, '.peaks', '_runtime');
    sessionRoot = join(runtimeRoot, SID);
    leasesDir = join(sessionRoot, 'leases');
    receiptPath = join(sessionRoot, 'migrations', 'presence-v1.json');
    canonicalPath = join(runtimeRoot, 'active-skill.json');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when no presence markers exist, should return early and be idempotent across calls', () => {
    // given: a project with no canonical or legacy presence files
    // when: reconcilePresenceLeases runs twice for the same session
    // then: both calls report zero migration and the canonical tree is created
    const first = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });
    const second = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(first).toEqual({
      conflicts: [],
      legacyPresence: false,
      migratedCount: 0,
      createdCount: 0,
      receiptPath: null
    });
    expect(second).toEqual(first);
    expect(existsSync(leasesDir)).toBe(true);
    expect(existsSync(join(sessionRoot, 'presence-index'))).toBe(true);
    expect(existsSync(join(sessionRoot, 'migrations'))).toBe(true);
    expect(readdirSync(leasesDir)).toEqual([]);
  });

  it('when canonical active-skill.json is malformed JSON, should record PEAKS_GRAPH_CORRUPTED and ignore valid legacy', () => {
    // given: malformed canonical JSON plus a valid legacy marker
    // when: reconcilePresenceLeases runs
    // then: a typed corruption conflict is returned, no lease is created, legacyPresence is false
    writeAt('.peaks/_runtime/active-skill.json', '{broken');
    writeAt('.peaks/_runtime/legacy-active-skill.json', JSON.stringify({ skill: 'peaks-code' }));

    const result = reconcilePresenceLeases({
      projectRoot: root,
      sessionId: SID,
      callerId: 'reconcile-caller'
    });

    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.code).toBe('PEAKS_GRAPH_CORRUPTED');
    expect(result.conflicts[0]?.source).toBe(canonicalPath);
    expect(result.conflicts[0]?.message.startsWith('JSON malformed: ')).toBe(true);
    expect(result.legacyPresence).toBe(false);
    expect(result.createdCount).toBe(0);
    expect(result.migratedCount).toBe(0);
    expect(result.receiptPath).toBeNull();
    expect(readdirSync(leasesDir)).toEqual([]);
    expect(existsSync(receiptPath)).toBe(false);
  });

  it('when canonical active-skill.json has a non-string skill, should report canonical malformed', () => {
    // given: canonical JSON whose skill field is a number
    // when: reconcilePresenceLeases runs
    // then: the malformed conflict is reported with the canonical message
    writeAt('.peaks/_runtime/active-skill.json', JSON.stringify({ skill: 42 }));

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result.conflicts).toEqual([
      {
        code: 'PEAKS_GRAPH_CORRUPTED',
        source: canonicalPath,
        message: 'canonical active-skill.json malformed'
      }
    ]);
    expect(result.legacyPresence).toBe(false);
    expect(result.createdCount).toBe(0);
  });

  it('when canonical active-skill.json parses to null, should still report malformed', () => {
    // given: canonical JSON whose top-level value is null
    // when: reconcilePresenceLeases runs
    // then: the optional-chain guard treats it as malformed
    writeAt('.peaks/_runtime/active-skill.json', 'null');

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.code).toBe('PEAKS_GRAPH_CORRUPTED');
    expect(result.conflicts[0]?.message).toBe('canonical active-skill.json malformed');
    expect(result.legacyPresence).toBe(false);
  });

  it('when a valid canonical marker and prior receipt exist without legacy markers, should preserve migratedCount', () => {
    // given: a valid canonical marker and a receipt recording four prior migrations
    // when: reconcilePresenceLeases runs
    // then: no conflict occurs and the prior count is returned with no new receipt path
    writeAt('.peaks/_runtime/active-skill.json', JSON.stringify({ skill: 'peaks-code' }));
    writeAt(
      `.peaks/_runtime/${SID}/migrations/presence-v1.json`,
      JSON.stringify({ migratedCount: 4 })
    );

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result).toEqual({
      conflicts: [],
      legacyPresence: false,
      migratedCount: 4,
      createdCount: 0,
      receiptPath: null
    });
  });

  it('when the prior receipt is unparseable, should treat migratedCount as zero', () => {
    // given: a receipt containing invalid JSON
    // when: reconcilePresenceLeases runs
    // then: the unreadable count falls back to zero
    writeAt(`.peaks/_runtime/${SID}/migrations/presence-v1.json`, '{broken');

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result.migratedCount).toBe(0);
    expect(result.createdCount).toBe(0);
  });

  it('when the prior receipt has a non-numeric migratedCount, should treat it as zero', () => {
    // given: a receipt whose migratedCount field is a string
    // when: reconcilePresenceLeases runs
    // then: the non-numeric count falls back to zero
    writeAt(
      `.peaks/_runtime/${SID}/migrations/presence-v1.json`,
      JSON.stringify({ migratedCount: 'many' })
    );

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result.migratedCount).toBe(0);
    expect(result.createdCount).toBe(0);
  });
});

describe('Scenario: integration — reconcilePresenceLeases migration over the filesystem', () => {
  let root: string;
  let runtimeRoot: string;
  let sessionRoot: string;
  let leasesDir: string;
  let receiptPath: string;
  let legacyPath: string;

  const writeAt = (rel: string, content: string): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-presence-fs-'));
    runtimeRoot = join(root, '.peaks', '_runtime');
    sessionRoot = join(runtimeRoot, SID);
    leasesDir = join(sessionRoot, 'leases');
    receiptPath = join(sessionRoot, 'migrations', 'presence-v1.json');
    legacyPath = join(runtimeRoot, 'legacy-active-skill.json');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when a legacy marker exists, should create a canonical lease with caller skill and write a receipt', () => {
    // given: a legacy marker naming a skill and a caller-supplied callerId
    // when: reconcilePresenceLeases runs
    // then: one lease file and a receipt are written with matching metadata
    writeAt('.peaks/_runtime/legacy-active-skill.json', JSON.stringify({ skill: 'peaks-review' }));

    const result = reconcilePresenceLeases({
      projectRoot: root,
      sessionId: SID,
      callerId: 'my-caller'
    });

    expect(result.conflicts).toEqual([]);
    expect(result.legacyPresence).toBe(true);
    expect(result.createdCount).toBe(1);
    expect(result.migratedCount).toBe(1);
    expect(result.receiptPath).toBe(receiptPath);
    expect(existsSync(receiptPath)).toBe(true);

    const leaseFiles = readdirSync(leasesDir);
    expect(leaseFiles).toHaveLength(1);
    expect(leaseFiles[0]).toMatch(/^presence-my-caller-wf-migrated-[0-9a-z]+\.json$/);
    const lease = JSON.parse(readFileSync(join(leasesDir, leaseFiles[0] ?? ''), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(lease.callerId).toBe('my-caller');
    expect(lease.skill).toBe('peaks-review');
    expect(lease.status).toBe('preparing');
    expect(lease.depth).toBe(0);
    expect(lease.schemaVersion).toBe(1);
    expect(lease.graphRef).toBe(`graphs/${String(lease.workflowId)}.json`);
    expect(String(lease.startedAt)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(String(lease.lastHeartbeat)).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, unknown>;
    expect(receipt.schemaVersion).toBe(1);
    expect(receipt.migratedCount).toBe(1);
    expect(receipt.sources).toEqual([legacyPath]);
    expect(String(receipt.ts)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('when the legacy marker omits skill and callerId, should fall back to defaults', () => {
    // given: a legacy marker with no skill field and no callerId option
    // when: reconcilePresenceLeases runs
    // then: the lease uses peaks-code and migrated-caller defaults
    writeAt('.peaks/_runtime/legacy-active-skill.json', JSON.stringify({ active: true }));

    const result = reconcilePresenceLeases({ projectRoot: root, sessionId: SID });

    expect(result.createdCount).toBe(1);
    const leaseFiles = readdirSync(leasesDir);
    expect(leaseFiles).toHaveLength(1);
    expect(leaseFiles[0]).toMatch(/^presence-migrated-caller-wf-migrated-[0-9a-z]+\.json$/);
    const lease = JSON.parse(readFileSync(join(leasesDir, leaseFiles[0] ?? ''), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(lease.callerId).toBe('migrated-caller');
    expect(lease.skill).toBe('peaks-code');
  });

  it('when a malformed legacy marker is migrated, should record PEAKS_LEASE_IO_FAILED and write nothing', () => {
    // given: a legacy marker whose content is not valid JSON
    // when: reconcilePresenceLeases runs
    // then: the I/O conflict is reported and no lease or receipt is written
    writeAt('.peaks/_runtime/legacy-active-skill.json', '{not json');

    const result = reconcilePresenceLeases({
      projectRoot: root,
      sessionId: SID,
      callerId: 'my-caller'
    });

    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.code).toBe('PEAKS_LEASE_IO_FAILED');
    expect(result.conflicts[0]?.source).toBe(legacyPath);
    expect(result.conflicts[0]?.message.length).toBeGreaterThan(0);
    expect(result.legacyPresence).toBe(true);
    expect(result.createdCount).toBe(0);
    expect(result.migratedCount).toBe(0);
    expect(result.receiptPath).toBeNull();
    expect(readdirSync(leasesDir)).toEqual([]);
    expect(existsSync(receiptPath)).toBe(false);
  });

  it('when invoked again with the same legacy marker, should accumulate migratedCount from the receipt', () => {
    // given: a legacy marker migrated once already
    // when: reconcilePresenceLeases runs a second time
    // then: the receipt count is read and incremented on the second migration
    writeAt('.peaks/_runtime/legacy-active-skill.json', JSON.stringify({ skill: 'peaks-code' }));
    const first = reconcilePresenceLeases({
      projectRoot: root,
      sessionId: SID,
      callerId: 'my-caller'
    });
    const second = reconcilePresenceLeases({
      projectRoot: root,
      sessionId: SID,
      callerId: 'my-caller'
    });

    expect(first.migratedCount).toBe(1);
    expect(second.createdCount).toBe(1);
    expect(second.legacyPresence).toBe(true);
    expect(second.migratedCount).toBe(2);
    expect(second.receiptPath).toBe(receiptPath);
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, unknown>;
    expect(receipt.migratedCount).toBe(2);
    expect(readdirSync(leasesDir).length).toBeGreaterThanOrEqual(1);
  });
});
