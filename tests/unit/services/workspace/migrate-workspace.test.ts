// tests/unit/services/workspace/migrate-workspace.test.ts
//
// Orchestration for `peaks workspace migrate`: collects legacy session plans
// (top-level and `_runtime`), previews or applies reviewable-content moves,
// resolves collisions, deletes emptied sessions, and delegates the optional
// `--to-runtime` consolidation.
//
// Dimensions covered:
//   - behavior:    dry-run vs apply buckets, conflict classification, session deletion
//   - integration: real rename moves over temp filesystem trees and `_runtime` layouts
// Omitted:
//   - render: no formatted output surface; results are structured objects
//   - a11y:   no human-visible text or exit codes in this module

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { migrateWorkspace } from '../../../../src/services/workspace/migrate-workspace.js';

declareDimensions(
  'tests/unit/services/workspace/migrate-workspace.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const SID_A = '2026-06-04-session-aaaaaa';
const SID_B = '2026-06-05-session-bbbbbb';
const SID_C = '2026-06-06-session-cccccc';

describe('Scenario: behavior — migrateWorkspace planning and conflict handling', () => {
  let root: string;
  let peaksRoot: string;

  const writeAt = (rel: string, content = 'x'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-workspace-'));
    peaksRoot = join(root, '.peaks');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when .peaks is missing, should return an empty result preserving root and apply flag', async () => {
    // given: a project root without a .peaks directory
    // when: migrateWorkspace runs with apply true
    // then: every collection is empty and the runtime fields are omitted
    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result).toEqual({
      projectRoot: root,
      sessions: [],
      wouldMove: [],
      moved: [],
      deletedSessions: [],
      wouldDeleteSessions: [],
      conflicts: [],
      apply: true,
      totalFilesMoved: 0
    });
    expect(result.toRuntimePlans).toBeUndefined();
  });

  it('when sessions live in both homes, should plan each unique session once with top-level precedence', async () => {
    // given: a duplicated session id plus a runtime-only session and noise entries
    // when: migrateWorkspace runs in dry-run mode
    // then: top-level wins for the duplicate, runtime-only is added, and noise is ignored
    writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');
    writeAt(`.peaks/_runtime/${SID_A}/rd/001-beta.md`, 'beta');
    writeAt(`.peaks/_runtime/${SID_B}/rd/001-gamma.md`, 'gamma');
    writeAt('.peaks/_runtime/not-a-session/rd/001-x.md', 'x');
    writeAt('.peaks/_runtime/stray.txt', 'stray');
    writeAt('.peaks/memory/notes.md', 'notes');
    writeAt(`.peaks/${SID_C}`, 'a file, not a directory');

    const result = await migrateWorkspace({ projectRoot: root, apply: false });
    const ids = result.sessions.map((s) => s.sessionId).sort();

    expect(ids).toEqual([SID_A, SID_B]);
    const sessionA = result.sessions.find((s) => s.sessionId === SID_A);
    expect(sessionA?.path).toBe(join(peaksRoot, SID_A));
    expect(sessionA?.files.map((f) => f.relativePath)).toEqual(['rd/001-alpha.md']);
    const sessionB = result.sessions.find((s) => s.sessionId === SID_B);
    expect(sessionB?.path).toBe(join(peaksRoot, '_runtime', SID_B));
    expect(result.wouldMove.map((f) => f.relativePath).sort()).toEqual([
      'rd/001-alpha.md',
      'rd/001-gamma.md'
    ]);
    expect(result.moved).toEqual([]);
  });

  it('when dry-run scans mixed sessions, should only schedule empty sessions for deletion', async () => {
    // given: one movable session, one empty session, and one skipped-only session
    // when: migrateWorkspace runs without apply
    // then: wouldMove lists movable files and only the empty session is scheduled for deletion
    writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');
    mkdirSync(join(peaksRoot, SID_B), { recursive: true });
    writeAt(`.peaks/${SID_C}/rd/plain.md`, 'no change id');

    const result = await migrateWorkspace({ projectRoot: root, apply: false });

    expect(result.wouldMove.map((f) => f.relativePath)).toEqual(['rd/001-alpha.md']);
    expect(result.wouldDeleteSessions).toEqual([SID_B]);
    expect(result.deletedSessions).toEqual([]);
    expect(result.moved).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(result.totalFilesMoved).toBe(0);
    expect(result.toRuntimePlans).toEqual([]);
    expect(result.toRuntimeMoved).toEqual([]);
    expect(result.toRuntimeSkipped).toEqual([]);
    expect(result.toRuntimeConflicts).toEqual([]);
  });

  it('when apply moves a reviewable file, should relocate it and delete the emptied session', async () => {
    // given: a session whose only reviewable file targets a fresh retrospective dir
    // when: migrateWorkspace runs with apply true
    // then: the file is moved, the source session dir is removed, and counts match
    const source = writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'alpha body');

    const result = await migrateWorkspace({ projectRoot: root, apply: true });
    const target = join(peaksRoot, 'retrospective', 'alpha', 'rd', '001-alpha.md');

    expect(result.moved).toHaveLength(1);
    expect(result.moved[0]?.to).toBe(target);
    expect(readFileSync(target, 'utf8')).toBe('alpha body');
    expect(existsSync(source)).toBe(false);
    expect(existsSync(join(peaksRoot, SID_A))).toBe(false);
    expect(result.deletedSessions).toEqual([SID_A]);
    expect(result.wouldDeleteSessions).toEqual([]);
    expect(result.totalFilesMoved).toBe(1);
    expect(result.conflicts).toEqual([]);
  });

  it('when apply hits identical target content, should record identical-content-already-migrated and keep the session', async () => {
    // given: a legacy source whose target already holds the same bytes
    // when: migrateWorkspace runs with apply true
    // then: no move happens, the conflict is labelled identical, and the source remains
    const source = writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'same body');
    const target = writeAt('.peaks/retrospective/alpha/rd/001-alpha.md', 'same body');

    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result.conflicts).toEqual([
      { from: source, to: target, reason: 'identical-content-already-migrated' }
    ]);
    expect(result.moved).toEqual([]);
    expect(result.deletedSessions).toEqual([]);
    expect(result.totalFilesMoved).toBe(0);
    expect(existsSync(source)).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('same body');
  });

  it('when apply hits a target with different content, should record the conflict and preserve both files', async () => {
    // given: a legacy source and an existing target with different content
    // when: migrateWorkspace runs with apply true
    // then: the conflict is reported, neither file is overwritten or deleted, and the session stays
    const source = writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'legacy body');
    const target = writeAt('.peaks/retrospective/alpha/rd/001-alpha.md', 'canonical body');

    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result.conflicts).toEqual([
      { from: source, to: target, reason: 'target-exists-with-different-content' }
    ]);
    expect(result.moved).toEqual([]);
    expect(result.deletedSessions).toEqual([]);
    expect(readFileSync(source, 'utf8')).toBe('legacy body');
    expect(readFileSync(target, 'utf8')).toBe('canonical body');
    expect(existsSync(join(peaksRoot, SID_A))).toBe(true);
  });

  it('when the target path exists but is unreadable as a file, should treat it as a differing-content conflict', async () => {
    // given: a legacy source while the target path is a directory
    // when: migrateWorkspace runs with apply true
    // then: the unreadable target compares as null content and the conflict is recorded
    const source = writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'legacy body');
    const target = join(peaksRoot, 'retrospective', 'alpha', 'rd', '001-alpha.md');
    mkdirSync(target, { recursive: true });

    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result.conflicts).toEqual([
      { from: source, to: target, reason: 'target-exists-with-different-content' }
    ]);
    expect(result.moved).toEqual([]);
    expect(readFileSync(source, 'utf8')).toBe('legacy body');
    expect(existsSync(target)).toBe(true);
  });

  it('when a session still holds skipped system files, should move reviewable files but keep the session', async () => {
    // given: a session with one reviewable file and one skipped system artifact
    // when: migrateWorkspace runs with apply true
    // then: the reviewable file moves while the session dir survives with its skipped file
    const systemFile = writeAt(`.peaks/${SID_A}/system/session.json`, '{}');
    writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');

    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result.moved).toHaveLength(1);
    expect(result.deletedSessions).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(existsSync(systemFile)).toBe(true);
    expect(existsSync(join(peaksRoot, SID_A))).toBe(true);
    expect(
      readFileSync(join(peaksRoot, 'retrospective', 'alpha', 'rd', '001-alpha.md'), 'utf8')
    ).toBe('alpha');
  });

  it('when toRuntime is requested in dry-run, should surface consolidation plans without moving anything', async () => {
    // given: a top-level session dir with only a skipped file
    // when: migrateWorkspace runs with apply false and toRuntime true
    // then: the would-move runtime plan is reported but the directory stays top-level
    writeAt(`.peaks/${SID_A}/rd/plain.md`, 'plain');
    const sessionDir = join(peaksRoot, SID_A);

    const result = await migrateWorkspace({ projectRoot: root, apply: false, toRuntime: true });

    expect(result.toRuntimePlans).toHaveLength(1);
    expect(result.toRuntimePlans?.[0]).toMatchObject({
      sessionId: SID_A,
      action: 'moved'
    });
    expect(result.toRuntimeMoved).toEqual([]);
    expect(result.toRuntimeSkipped).toEqual([]);
    expect(result.toRuntimeConflicts).toEqual([]);
    expect(existsSync(sessionDir)).toBe(true);
  });

  it('when toRuntime is requested with apply, should move the remaining session dir under _runtime', async () => {
    // given: a top-level session dir that survives the content pass because of a skipped file
    // when: migrateWorkspace runs with apply true and toRuntime true
    // then: the session dir is moved under _runtime and reported in toRuntimeMoved
    writeAt(`.peaks/${SID_A}/rd/plain.md`, 'plain');

    const result = await migrateWorkspace({ projectRoot: root, apply: true, toRuntime: true });

    expect(result.deletedSessions).toEqual([]);
    expect(result.toRuntimeMoved).toEqual([SID_A]);
    expect(result.toRuntimeSkipped).toEqual([]);
    expect(result.toRuntimeConflicts).toEqual([]);
    expect(existsSync(join(peaksRoot, SID_A))).toBe(false);
    expect(existsSync(join(peaksRoot, '_runtime', SID_A, 'rd', 'plain.md'))).toBe(true);
  });

  it('when toRuntime encounters differing project-scan files, should surface the F15 conflict', async () => {
    // given: a top-level session and an existing runtime copy with different project-scan content
    // when: migrateWorkspace runs with toRuntime true
    // then: the F15 carve-out records a conflict and leaves the top-level dir in place
    const fromScan = writeAt(`.peaks/${SID_A}/rd/project-scan.md`, 'top scan');
    const toScan = writeAt(`.peaks/_runtime/${SID_A}/rd/project-scan.md`, 'runtime scan');

    const result = await migrateWorkspace({ projectRoot: root, apply: false, toRuntime: true });

    expect(result.toRuntimeConflicts).toEqual([
      { from: fromScan, to: toScan, reason: 'f15-conflict-project-scan' }
    ]);
    expect(result.toRuntimePlans?.map((p) => p.action)).toContain('f15-conflict-project-scan');
    expect(result.toRuntimeSkipped).toEqual([]);
    expect(existsSync(join(peaksRoot, SID_A))).toBe(true);
  });
});

