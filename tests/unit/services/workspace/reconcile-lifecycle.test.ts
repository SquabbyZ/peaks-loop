// tests/unit/services/workspace/reconcile-lifecycle.test.ts
//
// Session binding, deletion candidate selection, deletion application and
// active-skill session lookup for `peaks workspace reconcile`. Filesystem work
// uses os.tmpdir() trees that are removed after each test; rmSync failures are
// injected through a partial node:fs mock so both success and error outputs are
// exercised deterministically.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsMock = vi.hoisted(() => ({ throwQueue: [] as unknown[] }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const actualRm = actual.rmSync as (...args: unknown[]) => void;
  return {
    ...actual,
    rmSync: (...args: unknown[]) => {
      if (fsMock.throwQueue.length > 0) throw fsMock.throwQueue.shift();
      actualRm(...args);
    }
  };
});

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  applyDeletions,
  findDeletionCandidates,
  readActiveSkillSessionId,
  repointSessionJson
} from '../../../../src/services/workspace/reconcile-lifecycle.js';
import type { SessionEntry } from '../../../../src/services/workspace/reconcile-types.js';

declareDimensions(
  'tests/unit/services/workspace/reconcile-lifecycle.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns structured result objects, not formatted output' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const roots: string[] = [];

beforeEach(() => {
  fsMock.throwQueue.length = 0;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-life-'));
  roots.push(root);
  return root;
}

function makeEntry(
  sessionId: string,
  path: string,
  lastActivity: number | null,
  artifactCount: number
): SessionEntry {
  return { sessionId, path, lastActivity, artifactCount };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value), 'utf8');
}

describe('behavior — session binding and deletion selection', () => {
  it('when repointSessionJson runs, should write the canonical binding and echo the delta', () => {
    // given: a temp project root and an existing prior binding id
    // when: repointSessionJson points the project at a new session
    // then: the returned delta echoes both ids and the canonical file records the new one
    const root = tempRoot();
    const result = repointSessionJson(
      root,
      '2026-06-02-session-bbbbbb',
      '2026-06-01-session-aaaaaa'
    );
    expect(result).toEqual({
      repointedFrom: '2026-06-01-session-aaaaaa',
      repointedTo: '2026-06-02-session-bbbbbb'
    });
    const bindingPath = join(root, '.peaks', '_runtime', 'session.json');
    expect(existsSync(bindingPath)).toBe(true);
    const stored = JSON.parse(readFileSync(bindingPath, 'utf8')) as { sessionId: string };
    expect(stored.sessionId).toBe('2026-06-02-session-bbbbbb');
  });

  it('when findDeletionCandidates sees old empty sessions, should select them and skip others', () => {
    // given: entries covering artifact count, age, null activity and a missing path
    // when: findDeletionCandidates runs with a 50s threshold
    // then: only old artifact-free entries are returned
    const root = tempRoot();
    const now = Date.now();
    const old = now - 100_000;
    const fresh = now - 1_000;
    const oldDir = join(root, 'old-dir');
    const freshDir = join(root, 'fresh-dir');
    mkdirSync(oldDir, { recursive: true });
    mkdirSync(freshDir, { recursive: true });
    utimesSync(oldDir, new Date(old), new Date(old));
    utimesSync(freshDir, new Date(fresh), new Date(fresh));
    const entries = [
      makeEntry('has-artifacts', join(root, 'ghost-1'), old, 2),
      makeEntry('old-activity', join(root, 'ghost-2'), old, 0),
      makeEntry('fresh-activity', join(root, 'ghost-3'), fresh, 0),
      makeEntry('old-dir-mtime', oldDir, null, 0),
      makeEntry('fresh-dir-mtime', freshDir, null, 0),
      makeEntry('missing-dir', join(root, 'does-not-exist'), null, 0)
    ];
    const candidates = findDeletionCandidates(entries, 50_000);
    expect(candidates.map((entry) => entry.sessionId)).toEqual(['old-activity', 'old-dir-mtime']);
  });

  it('when applyDeletions runs without apply, should only report wouldDelete', () => {
    // given: a real session directory and two entries
    // when: applyDeletions runs with apply false
    // then: nothing is removed and every candidate id is listed as wouldDelete
    const root = tempRoot();
    const kept = join(root, 'kept');
    mkdirSync(kept, { recursive: true });
    const candidates = [
      makeEntry('s1', join(root, 'missing-1'), null, 0),
      makeEntry('s2', join(root, 'missing-2'), null, 0)
    ];
    const result = applyDeletions(candidates, false);
    expect(result).toEqual({ deleted: [], wouldDelete: ['s1', 's2'], errors: [] });
    expect(existsSync(kept)).toBe(true);
  });

  it('when applyDeletions runs with apply true, should delete directories and report ids', () => {
    // given: two real session directories as candidates
    // when: applyDeletions runs with apply true
    // then: both directories are removed and deleted lists both ids
    const root = tempRoot();
    const dirA = join(root, 'session-a');
    const dirB = join(root, 'session-b');
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });
    const result = applyDeletions(
      [makeEntry('a', dirA, null, 0), makeEntry('b', dirB, null, 0)],
      true
    );
    expect(result).toEqual({ deleted: ['a', 'b'], wouldDelete: [], errors: [] });
    expect(existsSync(dirA)).toBe(false);
    expect(existsSync(dirB)).toBe(false);
  });

  it('when rmSync throws Error and non-Error values, should collect both messages', async () => {
    // given: rmSync throws an Error for the first candidate and a string for the second
    // when: applyDeletions runs with apply true
    // then: both failures are reported with their messages and nothing is marked deleted
    const root = tempRoot();
    fsMock.throwQueue.push(new Error('permission denied'), 'raw-string-failure');
    const result = applyDeletions(
      [makeEntry('a', join(root, 'a'), null, 0), makeEntry('b', join(root, 'b'), null, 0)],
      true
    );
    expect(result.deleted).toEqual([]);
    expect(result.wouldDelete).toEqual([]);
    expect(result.errors).toEqual([
      { sessionId: 'a', message: 'permission denied' },
      { sessionId: 'b', message: 'raw-string-failure' }
    ]);
  });
});

