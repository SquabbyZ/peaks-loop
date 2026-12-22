// tests/unit/services/workspace/reconcile-discovery.test.ts
//
// Session discovery and canonical-session selection for
// `peaks workspace reconcile`: scans canonical `.peaks/_runtime/<sid>/`
// and legacy `.peaks/<sid>/` homes, then resolves a canonical session
// through the documented 4-tier heuristic.
//
// Dimensions covered:
//   - behavior:    tier ordering and selection across all four heuristics
//   - integration: discoverSessions over real canonical/legacy directory trees
// Omitted:
//   - render: no formatted output surface; results are structured objects
//   - a11y:   no human-visible text or exit codes in this module

import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  discoverSessions,
  pickCanonicalSession
} from '../../../../src/services/workspace/reconcile-discovery.js';
import type { SessionEntry } from '../../../../src/services/workspace/reconcile-types.js';

declareDimensions(
  'tests/unit/services/workspace/reconcile-discovery.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const SID_A = '2026-06-01-session-aaaaaa';
const SID_B = '2026-06-02-session-bbbbbb';
const SID_C = '2026-06-03-session-cccccc';

function makeEntry(
  sessionId: string,
  path: string,
  lastActivity: number | null,
  artifactCount = 0
): SessionEntry {
  return { sessionId, path, lastActivity, artifactCount };
}

describe('Scenario: behavior — pickCanonicalSession 4-tier heuristic', () => {
  let root: string;

  const writeTree = (rel: string, content = 'x', mtimeIso?: string): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    if (mtimeIso !== undefined) {
      const date = new Date(mtimeIso);
      utimesSync(abs, date, date);
    }
    return abs;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-pick-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when there are no entries, should return null', () => {
    // given: an empty session list
    // when: pickCanonicalSession runs
    // then: no canonical pick is possible
    expect(pickCanonicalSession([], null)).toBeNull();
  });

  it('when the active skill matches an entry, should pick it even over newer mtimes', () => {
    // given: two entries where the active-skill target is the older one
    // when: pickCanonicalSession runs with the matching active session id
    // then: tier 1 active-skill wins
    const entries = [
      makeEntry(SID_A, join(root, 'ghost-a'), 100),
      makeEntry(SID_B, join(root, 'ghost-b'), 999)
    ];

    expect(pickCanonicalSession(entries, SID_A)).toEqual({
      sessionId: SID_A,
      source: 'active-skill'
    });
  });

  it('when the active skill does not match any entry, should fall to latest session.json mtime', () => {
    // given: an active session id absent from the entries and three mtimes
    // when: pickCanonicalSession runs
    // then: tier 2 picks the entry with the newest non-null lastActivity
    const entries = [
      makeEntry(SID_A, join(root, 'ghost-a'), 100),
      makeEntry(SID_B, join(root, 'ghost-b'), null),
      makeEntry(SID_C, join(root, 'ghost-c'), 500)
    ];

    expect(pickCanonicalSession(entries, '2026-06-09-session-ffffff')).toEqual({
      sessionId: SID_C,
      source: 'latest-session-json-mtime'
    });
  });

  it('when the active skill is null, should ignore null lastActivity and pick the newest', () => {
    // given: entries where the newest entry appears first and another is null
    // when: pickCanonicalSession runs without an active session id
    // then: tier 2 still selects the largest lastActivity
    const entries = [
      makeEntry(SID_A, join(root, 'ghost-a'), 20),
      makeEntry(SID_B, join(root, 'ghost-b'), null),
      makeEntry(SID_C, join(root, 'ghost-c'), 10)
    ];

    expect(pickCanonicalSession(entries, null)).toEqual({
      sessionId: SID_A,
      source: 'latest-session-json-mtime'
    });
  });

  it('when an empty active-skill string is supplied, should still fall through to tier 2', () => {
    // given: entries with mtimes and an empty-string active session id
    // when: pickCanonicalSession runs
    // then: the non-matching string yields null from tier 1 and tier 2 decides
    const entries = [
      makeEntry(SID_A, join(root, 'ghost-a'), 5),
      makeEntry(SID_B, join(root, 'ghost-b'), 15)
    ];

    expect(pickCanonicalSession(entries, '')).toEqual({
      sessionId: SID_B,
      source: 'latest-session-json-mtime'
    });
  });

  it('when every lastActivity is null, should pick the newest file mtime recursively', () => {
    // given: real directories where B has the newest file inside a nested subdir
    // when: pickCanonicalSession runs
    // then: tier 3 walks recursively and ignores empty/unreadable entries
    const dirA = join(root, 'a');
    const dirB = join(root, 'b');
    const dirC = join(root, 'c');
    const ghost = join(root, 'ghost');
    writeTree('a/file.md', 'old', '2021-01-01T00:00:00.000Z');
    writeTree('b/root.md', 'older', '2020-01-01T00:00:00.000Z');
    writeTree('b/nested/deep.md', 'newest', '2022-01-01T00:00:00.000Z');
    mkdirSync(join(dirC, 'empty-child'), { recursive: true });

    const entries = [
      makeEntry(SID_C, dirC, null),
      makeEntry(SID_A, dirA, null),
      makeEntry(SID_B, dirB, null),
      makeEntry('2026-06-04-session-dddddd', ghost, null)
    ];

    expect(pickCanonicalSession(entries, null)).toEqual({
      sessionId: SID_B,
      source: 'latest-any-file-mtime'
    });
  });

  it('when no entry exposes any file mtime, should pick the lexicographically last dir name', () => {
    // given: entries whose paths are empty or missing and all lastActivity null
    // when: pickCanonicalSession runs
    // then: tier 4 sorts ascending and returns the last session id
    const emptyDir = join(root, 'empty');
    mkdirSync(emptyDir, { recursive: true });
    const entries = [
      makeEntry(SID_C, join(root, 'ghost-c'), null),
      makeEntry(SID_A, join(root, 'ghost-a'), null),
      makeEntry(SID_B, emptyDir, null)
    ];

    expect(pickCanonicalSession(entries, null)).toEqual({
      sessionId: SID_C,
      source: 'dir-name-sort'
    });
  });
});

