// tests/unit/services/session/session-checkpoint-service.test.ts
//
// Session checkpoint writer/reader: session-id refusal, snapshot defaults and
// overrides, lastActivity fallback chain, pretty-JSON persistence, mtime-based
// listing/latest selection, pruning beyond MAX_CHECKPOINTS and the checkpoint
// observability event.
//
// Dimensions: behavior, integration (real temp session trees and mtimes),
// render (result shape and persisted JSON), a11y (refusal and fs error text).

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
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { isUnsafePathInput } from '../../../../src/shared/path-safety.js';
import {
  CHECKPOINT_CONSTANTS,
  CHECKPOINT_REASONS,
  isValidCheckpointReason,
  latestCheckpointPath,
  listCheckpointPaths,
  readCheckpoint,
  writeCheckpoint
} from '../../../../src/services/session/session-checkpoint-service.js';

declareDimensions('tests/unit/services/session/session-checkpoint-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const FIXED_ISO = '2026-12-22T12:34:56.789Z';
const FIXED_DATE = new Date(FIXED_ISO);

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-checkpoint-'));
  roots.push(root);
  return root;
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

function sessionDirOf(root: string, sessionId: string): string {
  return join(root, '.peaks', '_runtime', sessionId);
}

function checkpointsDirOf(root: string, sessionId: string): string {
  return join(sessionDirOf(root, sessionId), 'checkpoints');
}

function writeSessionJson(root: string, sessionId: string, content: string): void {
  const dir = sessionDirOf(root, sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.json'), content, 'utf8');
}

function at(date: Date): () => Date {
  return () => date;
}

function stamp(iso: string): string {
  return iso.replace(/[:.]/g, '-');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) reason validation and session-id refusal', () => {
  it('when isValidCheckpointReason is asked about every reason, should accept each known value', () => {
    // given: the exported reason vocabulary
    // when: each reason is validated
    // then: every one is accepted and the list matches the contract order
    expect(CHECKPOINT_REASONS).toEqual([
      'context-fill',
      'periodic',
      'artifact-written',
      'user-pause',
      'user-close'
    ]);
    for (const reason of CHECKPOINT_REASONS) expect(isValidCheckpointReason(reason)).toBe(true);
  });

  it('when isValidCheckpointReason receives unknown values, should reject them', () => {
    // given: strings outside the checkpoint reason vocabulary
    // when: each is validated
    // then: every one is rejected
    for (const value of ['', 'unknown', 'Context-Fill', 'context_fill', 'periodic ']) {
      expect(isValidCheckpointReason(value)).toBe(false);
    }
  });

  it('when writeCheckpoint receives a traversal-shaped session id, should throw the guard message', () => {
    // given: session ids flagged unsafe by the traversal predicate
    // when: a checkpoint write is attempted for each
    // then: each throws the single-segment refusal and creates nothing
    const root = makeRoot();
    for (const id of ['../escape', '/abs', 'C:foo', 'a\\b', '.', '..']) {
      expect(isUnsafePathInput(id)).toBe(true);
      expect(() =>
        writeCheckpoint(root, { sessionId: id, reason: 'periodic', now: at(FIXED_DATE) })
      ).toThrow(`Invalid session id: ${id} (must be a single path segment)`);
    }
    expect(existsSync(join(root, '.peaks', '_runtime'))).toBe(false);
  });

  it('when writeCheckpoint receives a nested id the traversal guard admits, should still refuse it', () => {
    // given: a slash-bearing id that isUnsafePathInput does not flag
    // when: a checkpoint write is attempted
    // then: the session-dir seam refuses it and no runtime tree is created
    const root = makeRoot();
    expect(isUnsafePathInput('a/b')).toBe(false);
    expect(() =>
      writeCheckpoint(root, { sessionId: 'a/b', reason: 'periodic', now: at(FIXED_DATE) })
    ).toThrow('Invalid session id: a/b (must be a single path segment)');
    expect(existsSync(join(root, '.peaks', '_runtime'))).toBe(false);
  });

  it('when no clock is injected, should stamp the checkpoint with the current ISO time', () => {
    // given: a fresh project root and no injected now callback
    // when: writeCheckpoint runs
    // then: the returned timestamp parses as ISO and names the persisted file
    const root = makeRoot();
    const result = writeCheckpoint(root, { sessionId: 'sid-1', reason: 'periodic' });
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false);
    expect(result.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(existsSync(result.path)).toBe(true);
    expect(toPosix(result.path).endsWith(`/checkpoints/${stamp(result.createdAt)}.json`)).toBe(
      true
    );
    expect(readCheckpoint(result.path).createdAt).toBe(result.createdAt);
  });

  it('when optional snapshot fields are omitted, should fill documented empty defaults', () => {
    // given: a minimal checkpoint request with no session.json on disk
    // when: the checkpoint is written and read back
    // then: every optional field is empty and lastActivity falls back to createdAt
    const root = makeRoot();
    const result = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'context-fill',
      now: at(FIXED_DATE)
    });
    const snapshot = readCheckpoint(result.path);
    expect(snapshot).toEqual({
      sessionId: 'sid-1',
      lastActivity: FIXED_ISO,
      currentPlan: '',
      openQuestions: [],
      recentDecisions: [],
      recentArtifactPaths: [],
      gitStatus: '',
      skillsActive: [],
      todoState: [],
      reason: 'context-fill',
      createdAt: FIXED_ISO
    });
    expect(result.pruned).toEqual([]);
    expect(result.totalRetained).toBe(1);
  });

  it('when optional fields and session.json are present, should preserve them in the snapshot', () => {
    // given: a session.json with lastActivity plus every optional snapshot option
    // when: the checkpoint is written
    // then: all supplied values replace the defaults and lastActivity is loaded
    const root = makeRoot();
    writeSessionJson(root, 'sid-1', JSON.stringify({ lastActivity: '2026-12-21T08:30:00.000Z' }));
    const result = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'user-pause',
      now: at(FIXED_DATE),
      currentPlan: 'finish coverage',
      openQuestions: ['q1', 'q2'],
      recentDecisions: ['d1'],
      recentArtifactPaths: ['a/b.md'],
      gitStatus: ' M file.ts',
      skillsActive: ['peaks-code'],
      todoState: ['todo 1']
    });
    expect(readCheckpoint(result.path)).toEqual({
      sessionId: 'sid-1',
      lastActivity: '2026-12-21T08:30:00.000Z',
      currentPlan: 'finish coverage',
      openQuestions: ['q1', 'q2'],
      recentDecisions: ['d1'],
      recentArtifactPaths: ['a/b.md'],
      gitStatus: ' M file.ts',
      skillsActive: ['peaks-code'],
      todoState: ['todo 1'],
      reason: 'user-pause',
      createdAt: FIXED_ISO
    });
  });

  it('when session.json is malformed or lastActivity is not a string, should fall back to createdAt', () => {
    // given: a malformed session.json followed by one with a numeric lastActivity
    // when: a checkpoint is written in each state
    // then: both snapshots fall back to their own createdAt timestamp
    const root = makeRoot();
    writeSessionJson(root, 'sid-1', '{ bad json');
    const firstIso = '2026-12-22T01:00:00.000Z';
    const first = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'periodic',
      now: at(new Date(firstIso))
    });
    expect(readCheckpoint(first.path).lastActivity).toBe(firstIso);
    writeSessionJson(root, 'sid-1', JSON.stringify({ lastActivity: 42 }));
    const secondIso = '2026-12-22T02:00:00.000Z';
    const second = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'periodic',
      now: at(new Date(secondIso))
    });
    expect(readCheckpoint(second.path).lastActivity).toBe(secondIso);
    expect(second.pruned).toEqual([]);
    expect(second.totalRetained).toBe(2);
  });
});

