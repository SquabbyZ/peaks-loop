// tests/unit/services/workspace/migrate-1-4-1-service.test.ts
//
// R004 cleanup for projects upgraded 1.4.1 → 1.4.2: plans and applies moves
// of legacy per-session and per-request artifacts from `.peaks/<sid>/` into
// the canonical `.peaks/_runtime/<sid>/` tree, classifying identical copies,
// content mismatches, and empty legacy directory cleanup.
//
// Dimensions covered:
//   - behavior:    plan reasons, hashes, move/skip/conflict handling, error reporting
//   - integration: real filesystem trees under a temp project root
// Omitted:
//   - render: no formatted output surface; results are structured objects
//   - a11y:   no human-visible text or exit codes in this module

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  applyMigrate1_4_1,
  planMigrate1_4_1
} from '../../../../src/services/workspace/migrate-1-4-1-service.js';

declareDimensions(
  'tests/unit/services/workspace/migrate-1-4-1-service.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const SID = '2026-06-04-session-89f7cb';

const sha = (content: string): string => createHash('sha256').update(content).digest('hex');

describe('Scenario: behavior — planMigrate1_4_1 classification', () => {
  let root: string;

  const writeAt = (rel: string, content = 'body'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-141-plan-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when .peaks is missing, should return an empty plan and a no-op apply result', () => {
    // given: a project root without a .peaks directory
    // when: both plan and apply run
    // then: both report empty collections and apply reports applied true
    const plan = planMigrate1_4_1(root);
    const applied = applyMigrate1_4_1(root);

    expect(plan).toEqual({
      plan: [],
      applied: false,
      movedCount: 0,
      conflictCount: 0,
      deletedEmptyDirs: [],
      errors: []
    });
    expect(applied).toEqual({
      plan: [],
      applied: true,
      movedCount: 0,
      conflictCount: 0,
      deletedEmptyDirs: [],
      errors: []
    });
  });

  it('when .peaks holds skipped, hidden, and non-session entries, should enumerate only dated session dirs', () => {
    // given: a valid legacy session plus memory, hidden, mismatched, and _runtime entries
    // when: planMigrate1_4_1 scans the tree
    // then: only the dated session dir contributes plan entries
    writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'tech');
    writeAt('.peaks/memory/rd/tech-doc.md', 'memory');
    writeAt('.peaks/.hidden/rd/tech-doc.md', 'hidden');
    writeAt('.peaks/notes/rd/tech-doc.md', 'notes');
    writeAt(`.peaks/_runtime/${SID}/rd/tech-doc.md`, 'runtime');

    const result = planMigrate1_4_1(root);

    expect(result.plan.map((p) => p.sessionId)).toEqual([SID]);
    expect(result.plan.map((p) => p.relativePath)).toEqual(['rd/tech-doc.md']);
  });

  it('when legacy per-session artifacts exist, should plan legacy-only entries with sha256 and canonical targets', () => {
    // given: two legacy per-session artifacts of different content
    // when: planMigrate1_4_1 builds the plan
    // then: each entry records its hash and canonical destination
    const tech = writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'tech body');
    const findings = writeAt(`.peaks/${SID}/qa/security-findings.md`, 'findings body');

    const result = planMigrate1_4_1(root);
    const byPath = new Map(result.plan.map((p) => [p.relativePath, p]));

    expect(result.applied).toBe(false);
    expect(result.conflictCount).toBe(0);
    expect(byPath.get('rd/tech-doc.md')).toEqual({
      sessionId: SID,
      relativePath: 'rd/tech-doc.md',
      from: tech,
      to: join(root, '.peaks', '_runtime', SID, 'rd', 'tech-doc.md'),
      sha256: sha('tech body'),
      reason: 'legacy-only'
    });
    expect(byPath.get('qa/security-findings.md')).toEqual({
      sessionId: SID,
      relativePath: 'qa/security-findings.md',
      from: findings,
      to: join(root, '.peaks', '_runtime', SID, 'qa', 'security-findings.md'),
      sha256: sha('findings body'),
      reason: 'legacy-only'
    });
  });

  it('when a canonical copy has identical content, should mark it identical-content-already-canonical', () => {
    // given: the same content at the legacy and canonical locations
    // when: planMigrate1_4_1 builds the plan
    // then: the entry reason is identical-content-already-canonical with no conflicts
    writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'same');
    writeAt(`.peaks/_runtime/${SID}/rd/tech-doc.md`, 'same');

    const result = planMigrate1_4_1(root);

    expect(result.plan).toHaveLength(1);
    expect(result.plan[0]?.reason).toBe('identical-content-already-canonical');
    expect(result.conflictCount).toBe(0);
  });

  it('when a canonical copy has different content, should mark content-mismatch and count the conflict', () => {
    // given: different content at the legacy and canonical locations
    // when: planMigrate1_4_1 builds the plan
    // then: the entry is a content mismatch and conflictCount is one
    writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'legacy');
    writeAt(`.peaks/_runtime/${SID}/rd/tech-doc.md`, 'canonical');

    const result = planMigrate1_4_1(root);

    expect(result.plan).toHaveLength(1);
    expect(result.plan[0]?.reason).toBe('content-mismatch');
    expect(result.plan[0]?.sha256).toBe(sha('legacy'));
    expect(result.conflictCount).toBe(1);
  });

  it('when requests dirs contain rid filenames, should plan matching test-cases and test-reports', () => {
    // given: request files across roles with valid and invalid names plus matching artifacts
    // when: planMigrate1_4_1 builds the plan
    // then: only artifacts for discovered rids are planned
    writeAt(`.peaks/${SID}/rd/requests/001-r001.md`, 'request one');
    writeAt(`.peaks/${SID}/qa/requests/002-r002.md`, 'request two');
    writeAt(`.peaks/${SID}/qa/requests/notes.md`, 'not a rid');
    writeAt(`.peaks/${SID}/qa/requests/003-r003.txt`, 'wrong extension');
    writeAt(`.peaks/${SID}/qa/test-cases/r001.md`, 'case one');
    writeAt(`.peaks/${SID}/qa/test-reports/r002.md`, 'report two');
    writeAt(`.peaks/${SID}/qa/test-cases/r999.md`, 'unknown rid');

    const result = planMigrate1_4_1(root);
    const paths = result.plan.map((p) => p.relativePath).sort();

    expect(paths).toEqual(['qa/test-cases/r001.md', 'qa/test-reports/r002.md']);
  });
});

