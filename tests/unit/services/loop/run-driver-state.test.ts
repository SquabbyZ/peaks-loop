// tests/unit/services/loop/run-driver-state.test.ts
//
// Run-driver cycle persistence: the cycles directory layout, cycle-N.json
// writing and IO failure handling, plus loading with the legacy slice-dir
// fallback, malformed payload rejection and per-row score defaults/filtering.
// Filesystem fixtures live under os.tmpdir().
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (returns structured cycles, paths or null; no human-visible
// text or exit-code surface).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { sliceDir } from '../../../../src/services/loop/monotonic-runner.js';
import {
  cyclesDir,
  loadCycleAt,
  persistCycleRecord,
  type RunCycleContext
} from '../../../../src/services/loop/run-driver-state.js';
import type { MonotonicScoreRow } from '../../../../src/services/loop/monotonic-guard.js';

declareDimensions(
  'tests/unit/services/loop/run-driver-state.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'returns structured cycles, file paths or null; no terminal surface' }]
);

const SID = 'sess-driver';
const RID = 'rid-driver';
const EPOCH = new Date(0).toISOString();

const ROWS: readonly MonotonicScoreRow[] = [
  {
    evaluator: 'karpathy',
    score: 1,
    gateAction: 'pass',
    degraded: false,
    observedAt: '2026-12-22T00:00:00.000Z'
  },
  {
    evaluator: 'code-review',
    score: 0.5,
    gateAction: 'warn',
    degraded: true,
    observedAt: '2026-12-22T00:00:00.000Z'
  }
];

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-run-driver-'));
  roots.push(root);
  return root;
}

function ctx(root: string): RunCycleContext {
  return { projectRoot: root, sid: SID, rid: RID };
}

function cyclesFile(root: string, n: number): string {
  return join(cyclesDir(root, SID, RID), `cycle-${n}.json`);
}

function writeAt(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — cycle persistence and loading', () => {
  it('when cyclesDir is resolved, should append cycles to the slice dir', () => {
    // given: a temporary project root and session/request identifiers
    // when: cyclesDir composes the cycle folder
    // then: it sits directly under the monotonic-runner slice dir
    const root = tempRoot();

    expect(cyclesDir(root, SID, RID)).toBe(join(sliceDir(root, SID, RID), 'cycles'));
  });

  it('when persistCycleRecord writes a cycle, should return the path and JSON payload', () => {
    // given: a fresh project root and two score rows
    // when: persistCycleRecord persists cycle 2
    // then: the file exists with cycle, rid, sid, timestamp and rows
    const root = tempRoot();

    const path = persistCycleRecord(ctx(root), 2, ROWS);

    expect(path).toBe(cyclesFile(root, 2));
    expect(existsSync(path ?? '')).toBe(true);
    const payload = JSON.parse(readFileSync(path ?? '', 'utf8')) as Record<string, unknown>;
    expect(payload['cycle']).toBe(2);
    expect(payload['rid']).toBe(RID);
    expect(payload['sid']).toBe(SID);
    expect(Number.isNaN(Date.parse(String(payload['persistedAt'])))).toBe(false);
    expect(payload['scores']).toEqual(ROWS);
  });

  it('when the cycles path is blocked by a file, should return null from persistCycleRecord', () => {
    // given: a regular file occupying the cycles directory path
    // when: persistCycleRecord tries to create the directory
    // then: the mkdir failure is swallowed as a null result
    const root = tempRoot();
    writeAt(cyclesDir(root, SID, RID), 'blocked');

    expect(persistCycleRecord(ctx(root), 1, ROWS)).toBeNull();
  });

  it('when the target cycle path is a directory, should return null from persistCycleRecord', () => {
    // given: a directory occupying the cycle-5.json write path
    // when: persistCycleRecord tries to write the payload
    // then: the write failure is swallowed as a null result
    const root = tempRoot();
    mkdirSync(cyclesFile(root, 5), { recursive: true });

    expect(persistCycleRecord(ctx(root), 5, ROWS)).toBeNull();
  });

  it('when the cycle number is below one, should return null without reading files', () => {
    // given: a persisted cycle-0 file that would otherwise parse
    // when: loadCycleAt is asked for cycles 0 and -2
    // then: both non-positive requests short-circuit to null
    const root = tempRoot();
    writeAt(cyclesFile(root, 0), JSON.stringify({ cycle: 0, scores: [] }));

    expect(loadCycleAt(root, SID, RID, 0)).toBeNull();
    expect(loadCycleAt(root, SID, RID, -2)).toBeNull();
  });

  it('when a cycle was persisted, should round-trip the cycle and score rows', () => {
    // given: a persisted cycle-3 record
    // when: loadCycleAt loads cycle 3
    // then: the parsed cycle matches the persisted cycle and full rows
    const root = tempRoot();
    persistCycleRecord(ctx(root), 3, ROWS);

    expect(loadCycleAt(root, SID, RID, 3)).toEqual({ cycle: 3, scores: ROWS });
  });

  it('when the cycles file is missing but the legacy slice file exists, should load the legacy cycle', () => {
    // given: only the slice-dir cycle-4.json legacy file
    // when: loadCycleAt loads cycle 4
    // then: the legacy file is parsed with its cycle number
    const root = tempRoot();
    const legacy = join(sliceDir(root, SID, RID), 'cycle-4.json');
    writeAt(legacy, JSON.stringify({ cycle: 4, scores: ROWS }));

    expect(loadCycleAt(root, SID, RID, 4)).toEqual({ cycle: 4, scores: ROWS });
  });

  it('when neither the cycles nor legacy file exists, should return null', () => {
    // given: an empty temporary project root
    // when: loadCycleAt loads cycle 9
    // then: a missing file resolves to null
    const root = tempRoot();

    expect(loadCycleAt(root, SID, RID, 9)).toBeNull();
  });
});

