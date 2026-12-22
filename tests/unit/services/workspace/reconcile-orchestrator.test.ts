// tests/unit/services/workspace/reconcile-orchestrator.test.ts
//
// Top-level `reconcileWorkspace` orchestration over real temp project trees:
// empty projects, canonical selection and binding repointing (from null, from
// a different id, and from the same id), deletion dry-run vs apply, the live
// change marker, runtime/sub-agent migration counts, and system/ cleanup.
//
// Dimensions covered: behavior, integration (real temp dirs), render (result
// envelope shape), a11y (the marker error message when no canonical exists).

import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { setCurrentSessionBinding } from '../../../../src/services/session/session-manager.js';
import { reconcileWorkspace } from '../../../../src/services/workspace/reconcile-orchestrator.js';

declareDimensions('tests/unit/services/workspace/reconcile-orchestrator.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID_A = '2026-06-01-session-aaaaaa';
const SID_B = '2026-06-02-session-bbbbbb';
const OLD_SID = '2026-01-01-session-000000';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-orch-'));
  roots.push(root);
  return root;
}

function sessionDir(root: string, sid: string): string {
  return join(root, '.peaks', '_runtime', sid);
}

function writeSession(root: string, sid: string, mtime?: Date): string {
  const dir = sessionDir(root, sid);
  mkdirSync(dir, { recursive: true });
  const meta = join(dir, 'session.json');
  writeFileSync(meta, '{}', 'utf8');
  if (mtime !== undefined) utimesSync(meta, mtime, mtime);
  return dir;
}

function writeSystemFile(root: string, sid: string, name: string): string {
  const systemDir = join(sessionDir(root, sid), 'system');
  mkdirSync(systemDir, { recursive: true });
  writeFileSync(join(systemDir, name), 'legacy', 'utf8');
  return systemDir;
}

describe('behavior — empty project result envelope', () => {
  it('when no sessions exist, should report null canonical and the no-canonical marker error', () => {
    // given: a project root with no .peaks tree at all
    // when: reconcileWorkspace runs without apply
    // then: every derived field is empty and the marker names no canonical session
    const root = makeRoot();
    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result).toEqual({
      projectRoot: resolve(root),
      sessions: [],
      canonicalSessionId: null,
      canonicalSource: null,
      repointedFrom: null,
      repointedTo: null,
      deletionCandidates: [],
      deleted: [],
      wouldDelete: [],
      ageThresholdMs: SEVEN_DAYS_MS,
      apply: false,
      repointed: false,
      migratedFiles: [],
      subAgentStateMigrated: 0,
      errors: [],
      changeMarker: { removed: [], created: null, error: 'no canonical session' },
      systemCleaned: []
    });
  });
});