describe('(render) persisted file, result and listing shapes', () => {
  it('when a checkpoint is persisted, should write pretty JSON with a trailing newline', () => {
    // given: a fixed clock and a bound-shaped session id
    // when: writeCheckpoint persists a snapshot
    // then: the result shape, POSIX path and raw JSON file all match the contract
    const root = makeRoot();
    const result = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'artifact-written',
      now: at(FIXED_DATE)
    });
    const expectedPath = toPosix(join(checkpointsDirOf(root, 'sid-1'), `${stamp(FIXED_ISO)}.json`));
    expect(result).toEqual({
      path: expectedPath,
      sessionId: 'sid-1',
      reason: 'artifact-written',
      createdAt: FIXED_ISO,
      pruned: [],
      totalRetained: 1
    });
    expect(result.path).not.toContain('\\');
    const raw = readFileSync(result.path, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).toContain('\n  "sessionId": "sid-1"');
    expect(JSON.parse(raw)).toEqual(readCheckpoint(result.path));
    expect(CHECKPOINT_CONSTANTS).toEqual({
      CHECKPOINTS_DIR: 'checkpoints',
      CHECKPOINT_FILENAME_EXT: '.json',
      MAX_CHECKPOINTS: 10
    });
  });

  it('when checkpoints have distinct mtimes, should list POSIX paths newest first and skip non-json entries', () => {
    // given: a checkpoints directory with three json files, a text file and a json-named directory
    // when: listCheckpointPaths and latestCheckpointPath run
    // then: only files are listed, ordered by mtime descending, and the newest is latest
    const root = makeRoot();
    const dir = checkpointsDirOf(root, 'sid-1');
    mkdirSync(dir, { recursive: true });
    const add = (name: string, body: unknown, date: Date): string => {
      const path = join(dir, name);
      writeFileSync(path, JSON.stringify(body), 'utf8');
      utimesSync(path, date, date);
      return path;
    };
    const oldest = add('old.json', { sessionId: 'sid-1' }, new Date('2026-01-01T00:00:00.000Z'));
    const newest = add(
      'newest.json',
      { sessionId: 'sid-1', currentPlan: 'newest' },
      new Date('2026-03-01T00:00:00.000Z')
    );
    const middle = add('middle.json', { sessionId: 'sid-1' }, new Date('2026-02-01T00:00:00.000Z'));
    writeFileSync(join(dir, 'notes.txt'), 'ignored', 'utf8');
    mkdirSync(join(dir, 'folder.json'));
    const paths = listCheckpointPaths(root, 'sid-1');
    expect(paths).toEqual([newest, middle, oldest].map(toPosix));
    expect(latestCheckpointPath(root, 'sid-1')).toBe(toPosix(newest));
    expect(readCheckpoint(paths[0] ?? '').currentPlan).toBe('newest');
  });

  it('when no checkpoint directory exists or the id is invalid, should return empty paths and null latest', () => {
    // given: a fresh project root with no checkpoints
    // when: listing is attempted for a valid id and a nested invalid id
    // then: both return an empty list and a null latest path
    const root = makeRoot();
    expect(listCheckpointPaths(root, 'sid-1')).toEqual([]);
    expect(latestCheckpointPath(root, 'sid-1')).toBeNull();
    expect(listCheckpointPaths(root, 'a/b')).toEqual([]);
    expect(latestCheckpointPath(root, 'a/b')).toBeNull();
  });

  it('when writing exceeds the retained cap, should prune the oldest files and report them', () => {
    // given: twelve older checkpoint files in the session directory
    // when: a thirteenth checkpoint is written
    // then: the three oldest files are removed and ten remain
    const root = makeRoot();
    const dir = checkpointsDirOf(root, 'sid-1');
    mkdirSync(dir, { recursive: true });
    const oldPaths: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      const name = `2020-01-01T00-${String(index).padStart(2, '0')}-00-000Z.json`;
      const path = join(dir, name);
      writeFileSync(
        path,
        JSON.stringify({ sessionId: 'sid-1', reason: 'periodic', createdAt: name }),
        'utf8'
      );
      const date = new Date(Date.UTC(2020, 0, 1, 0, index, 0));
      utimesSync(path, date, date);
      oldPaths.push(path);
    }
    const result = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'periodic',
      now: at(FIXED_DATE)
    });
    expect(result.pruned).toEqual(
      [oldPaths[2], oldPaths[1], oldPaths[0]].map((p) => toPosix(p ?? ''))
    );
    expect(result.totalRetained).toBe(10);
    expect(existsSync(oldPaths[0] ?? '')).toBe(false);
    expect(existsSync(oldPaths[1] ?? '')).toBe(false);
    expect(existsSync(oldPaths[2] ?? '')).toBe(false);
    expect(existsSync(oldPaths[3] ?? '')).toBe(true);
    expect(existsSync(result.path)).toBe(true);
    expect(listCheckpointPaths(root, 'sid-1')).toHaveLength(10);
    expect(latestCheckpointPath(root, 'sid-1')).toBe(toPosix(result.path));
  });
});