describe('Scenario: integration — discoverSessions over real directory trees', () => {
  let root: string;
  let peaksRoot: string;
  let runtimeRoot: string;

  const writeRel = (rel: string, content = 'x'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  const makeSessionDir = (relDir: string, withSessionJson: boolean): string => {
    const dir = join(root, relDir);
    mkdirSync(dir, { recursive: true });
    if (withSessionJson) {
      writeFileSync(join(dir, 'session.json'), '{}', 'utf8');
    }
    return dir;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-discover-'));
    peaksRoot = join(root, '.peaks');
    runtimeRoot = join(peaksRoot, '_runtime');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when the .peaks root is missing, should return an empty list', () => {
    // given: a project root with no .peaks directory
    // when: discoverSessions scans the project
    // then: there are no sessions to report
    expect(discoverSessions(root)).toEqual([]);
  });

  it('when legacy session dirs exist, should list sorted entries with mtimes and artifact counts', () => {
    // given: two valid legacy session dirs, one with session.json and one without
    // when: discoverSessions scans the project
    // then: invalid names and non-directory matches are ignored
    const dirB = makeSessionDir(`.peaks/${SID_B}`, true);
    writeFileSync(join(dirB, 'a.md'), 'a', 'utf8');
    writeFileSync(join(dirB, 'b.md'), 'b', 'utf8');
    const dirA = makeSessionDir(`.peaks/${SID_A}`, false);
    writeFileSync(join(dirA, 'x.md'), 'x', 'utf8');
    writeFileSync(join(dirA, 'y.md'), 'y', 'utf8');
    mkdirSync(join(peaksRoot, 'not-a-session'), { recursive: true });
    mkdirSync(join(peaksRoot, '2026-06-03-session-XYZ'), { recursive: true });
    writeFileSync(join(peaksRoot, '2026-06-04-session-cccccc'), 'file not dir', 'utf8');

    const result = discoverSessions(root);

    expect(result.map((e) => e.sessionId)).toEqual([SID_A, SID_B]);
    expect(result[0]).toEqual({
      sessionId: SID_A,
      path: dirA,
      lastActivity: null,
      artifactCount: 2
    });
    expect(result[1]?.path).toBe(dirB);
    expect(result[1]?.lastActivity).toBe(statSync(join(dirB, 'session.json')).mtimeMs);
    expect(result[1]?.artifactCount).toBe(2);
  });

  it('when a session exists in both homes, should keep the canonical one and discover runtime-only sessions', () => {
    // given: a duplicate session in canonical and legacy homes plus a runtime-only session
    // when: discoverSessions scans both roots
    // then: the canonical path wins for duplicates and both ids are sorted together
    const canonicalDir = makeSessionDir(`.peaks/_runtime/${SID_A}`, true);
    writeFileSync(join(canonicalDir, 'artifact.md'), 'canonical', 'utf8');
    const legacyDir = makeSessionDir(`.peaks/${SID_A}`, true);
    writeFileSync(join(legacyDir, 'legacy-a.md'), 'l1', 'utf8');
    writeFileSync(join(legacyDir, 'legacy-b.md'), 'l2', 'utf8');
    const runtimeOnlyDir = makeSessionDir(`.peaks/_runtime/${SID_B}`, false);
    writeFileSync(join(runtimeOnlyDir, 'done.md'), 'done', 'utf8');

    const result = discoverSessions(root);

    expect(result.map((e) => e.sessionId)).toEqual([SID_A, SID_B]);
    expect(result[0]).toEqual({
      sessionId: SID_A,
      path: join(runtimeRoot, SID_A),
      lastActivity: statSync(join(canonicalDir, 'session.json')).mtimeMs,
      artifactCount: 1
    });
    expect(result[1]).toEqual({
      sessionId: SID_B,
      path: runtimeOnlyDir,
      lastActivity: null,
      artifactCount: 1
    });
  });

  it('when both roots exist but hold no matching sessions, should return an empty list', () => {
    // given: an empty _runtime dir and a .peaks dir with only unrelated entries
    // when: discoverSessions scans the project
    // then: no entry matches the session naming pattern
    mkdirSync(runtimeRoot, { recursive: true });
    mkdirSync(join(peaksRoot, 'other'), { recursive: true });
    writeFileSync(join(peaksRoot, 'notes.md'), 'notes', 'utf8');

    expect(discoverSessions(root)).toEqual([]);
  });
});