describe('integration — canonical binding, marker and system cleanup', () => {
  it('when one session exists without a prior binding, should repoint from null and clean its system dir', () => {
    // given: a fresh session with a session.json and an unrelated file in system/
    // when: reconcileWorkspace runs on a dry-run
    // then: the session is canonical, the binding is created, and system/ is removed
    const root = makeRoot();
    const dirA = writeSession(root, SID_A);
    const systemDir = writeSystemFile(root, SID_A, 'legacy.txt');

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result.canonicalSessionId).toBe(SID_A);
    expect(result.canonicalSource).toBe('latest-session-json-mtime');
    expect(result.repointed).toBe(true);
    expect(result.repointedFrom).toBeNull();
    expect(result.repointedTo).toBe(SID_A);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({ sessionId: SID_A, path: dirA });
    expect(result.changeMarker).toEqual({ removed: [], created: SID_A, error: null });
    expect(result.systemCleaned).toEqual([systemDir]);
    expect(existsSync(systemDir)).toBe(false);
  });

  it('when the prior binding already equals the canonical id, should not report a repoint', () => {
    // given: a fresh session and a session.json binding that already names it
    // when: reconcileWorkspace runs
    // then: the binding is refreshed in place and repointed stays false
    const root = makeRoot();
    writeSession(root, SID_A);
    setCurrentSessionBinding(root, SID_A);

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result.canonicalSessionId).toBe(SID_A);
    expect(result.repointed).toBe(false);
    expect(result.repointedFrom).toBe(SID_A);
    expect(result.repointedTo).toBe(SID_A);
  });

  it('when the prior binding names a different session, should repoint and report both ids', () => {
    // given: a fresh session A and a prior binding to an older removed id
    // when: reconcileWorkspace runs
    // then: the binding moves to A and repointedFrom names the stale id
    const root = makeRoot();
    writeSession(root, SID_A);
    setCurrentSessionBinding(root, OLD_SID);

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result.canonicalSessionId).toBe(SID_A);
    expect(result.repointed).toBe(true);
    expect(result.repointedFrom).toBe(OLD_SID);
    expect(result.repointedTo).toBe(SID_A);
  });

  it('when a session holds a legacy system sub-agent file, should migrate it before cleanup', () => {
    // given: a fresh session with system/subagent-progress.json
    // when: reconcileWorkspace runs
    // then: the file moves under _sub_agents and the now-empty system/ dir is gone
    const root = makeRoot();
    writeSession(root, SID_A);
    const systemDir = writeSystemFile(root, SID_A, 'subagent-progress.json');

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result.subAgentStateMigrated).toBe(1);
    expect(existsSync(join(root, '.peaks', '_sub_agents', SID_A, 'subagent-progress.json'))).toBe(
      true
    );
    expect(existsSync(join(systemDir, 'subagent-progress.json'))).toBe(false);
    expect(result.systemCleaned).toEqual([]);
  });
});

describe('behavior — deletion candidates in dry-run and apply modes', () => {
  function seedEligibleSession(root: string): { dirA: string; dirB: string } {
    const dirA = writeSession(root, SID_A);
    const dirB = sessionDir(root, SID_B);
    mkdirSync(dirB, { recursive: true });
    const old = new Date(Date.now() - 100_000_000);
    utimesSync(dirB, old, old);
    return { dirA, dirB };
  }

  it('when an old empty session exists and apply is false, should only report wouldDelete', () => {
    // given: a fresh canonical session A and an old empty session B
    // when: reconcileWorkspace runs with apply false
    // then: B is a deletion candidate, listed in wouldDelete, and left on disk
    const root = makeRoot();
    const { dirB } = seedEligibleSession(root);

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: 60_000
    });

    expect(result.deletionCandidates.map((entry) => entry.sessionId)).toEqual([SID_B]);
    expect(result.wouldDelete).toEqual([SID_B]);
    expect(result.deleted).toEqual([]);
    expect(existsSync(dirB)).toBe(true);
    expect(result.apply).toBe(false);
  });

  it('when apply is true, should delete the candidate session and empty wouldDelete', () => {
    // given: a fresh canonical session A and an old empty session B
    // when: reconcileWorkspace runs with apply true
    // then: B is removed from disk and listed in deleted instead of wouldDelete
    const root = makeRoot();
    const { dirA, dirB } = seedEligibleSession(root);

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: true,
      olderThanMs: 60_000
    });

    expect(result.deleted).toEqual([SID_B]);
    expect(result.wouldDelete).toEqual([]);
    expect(existsSync(dirB)).toBe(false);
    expect(existsSync(dirA)).toBe(true);
    expect(result.apply).toBe(true);
    expect(result.canonicalSessionId).toBe(SID_A);
  });
});

describe('a11y — migration errors surface in the result envelope', () => {
  it('when the runtime migration fails, should collect a migrate error entry', () => {
    // given: a legacy .session.json and a blocking file at .peaks/_runtime
    // when: reconcileWorkspace runs
    // then: the migration failure is reported as a migrate-kind error with its path
    const root = makeRoot();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', '.session.json'), '{}', 'utf8');
    writeFileSync(join(root, '.peaks', '_runtime'), 'not a directory', 'utf8');

    const result = reconcileWorkspace({
      projectRoot: root,
      apply: false,
      olderThanMs: SEVEN_DAYS_MS
    });

    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatchObject({ kind: 'migrate', path: '.session.json' });
    if (result.errors[0] === undefined) return;
    expect('message' in result.errors[0]).toBe(true);
  });
});
