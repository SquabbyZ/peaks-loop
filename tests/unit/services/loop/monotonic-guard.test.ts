// tests/unit/services/loop/monotonic-guard.test.ts
//
// Coverage for the cross-session signal loader of the monotonic-improvement
// guard: shared-dir discovery, highest numeric cycle selection, persisted row
// parsing and degradation scoring. Filesystem fixtures live under os.tmpdir().
// Dimensions covered: behavior, integration, render.
// a11y omitted: the loader returns a structured cycle or null; no
// human-visible text or exit code.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { loadCrossSessionSignal } from '../../../../src/services/loop/monotonic-guard.js';

declareDimensions(
  'tests/unit/services/loop/monotonic-guard.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'loader returns a structured cycle or null; no human-visible text or exit code'
    }
  ]
);

const SID = 'sess-cross';
const EPOCH = new Date(0).toISOString();
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-mono-guard-'));
  roots.push(root);
  return root;
}

function sharedDir(root: string, sid = SID): string {
  return join(root, '.peaks', '_sub_agents', sid, 'shared');
}

function writeAt(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function writeRaw(root: string, name: string, body: string, sid = SID): void {
  writeAt(join(sharedDir(root, sid), name), body);
}

function writeCycle(root: string, cycle: number, payload: unknown, sid = SID): void {
  writeRaw(root, `cycle-${cycle}.json`, JSON.stringify(payload), sid);
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — cycle selection and row parsing', () => {
  it('when the shared directory is missing, should return null', () => {
    // given: a project root with no .peaks/_sub_agents signal directory
    // when: loadCrossSessionSignal runs
    // then: the missing directory is treated as no signal
    const root = tempRoot();

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });

  it('when only non-cycle filenames exist, should return null', () => {
    // given: a shared dir with notes and malformed cycle names only
    // when: loadCrossSessionSignal runs
    // then: no candidate cycle is found and null returns
    const root = tempRoot();
    writeRaw(root, 'notes.md', 'hello');
    writeRaw(root, 'cycle-.json', '{}');
    writeRaw(root, 'cycle-abc.json', '{}');
    writeRaw(root, 'cycle-1.json.bak', '{}');

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });

  it('when several numeric cycles exist, should load the highest cycle number', () => {
    // given: cycle-2 and cycle-10 files with distinct evaluator rows
    // when: loadCrossSessionSignal runs
    // then: cycle-10 wins numerically over cycle-2
    const root = tempRoot();
    writeCycle(root, 2, { cycle: 2, scores: [{ evaluator: 'old', gateAction: 'pass' }] });
    writeCycle(root, 10, {
      scores: [{ evaluator: 'new', gateAction: 'pass', degraded: false }]
    });

    const result = loadCrossSessionSignal(root, SID);

    expect(result?.cycle).toBe(10);
    expect(result?.scores[0]?.evaluator).toBe('new');
  });

  it('when a persisted row mixes valid and invalid shapes, should keep only valid rows with derived scores', () => {
    // given: a cycle payload containing valid rows, defaulted fields and garbage entries
    // when: loadCrossSessionSignal runs
    // then: invalid rows are dropped and scores/observedAt defaults are applied
    const root = tempRoot();
    writeCycle(root, 1, {
      scores: [
        {
          evaluator: 'karpathy',
          gateAction: 'pass',
          degraded: false,
          observedAt: '2026-12-01T00:00:00.000Z',
          score: 0.9
        },
        { evaluator: 'code-review', gateAction: 'warn', degraded: false },
        { evaluator: 'pass-plain', gateAction: 'pass', degraded: false },
        { evaluator: 'block-plain', gateAction: 'block', degraded: false },
        { evaluator: 'security-review', gateAction: 'block', degraded: true },
        { evaluator: 'degraded-pass', gateAction: 'pass', degraded: true },
        { evaluator: 'perf', gateAction: 'pass', degraded: false, score: 0 },
        { evaluator: 'truthy-degraded', gateAction: 'warn', degraded: 'yes' },
        { evaluator: 'epoch-row', gateAction: 'warn', degraded: false, observedAt: 55 },
        { evaluator: 'no-gate', gateAction: 'bogus' },
        { gateAction: 'pass' },
        null,
        42,
        'text'
      ]
    });

    expect(loadCrossSessionSignal(root, SID)).toEqual({
      cycle: 1,
      scores: [
        {
          evaluator: 'karpathy',
          score: 0.9,
          gateAction: 'pass',
          degraded: false,
          observedAt: '2026-12-01T00:00:00.000Z'
        },
        {
          evaluator: 'code-review',
          score: 0.5,
          gateAction: 'warn',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'pass-plain',
          score: 1,
          gateAction: 'pass',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'block-plain',
          score: 0,
          gateAction: 'block',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'security-review',
          score: 0.25,
          gateAction: 'block',
          degraded: true,
          observedAt: EPOCH
        },
        {
          evaluator: 'degraded-pass',
          score: 0.25,
          gateAction: 'pass',
          degraded: true,
          observedAt: EPOCH
        },
        {
          evaluator: 'perf',
          score: 0,
          gateAction: 'pass',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'truthy-degraded',
          score: 0.5,
          gateAction: 'warn',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'epoch-row',
          score: 0.5,
          gateAction: 'warn',
          degraded: false,
          observedAt: EPOCH
        }
      ]
    });
  });

  it('when the payload sets an explicit cycle number, should prefer it over the filename', () => {
    // given: cycle-7.json whose payload says cycle 99
    // when: loadCrossSessionSignal runs
    // then: the persisted cycle field is returned
    const root = tempRoot();
    writeCycle(root, 7, { cycle: 99, scores: [] });

    expect(loadCrossSessionSignal(root, SID)).toEqual({ cycle: 99, scores: [] });
  });

  it('when the payload cycle is not a number, should fall back to the filename cycle', () => {
    // given: cycle-8.json whose payload cycle is a string
    // when: loadCrossSessionSignal runs
    // then: the filename cycle number 8 is used
    const root = tempRoot();
    writeCycle(root, 8, { cycle: 'nope', scores: [] });

    expect(loadCrossSessionSignal(root, SID)).toEqual({ cycle: 8, scores: [] });
  });

  it('when cycle zero is the only file, should return cycle zero rather than null', () => {
    // given: a single cycle-0.json payload without scores
    // when: loadCrossSessionSignal runs
    // then: cycle 0 returns with an empty score list
    const root = tempRoot();
    writeCycle(root, 0, {});

    expect(loadCrossSessionSignal(root, SID)).toEqual({ cycle: 0, scores: [] });
  });

  it('when scores is missing or not an array, should return an empty score list', () => {
    // given: one payload with a non-array scores field
    // when: loadCrossSessionSignal runs
    // then: the malformed scores field collapses to an empty array
    const root = tempRoot();
    writeCycle(root, 3, { cycle: 3, scores: 'nope' });

    expect(loadCrossSessionSignal(root, SID)).toEqual({ cycle: 3, scores: [] });
  });

  it('when the parsed payload is a primitive or null, should return null', () => {
    // given: separate shared dirs whose cycle-1.json holds null, a number and a string
    // when: loadCrossSessionSignal runs for each
    // then: every non-object payload returns null
    const payloads = ['null', '12', '"text"'];
    const results = payloads.map((body) => {
      const root = tempRoot();
      writeRaw(root, 'cycle-1.json', body);
      return loadCrossSessionSignal(root, SID);
    });

    expect(results).toEqual([null, null, null]);
  });
});