describe('integration — active-skill session lookup', () => {
  it('when neither active-skill file exists, should return null', () => {
    // given: an empty project root
    // when: readActiveSkillSessionId runs
    // then: no session id is found
    expect(readActiveSkillSessionId(tempRoot())).toBeNull();
  });

  it('when the canonical active-skill file exists, should prefer it over the legacy file', () => {
    // given: both canonical and legacy active-skill files with different ids
    // when: readActiveSkillSessionId runs
    // then: the canonical id wins
    const root = tempRoot();
    writeJson(join(root, '.peaks', '_runtime', 'active-skill.json'), {
      sessionId: 'canonical-sid'
    });
    writeJson(join(root, '.peaks', '.active-skill.json'), { sessionId: 'legacy-sid' });
    expect(readActiveSkillSessionId(root)).toBe('canonical-sid');
  });

  it('when only the legacy active-skill file exists, should fall back to it', () => {
    // given: only the legacy file under .peaks
    // when: readActiveSkillSessionId runs
    // then: the legacy session id is returned
    const root = tempRoot();
    writeJson(join(root, '.peaks', '.active-skill.json'), { sessionId: 'legacy-only' });
    expect(readActiveSkillSessionId(root)).toBe('legacy-only');
  });

  it('when the file holds malformed or incomplete JSON, should return null', () => {
    // given: each malformed / non-string sessionId payload in turn
    // when: readActiveSkillSessionId runs
    // then: every payload yields null
    const root = tempRoot();
    const path = join(root, '.peaks', '_runtime', 'active-skill.json');
    mkdirSync(dirname(path), { recursive: true });
    const payloads = ['not-json', 'null', '{}', '{"sessionId":""}', '{"sessionId":42}'];
    for (const payload of payloads) {
      writeFileSync(path, payload, 'utf8');
      expect(readActiveSkillSessionId(root)).toBeNull();
    }
  });

  it('when the active-skill path is a directory, should swallow the read error and return null', () => {
    // given: a directory standing where the active-skill JSON file should be
    // when: readActiveSkillSessionId runs
    // then: the failed read becomes null instead of throwing
    const root = tempRoot();
    mkdirSync(join(root, '.peaks', '_runtime', 'active-skill.json'), { recursive: true });
    expect(readActiveSkillSessionId(root)).toBeNull();
  });
});
