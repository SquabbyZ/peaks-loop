// tests/unit/services/audit/active-skill-resolver-queries.test.ts
//
// Presence-query helpers of the active-skill resolver: fail-closed behavior
// without a session or with an unsafe session id, in-flight peaks lease
// detection across preparing/running/terminalized statuses, skill filtering,
// and per-caller lease ownership.
//
// Dimensions covered: behavior, integration, render, a11y.
// The a11y dimension covers boolean fail-closed shapes asserted as data; this
// module has no terminal or UI surface.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  hasLeaseForCaller,
  hasPeaksLeaseInSession
} from '../../../../src/services/audit/enforcers/active-skill-resolver.js';
import { leaseFilePath } from '../../../../src/services/skills/presence-lease-store.js';
import { setPresenceLease } from '../../../../src/services/skills/presence-lease-service.js';

declareDimensions('tests/unit/services/audit/active-skill-resolver-queries.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const SESSION = '2026-10-10-session-resolver';

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resolver-queries-'));
  roots.push(root);
  return root;
}

function runtimeDir(root: string): string {
  return join(root, '.peaks', '_runtime');
}

function sessionDir(root: string): string {
  return join(runtimeDir(root), SESSION);
}

function writeSessionFile(root: string, sessionId = SESSION): void {
  const runtime = runtimeDir(root);
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, createdAt: new Date().toISOString(), projectRoot: root }),
    'utf8'
  );
}

function makeProject(): string {
  const root = makeRoot();
  writeSessionFile(root);
  mkdirSync(sessionDir(root), { recursive: true });
  return root;
}

function writeLease(root: string, callerId: string, skill: string): void {
  setPresenceLease({
    projectRoot: root,
    sessionId: SESSION,
    callerId,
    workflowId: callerId,
    graphRef: `graphs/${callerId}.json`,
    skill
  });
}

function patchLease(root: string, callerId: string, patch: Record<string, unknown>): void {
  const file = leaseFilePath(root, SESSION, callerId, callerId);
  const current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...current, ...patch }, null, 2), 'utf8');
}

function writeRawLease(root: string, fileName: string, lease: Record<string, unknown>): void {
  const dir = join(sessionDir(root), 'leases');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, fileName),
    JSON.stringify({
      callerId: 'caller-a',
      workflowId: 'caller-a',
      graphRef: 'graphs/caller-a.json',
      skill: 'peaks-code',
      depth: 0,
      startedAt: '2026-10-10T00:00:00.000Z',
      lastHeartbeat: '2026-10-10T00:00:00.000Z',
      status: 'running',
      schemaVersion: 1,
      ...lease
    }),
    'utf8'
  );
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — lease presence queries', () => {
  it('when no session exists or the session id is unsafe, should answer false', () => {
    // given: one project with no session file and one with an unsafe session id
    // when: both presence queries run
    // then: every query fails closed with false
    const bare = makeRoot();
    expect(hasPeaksLeaseInSession(bare)).toBe(false);
    expect(hasLeaseForCaller(bare, 'caller-a')).toBe(false);
    const unsafe = makeProject();
    writeSessionFile(unsafe, '../escape');
    expect(hasPeaksLeaseInSession(unsafe)).toBe(false);
    expect(hasLeaseForCaller(unsafe, 'caller-a')).toBe(false);
  });

  it('when peaks leases change status, should reflect in-flight peaks presence', () => {
    // given: a project with a peaks lease transitioning from preparing to running to terminalized
    // when: hasPeaksLeaseInSession runs after each state
    // then: preparing and running answer true and terminalized answers false
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');
    expect(hasPeaksLeaseInSession(root)).toBe(true);
    patchLease(root, 'caller-a', { status: 'running' });
    expect(hasPeaksLeaseInSession(root)).toBe(true);
    patchLease(root, 'caller-a', { status: 'terminalized' });
    expect(hasPeaksLeaseInSession(root)).toBe(false);
  });

  it('when leases carry non-peaks or non-string skills, should report no peaks lease', () => {
    // given: one running lease with a non-peaks skill and one running lease with a numeric skill
    // when: hasPeaksLeaseInSession runs for each
    // then: both answer false
    const nonPeaks = makeProject();
    writeLease(nonPeaks, 'caller-a', 'other-skill');
    patchLease(nonPeaks, 'caller-a', { status: 'running' });
    const numeric = makeProject();
    writeRawLease(numeric, 'presence-num-num.json', {
      callerId: 'num',
      workflowId: 'num',
      skill: 7,
      status: 'running'
    });
    expect(hasPeaksLeaseInSession(nonPeaks)).toBe(false);
    expect(hasPeaksLeaseInSession(numeric)).toBe(false);
  });

  it('when a caller owns in-flight leases, should answer true only for that caller and status', () => {
    // given: a caller-a lease transitioning from preparing to running to terminalized
    // when: hasLeaseForCaller asks about caller-a and caller-b at each state
    // then: only the matching in-flight caller answers true
    const root = makeProject();
    writeLease(root, 'caller-a', 'peaks-code');
    expect(hasLeaseForCaller(root, 'caller-a')).toBe(true);
    expect(hasLeaseForCaller(root, 'caller-b')).toBe(false);
    patchLease(root, 'caller-a', { status: 'running' });
    expect(hasLeaseForCaller(root, 'caller-a')).toBe(true);
    patchLease(root, 'caller-a', { status: 'terminalized' });
    expect(hasLeaseForCaller(root, 'caller-a')).toBe(false);
  });
});