describe('render — malformed payloads and row normalization', () => {
  it('when the cycle file contains invalid JSON or a non-object, should return null', () => {
    // given: cycle files containing broken JSON, null and a primitive number
    // when: loadCycleAt parses each variant
    // then: all three are rejected as null
    const root = tempRoot();
    const file = cyclesFile(root, 1);

    writeAt(file, '{ broken');
    expect(loadCycleAt(root, SID, RID, 1)).toBeNull();
    writeAt(file, 'null');
    expect(loadCycleAt(root, SID, RID, 1)).toBeNull();
    writeAt(file, '42');
    expect(loadCycleAt(root, SID, RID, 1)).toBeNull();
  });

  it('when cycle and scores fields are missing or wrong-typed, should fall back to empty scores and the requested cycle', () => {
    // given: a cycle object whose cycle is a string and scores is not an array
    // when: loadCycleAt loads cycle 6
    // then: the fallback cycle number is used and no rows are produced
    const root = tempRoot();
    writeAt(cyclesFile(root, 6), JSON.stringify({ cycle: 'nope', scores: 'not-array' }));

    expect(loadCycleAt(root, SID, RID, 6)).toEqual({ cycle: 6, scores: [] });
  });

  it('when score rows are malformed or missing optional fields, should filter bad rows and apply gate defaults', () => {
    // given: a scores array mixing invalid rows with pass/warn/block rows lacking scores or timestamps
    // when: loadCycleAt parses cycle 7
    // then: invalid rows are dropped and defaults plus observed values are normalized
    const root = tempRoot();
    const payload = {
      cycle: 7,
      scores: [
        null,
        42,
        {},
        { evaluator: 5, gateAction: 'pass' },
        { evaluator: 'bad-gate', gateAction: 'skip' },
        { evaluator: 'pass-default', gateAction: 'pass' },
        { evaluator: 'warn-default', gateAction: 'warn', degraded: true },
        { evaluator: 'block-default', gateAction: 'block' },
        {
          evaluator: 'observed',
          gateAction: 'warn',
          score: 0.25,
          observedAt: '2026-01-02T03:04:05.000Z',
          degraded: false
        },
        { evaluator: 'bad-score-type', gateAction: 'pass', score: 'high' }
      ]
    };
    writeAt(cyclesFile(root, 7), JSON.stringify(payload));

    expect(loadCycleAt(root, SID, RID, 7)).toEqual({
      cycle: 7,
      scores: [
        {
          evaluator: 'pass-default',
          score: 1,
          gateAction: 'pass',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'warn-default',
          score: 0.5,
          gateAction: 'warn',
          degraded: true,
          observedAt: EPOCH
        },
        {
          evaluator: 'block-default',
          score: 0,
          gateAction: 'block',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'observed',
          score: 0.25,
          gateAction: 'warn',
          degraded: false,
          observedAt: '2026-01-02T03:04:05.000Z'
        },
        {
          evaluator: 'bad-score-type',
          score: 1,
          gateAction: 'pass',
          degraded: false,
          observedAt: EPOCH
        }
      ]
    });
  });

  it('when the cycle path is a directory, should treat the read failure as null', () => {
    // given: a directory occupying the cycle-8.json path
    // when: loadCycleAt attempts to read it
    // then: the read error resolves to null rather than throwing
    const root = tempRoot();
    mkdirSync(cyclesFile(root, 8), { recursive: true });

    expect(loadCycleAt(root, SID, RID, 8)).toBeNull();
  });
});

describe('integration — cycles directory is isolated per session/request', () => {
  it('when two requests share a session, should keep their persisted cycles separate', () => {
    // given: two requests under the same session id
    // when: each persists a different cycle with different rows
    // then: loading each request returns only its own row set
    const root = tempRoot();
    const first = persistCycleRecord(ctx(root), 1, [ROWS[0] as MonotonicScoreRow]);
    const second = persistCycleRecord({ projectRoot: root, sid: SID, rid: 'rid-other' }, 1, [
      ROWS[1] as MonotonicScoreRow
    ]);

    expect(first).not.toBe(second);
    expect(loadCycleAt(root, SID, RID, 1)?.scores).toEqual([ROWS[0]]);
    expect(loadCycleAt(root, SID, 'rid-other', 1)?.scores).toEqual([ROWS[1]]);
  });
});