describe('Scenario: integration — real rename moves across nested trees', () => {
  let root: string;
  let peaksRoot: string;

  const writeAt = (rel: string, content = 'x'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-workspace-tree-'));
    peaksRoot = join(root, '.peaks');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when a legacy session mixes roles and change-id sources, should move every resolvable file into place', async () => {
    // given: a session with filename-regex, H1, cross-cutting, and skipped files
    // when: migrateWorkspace runs with apply true
    // then: each resolvable file lands at its planned target and skipped files stay put
    writeAt(`.peaks/${SID_A}/rd/001-alpha.md`, 'alpha');
    writeAt(`.peaks/${SID_A}/qa/report.md`, '# QA Request: beta\n');
    writeAt(`.peaks/${SID_A}/rd/project-scan.md`, '# Project Scan: proj\n');
    const skipped = writeAt(`.peaks/${SID_A}/rd/plain.md`, 'plain');

    const result = await migrateWorkspace({ projectRoot: root, apply: true });

    expect(result.moved).toHaveLength(3);
    expect(result.conflicts).toEqual([]);
    expect(
      readFileSync(join(peaksRoot, 'retrospective', 'alpha', 'rd', '001-alpha.md'), 'utf8')
    ).toBe('alpha');
    expect(readFileSync(join(peaksRoot, 'retrospective', 'beta', 'qa', 'report.md'), 'utf8')).toBe(
      '# QA Request: beta\n'
    );
    expect(readFileSync(join(peaksRoot, 'project-scan', 'rd', 'project-scan.md'), 'utf8')).toBe(
      '# Project Scan: proj\n'
    );
    expect(readFileSync(skipped, 'utf8')).toBe('plain');
    expect(result.deletedSessions).toEqual([]);
    expect(result.totalFilesMoved).toBe(3);
  });
});