describe('Scenario: behavior — applyMigrate1_4_1 movement and safety', () => {
  let root: string;

  const writeAt = (rel: string, content = 'body'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-141-apply-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when legacy-only files are applied, should move them into canonical paths and remove empty legacy dirs', () => {
    // given: a legacy session with a single per-session artifact
    // when: applyMigrate1_4_1 runs
    // then: the file moves, the legacy root is pruned, and deletedEmptyDirs lists it
    const legacyRoot = join(root, '.peaks', SID);
    writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'tech');
    const canonical = join(root, '.peaks', '_runtime', SID, 'rd', 'tech-doc.md');

    const result = applyMigrate1_4_1(root);

    expect(result.applied).toBe(true);
    expect(result.movedCount).toBe(1);
    expect(result.conflictCount).toBe(0);
    expect(result.errors).toEqual([]);
    expect(existsSync(legacyRoot)).toBe(false);
    expect(result.deletedEmptyDirs).toEqual([legacyRoot]);
    expect(readFileSync(canonical, 'utf8')).toBe('tech');
  });

  it('when legacy and canonical copies are identical, should delete the duplicate source and keep canonical', () => {
    // given: identical legacy and canonical per-session files
    // when: applyMigrate1_4_1 runs
    // then: the legacy file is removed without a move and canonical survives
    const legacyRoot = join(root, '.peaks', SID);
    const legacyFile = writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'same');
    const canonical = writeAt(`.peaks/_runtime/${SID}/rd/tech-doc.md`, 'same');

    const result = applyMigrate1_4_1(root);

    expect(result.movedCount).toBe(0);
    expect(result.conflictCount).toBe(0);
    expect(result.errors).toEqual([]);
    expect(existsSync(legacyFile)).toBe(false);
    expect(existsSync(legacyRoot)).toBe(false);
    expect(readFileSync(canonical, 'utf8')).toBe('same');
    expect(result.deletedEmptyDirs).toEqual([legacyRoot]);
  });

  it('when a content mismatch is applied, should report a manual-review error and preserve both files', () => {
    // given: legacy and canonical files with conflicting content
    // when: applyMigrate1_4_1 runs
    // then: an error names the target, both files survive, and the legacy dir is kept
    const legacyRoot = join(root, '.peaks', SID);
    const legacyFile = writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'legacy');
    const canonical = writeAt(`.peaks/_runtime/${SID}/rd/tech-doc.md`, 'canonical');

    const result = applyMigrate1_4_1(root);

    expect(result.movedCount).toBe(0);
    expect(result.conflictCount).toBe(1);
    expect(result.errors).toEqual([
      {
        path: legacyFile,
        message: `content mismatch; review manually (target ${canonical})`
      }
    ]);
    expect(readFileSync(legacyFile, 'utf8')).toBe('legacy');
    expect(readFileSync(canonical, 'utf8')).toBe('canonical');
    expect(existsSync(legacyRoot)).toBe(true);
    expect(result.deletedEmptyDirs).toEqual([]);
  });

  it('when a legacy session holds unrelated leftovers, should keep the non-empty directories', () => {
    // given: a migratable artifact plus an unrelated file in the legacy session
    // when: applyMigrate1_4_1 runs
    // then: the artifact moves but the leftover file and its directories remain
    const legacyRoot = join(root, '.peaks', SID);
    const leftover = writeAt(`.peaks/${SID}/rd/keep.txt`, 'keep me');
    writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'tech');

    const result = applyMigrate1_4_1(root);

    expect(result.movedCount).toBe(1);
    expect(result.errors).toEqual([]);
    expect(existsSync(leftover)).toBe(true);
    expect(existsSync(legacyRoot)).toBe(true);
    expect(result.deletedEmptyDirs).toEqual([]);
    expect(readFileSync(join(root, '.peaks', '_runtime', SID, 'rd', 'tech-doc.md'), 'utf8')).toBe(
      'tech'
    );
  });

  it('when a move target is blocked by a file, should collect an error and leave the source in place', () => {
    // given: a file occupying the canonical role directory path
    // when: applyMigrate1_4_1 tries to move a legacy artifact there
    // then: the failure is captured in errors and the legacy artifact remains untouched
    const legacyFile = writeAt(`.peaks/${SID}/rd/tech-doc.md`, 'tech');
    writeAt(`.peaks/_runtime/${SID}/rd`, 'blocking file');

    const result = applyMigrate1_4_1(root);

    expect(result.movedCount).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.path).toBe(legacyFile);
    expect(result.errors[0]?.message.length).toBeGreaterThan(0);
    expect(readFileSync(legacyFile, 'utf8')).toBe('tech');
    expect(existsSync(join(root, '.peaks', SID))).toBe(true);
  });
});