describe('integration — filesystem error handling', () => {
  it('when the shared path is a regular file, should return null without throwing', () => {
    // given: a shared path that is a file so readdir throws
    // when: loadCrossSessionSignal runs
    // then: the directory read failure is swallowed and null returns
    const root = tempRoot();
    writeAt(sharedDir(root), 'not a directory');

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });

  it('when the selected cycle file contains invalid JSON, should return null', () => {
    // given: cycle-1.json containing broken JSON
    // when: loadCrossSessionSignal runs
    // then: the parse failure is swallowed and null returns
    const root = tempRoot();
    writeRaw(root, 'cycle-1.json', '{broken');

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });

  it('when the selected cycle path is a directory, should return null on the read failure', () => {
    // given: a directory named cycle-4.json inside the shared dir
    // when: loadCrossSessionSignal runs
    // then: the file read error is swallowed and null returns
    const root = tempRoot();
    mkdirSync(join(sharedDir(root), 'cycle-4.json'), { recursive: true });

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });

  it('when only the requested sid directory exists, should ignore other sid folders', () => {
    // given: a cycle file under a different sid than the one requested
    // when: loadCrossSessionSignal runs for the empty sid
    // then: the other sid signal is not read
    const root = tempRoot();
    writeCycle(root, 5, { scores: [] }, 'other-sid');

    expect(loadCrossSessionSignal(root, SID)).toBeNull();
  });
});

describe('render — returned cycle envelope shape', () => {
  it('when a cycle loads, should expose exactly cycle and scores with row fields', () => {
    // given: a cycle with one persisted row
    // when: loadCrossSessionSignal runs
    // then: the top-level and row keys match the documented shape
    const root = tempRoot();
    writeCycle(root, 1, {
      scores: [{ evaluator: 'karpathy', gateAction: 'pass', degraded: false }]
    });

    const result = loadCrossSessionSignal(root, SID);

    expect(Object.keys(result ?? {}).sort()).toEqual(['cycle', 'scores']);
    expect(Object.keys(result?.scores[0] ?? {}).sort()).toEqual([
      'degraded',
      'evaluator',
      'gateAction',
      'observedAt',
      'score'
    ]);
  });
});