describe('(integration) observability event emission', () => {
  it('when a checkpoint is written, should append a checkpoint event to the session metrics file', () => {
    // given: a checkpoint request with plan and question counts
    // when: writeCheckpoint persists the snapshot
    // then: the metrics JSONL file contains one matching checkpoint event
    const root = makeRoot();
    const result = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'context-fill',
      now: at(FIXED_DATE),
      currentPlan: 'plan text',
      openQuestions: ['q1', 'q2'],
      recentDecisions: ['d1']
    });
    const metricsPath = join(sessionDirOf(root, 'sid-1'), 'metrics', 'slices.jsonl');
    expect(existsSync(metricsPath)).toBe(true);
    const lines = readFileSync(metricsPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    const event = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    expect(event).toEqual({
      schemaVersion: 1,
      ts: FIXED_ISO,
      sessionId: 'sid-1',
      category: 'checkpoint',
      detail: {
        reason: 'context-fill',
        checkpointPath: toPosix(result.path),
        currentPlanLength: 9,
        openQuestionsCount: 2,
        recentDecisionsCount: 1
      }
    });
  });

  it('when a second checkpoint is written in one session, should retain both and append a second event', () => {
    // given: a session that already has one checkpoint
    // when: a second checkpoint is written at a later clock time
    // then: both files remain and the metrics file has two event lines
    const root = makeRoot();
    writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'periodic',
      now: at(new Date('2026-12-22T01:00:00.000Z'))
    });
    const second = writeCheckpoint(root, {
      sessionId: 'sid-1',
      reason: 'user-close',
      now: at(new Date('2026-12-22T02:00:00.000Z'))
    });
    expect(second.totalRetained).toBe(2);
    expect(listCheckpointPaths(root, 'sid-1')).toHaveLength(2);
    const metricsPath = join(sessionDirOf(root, 'sid-1'), 'metrics', 'slices.jsonl');
    const lines = readFileSync(metricsPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const lastEvent = JSON.parse(lines[1] ?? '') as { detail?: { reason?: string } };
    expect(lastEvent.detail?.reason).toBe('user-close');
  });
});

describe('(a11y) refusal and filesystem error messages', () => {
  it('when an invalid session id is refused, should name the id and the single-segment rule', () => {
    // given: a traversal id and a nested id
    // when: a checkpoint write is attempted for each
    // then: the thrown messages are human-readable and identical in shape
    const root = makeRoot();
    expect(() =>
      writeCheckpoint(root, { sessionId: '..\\escape', reason: 'periodic', now: at(FIXED_DATE) })
    ).toThrow('Invalid session id: ..\\escape (must be a single path segment)');
    expect(() =>
      writeCheckpoint(root, { sessionId: 'sub/dir', reason: 'periodic', now: at(FIXED_DATE) })
    ).toThrow('Invalid session id: sub/dir (must be a single path segment)');
  });

  it('when readCheckpoint is given a missing file, should throw an error naming the path', () => {
    // given: a path with no checkpoint file
    // when: readCheckpoint reads it
    // then: the error is an ENOENT that includes the missing path
    const root = makeRoot();
    const missing = join(root, 'missing-checkpoint.json');
    expect(() => readCheckpoint(missing)).toThrow(/ENOENT/);
    expect(() => readCheckpoint(missing)).toThrow(missing);
  });
});
