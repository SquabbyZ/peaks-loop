// tests/unit/services/loop/monotonic-runner.test.ts
//
// Direct coverage for the monotonic-improvement runner: cycle loading from the
// session jsonl store and the legacy shared-dir fallback, cycle-index
// derivation, evaluator walking with per-evaluator degradation, persistence
// warnings, and the end-to-end report envelope.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  appendMetricLine,
  readMetricLines
} from '../../../../src/services/observability/jsonl-store.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  loadPreviousCycle,
  nextCycleIndex,
  resolveMonotonicContext,
  runMonotonicCheck,
  sliceDir
} from '../../../../src/services/loop/monotonic-runner.js';
import type { MonotonicScoreRow } from '../../../../src/services/loop/monotonic-guard.js';

const dispatcherState = vi.hoisted(() => ({ failKind: '' }));

vi.mock('../../../../src/services/loop/evaluator-dispatcher.js', () => ({
  dispatchEvaluator: (kind: string) => {
    if (dispatcherState.failKind === kind) throw new Error(`boom:${kind}`);
    if (kind === 'karpathy') return { kind, passed: true, gateAction: 'pass', degraded: false };
    if (kind === 'code-review') return { kind, passed: true, gateAction: 'warn', degraded: false };
    if (kind === 'security-review') {
      return { kind, passed: false, gateAction: 'block', degraded: false };
    }
    return { kind, passed: true, gateAction: 'warn', degraded: true };
  }
}));

declareDimensions('tests/unit/services/loop/monotonic-runner.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sess-mono';
const RID = 'rid-mono';
const EPOCH = new Date(0).toISOString();
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-mono-runner-'));
  roots.push(root);
  return root;
}

function cycleLine(rid: string, cycle: number, scores: unknown[] = []): string {
  return JSON.stringify({
    kind: 'monotonic-cycle',
    rid,
    cycle,
    persistedAt: '2026-12-22T00:00:00.000Z',
    scores
  });
}

function appendRaw(root: string, line: string, sid = SID): void {
  expect(appendMetricLine(root, sid, line)).toBe(true);
}

function cycleLines(root: string, sid = SID): Array<Record<string, unknown>> {
  return readMetricLines(root, sid)
    .map((raw) => JSON.parse(raw) as Record<string, unknown>)
    .filter((obj) => obj['kind'] === 'monotonic-cycle');
}

function eventLines(root: string, sid = SID): Array<Record<string, unknown>> {
  return readMetricLines(root, sid)
    .map((raw) => JSON.parse(raw) as Record<string, unknown>)
    .filter((obj) => obj['category'] === 'monotonic-trigger');
}

const MATCHING_ROWS: MonotonicScoreRow[] = [
  { evaluator: 'karpathy', score: 1, gateAction: 'pass', degraded: false, observedAt: EPOCH },
  { evaluator: 'code-review', score: 0.5, gateAction: 'warn', degraded: false, observedAt: EPOCH },
  {
    evaluator: 'security-review',
    score: 0,
    gateAction: 'block',
    degraded: false,
    observedAt: EPOCH
  },
  {
    evaluator: 'perf-baseline',
    score: 0.25,
    gateAction: 'warn',
    degraded: true,
    observedAt: EPOCH
  }
];

afterEach(() => {
  dispatcherState.failKind = '';
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — paths and context resolution', () => {
  it('when sliceDir and resolveMonotonicContext run, should resolve session-scoped paths and echo inputs', () => {
    // given: a temp project root and explicit vs implicit project options
    // when: sliceDir and resolveMonotonicContext resolve the context
    // then: the slice dir lives under the session loop dir and options are echoed
    const root = tempRoot();
    expect(sliceDir(root, SID, RID)).toBe(join(getSessionDir(root, SID), 'loop', RID));
    const explicit = resolveMonotonicContext({ project: root, session: SID, rid: RID });
    expect(explicit).toEqual({ projectRoot: root, sid: SID, rid: RID });
    const implicit = resolveMonotonicContext({ session: SID, rid: RID });
    expect(implicit.sid).toBe(SID);
    expect(implicit.rid).toBe(RID);
    expect(implicit.projectRoot.length).toBeGreaterThan(0);
  });

  it('when no prior cycle exists, should return null and start at cycle 1', () => {
    // given: an empty temp project
    // when: loadPreviousCycle and nextCycleIndex run
    // then: both observe no previous cycle
    const root = tempRoot();
    expect(loadPreviousCycle(root, SID, RID)).toBeNull();
    expect(nextCycleIndex(root, SID, RID)).toBe(1);
  });
});

describe('behavior — jsonl cycle loading', () => {
  it('when the jsonl store has malformed, unrelated and matching lines, should return the newest matching cycle', () => {
    // given: junk lines, another rid, an invalid score row and a rich cycle-3 line
    // when: loadPreviousCycle scans from the tail
    // then: the cycle-3 line is normalized and trailing junk is ignored
    const root = tempRoot();
    appendRaw(root, '{bad json');
    appendRaw(root, '42');
    appendRaw(root, JSON.stringify({ kind: 'other', rid: RID, cycle: 9, scores: [] }));
    appendRaw(root, cycleLine('other-rid', 8, []));
    appendRaw(
      root,
      cycleLine(RID, 3, [
        { evaluator: 'karpathy', gateAction: 'pass' },
        { evaluator: 'code-review', gateAction: 'warn' },
        { evaluator: 'security-review', gateAction: 'block' },
        {
          evaluator: 'perf-baseline',
          gateAction: 'pass',
          score: 0.9,
          degraded: true,
          observedAt: '2026-01-01T00:00:00.000Z'
        },
        { evaluator: 'warn-scored', gateAction: 'warn', score: 0.7 },
        null,
        'str',
        { gateAction: 'pass' },
        { evaluator: 'bad-gate', gateAction: 'skip' }
      ])
    );
    appendRaw(root, '{bad json');
    appendRaw(root, JSON.stringify({ kind: 'other', rid: RID, cycle: 99, scores: [] }));
    expect(loadPreviousCycle(root, SID, RID)).toEqual({
      cycle: 3,
      scores: [
        {
          evaluator: 'karpathy',
          score: 1,
          gateAction: 'pass',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'code-review',
          score: 0.5,
          gateAction: 'warn',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'security-review',
          score: 0,
          gateAction: 'block',
          degraded: false,
          observedAt: EPOCH
        },
        {
          evaluator: 'perf-baseline',
          score: 0.9,
          gateAction: 'pass',
          degraded: true,
          observedAt: '2026-01-01T00:00:00.000Z'
        },
        {
          evaluator: 'warn-scored',
          score: 0.7,
          gateAction: 'warn',
          degraded: false,
          observedAt: EPOCH
        }
      ]
    });
    appendRaw(root, cycleLine(RID, 5, [{ evaluator: 'karpathy', gateAction: 'pass' }]));
    expect(loadPreviousCycle(root, SID, RID)?.cycle).toBe(5);
    expect(nextCycleIndex(root, SID, RID)).toBe(6);
  });

  it('when a matching cycle line omits cycle or carries a non-array scores field, should default to zero and empty', () => {
    // given: a matching line with only kind and rid plus a string scores field
    // when: loadPreviousCycle parses it
    // then: cycle defaults to 0 and scores to an empty list
    const root = tempRoot();
    appendRaw(root, JSON.stringify({ kind: 'monotonic-cycle', rid: RID, scores: 'nope' }));
    expect(loadPreviousCycle(root, SID, RID)).toEqual({ cycle: 0, scores: [] });
    expect(nextCycleIndex(root, SID, RID)).toBe(1);
  });
});

describe('integration — legacy shared-dir fallback', () => {
  function legacyDir(root: string): string {
    const dir = join(root, '.peaks', '_sub_agents', SID, 'shared');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  it('when jsonl has no matching cycle, should read the highest legacy cycle file', () => {
    // given: a legacy dir with cycle-1, cycle-2 and junk entries plus a non-matching jsonl line
    // when: loadPreviousCycle falls back to the legacy dir
    // then: the highest cycle file is parsed and drives nextCycleIndex
    const root = tempRoot();
    appendRaw(root, cycleLine('other-rid', 7, []));
    const dir = legacyDir(root);
    writeFileSync(join(dir, 'cycle-1.json'), JSON.stringify({ cycle: 1, scores: [] }), 'utf8');
    writeFileSync(
      join(dir, 'cycle-2.json'),
      JSON.stringify({
        cycle: 2,
        scores: [{ evaluator: 'karpathy', gateAction: 'pass', score: 0.8, degraded: true }]
      }),
      'utf8'
    );
    writeFileSync(join(dir, 'junk.txt'), 'ignored', 'utf8');
    expect(loadPreviousCycle(root, SID, RID)).toEqual({
      cycle: 2,
      scores: [
        {
          evaluator: 'karpathy',
          score: 0.8,
          gateAction: 'pass',
          degraded: true,
          observedAt: EPOCH
        }
      ]
    });
    expect(nextCycleIndex(root, SID, RID)).toBe(3);
  });

  it('when legacy cycle files are malformed or absent, should return null and use filename fallbacks', () => {
    // given: legacy dirs with bad JSON, non-object JSON, filename-only cycle and no cycle files
    // when: loadPreviousCycle runs against each
    // then: malformed files yield null and a valid file without cycle uses its filename number
    const root = tempRoot();
    const dir = legacyDir(root);
    writeFileSync(join(dir, 'cycle-3.json'), 'not json', 'utf8');
    expect(loadPreviousCycle(root, SID, RID)).toBeNull();
    writeFileSync(join(dir, 'cycle-3.json'), '"just a string"', 'utf8');
    expect(loadPreviousCycle(root, SID, RID)).toBeNull();
    writeFileSync(join(dir, 'cycle-3.json'), '[1,2]', 'utf8');
    expect(loadPreviousCycle(root, SID, RID)).toEqual({ cycle: 3, scores: [] });
    writeFileSync(
      join(dir, 'cycle-3.json'),
      JSON.stringify({ scores: [{ evaluator: 'karpathy', gateAction: 'pass' }] }),
      'utf8'
    );
    expect(loadPreviousCycle(root, SID, RID)).toEqual({
      cycle: 3,
      scores: [
        { evaluator: 'karpathy', score: 1, gateAction: 'pass', degraded: false, observedAt: EPOCH }
      ]
    });
    writeFileSync(join(dir, 'cycle-4.json'), JSON.stringify({ cycle: 9, scores: [] }), 'utf8');
    expect(loadPreviousCycle(root, SID, RID)?.cycle).toBe(9);
    const empty = tempRoot();
    const emptyDir = legacyDir(empty);
    writeFileSync(join(emptyDir, 'notes.md'), 'no cycles here', 'utf8');
    expect(loadPreviousCycle(empty, SID, RID)).toBeNull();
  });

  it('when jsonl has a matching cycle, should prefer it over a legacy cycle file', () => {
    // given: a legacy cycle-9 file and a jsonl cycle-2 line for the same rid
    // when: loadPreviousCycle runs
    // then: the jsonl cycle wins
    const root = tempRoot();
    const dir = legacyDir(root);
    writeFileSync(join(dir, 'cycle-9.json'), JSON.stringify({ cycle: 9, scores: [] }), 'utf8');
    appendRaw(root, cycleLine(RID, 2, []));
    expect(loadPreviousCycle(root, SID, RID)).toEqual({ cycle: 2, scores: [] });
  });
});

describe('behavior — runMonotonicCheck verdicts and persistence', () => {
  it('when no previous cycle exists, should walk four evaluators, skip monotonicity and persist cycle 1', () => {
    // given: an empty temp project and the mocked dispatcher verdicts
    // when: runMonotonicCheck executes with default options
    // then: cycle 1 is persisted, rows are normalized and the report is skip
    const root = tempRoot();
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID });
    expect(result.currentCycle).toBe(1);
    expect(result.previousCycle).toBeNull();
    expect(result.persistedAt).toBe(`jsonl:${SID}#cycle=1`);
    expect(result.warnings).toBeUndefined();
    expect(
      result.rows.map(({ evaluator, score, gateAction, degraded }) => ({
        evaluator,
        score,
        gateAction,
        degraded
      }))
    ).toEqual([
      { evaluator: 'karpathy', score: 1, gateAction: 'pass', degraded: false },
      { evaluator: 'code-review', score: 0.5, gateAction: 'warn', degraded: false },
      { evaluator: 'security-review', score: 0, gateAction: 'block', degraded: false },
      { evaluator: 'perf-baseline', score: 0.25, gateAction: 'warn', degraded: true }
    ]);
    expect(result.rows.every((row) => typeof row.observedAt === 'string')).toBe(true);
    expect(result.report).toMatchObject({
      status: 'skip',
      ok: true,
      code: 'MONOTONIC_NO_PREVIOUS',
      previousCycle: null,
      currentCycle: 1,
      monotonicityViolation: false,
      regressions: [],
      threshold: 0.05
    });
    expect(cycleLines(root)).toHaveLength(1);
    expect(cycleLines(root)[0]).toMatchObject({ rid: RID, cycle: 1 });
    expect(eventLines(root)).toHaveLength(0);
  });

  it('when a previous cycle matches current scores, should auto-increment the cycle and emit a pass report', () => {
    // given: a persisted cycle 1 with the same scores the dispatcher will return
    // when: runMonotonicCheck runs
    // then: cycle 2 passes and a monotonic-trigger event records the pass
    const root = tempRoot();
    appendRaw(root, cycleLine(RID, 1, MATCHING_ROWS));
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID });
    expect(result.currentCycle).toBe(2);
    expect(result.previousCycle).toBe(1);
    expect(result.persistedAt).toBe(`jsonl:${SID}#cycle=2`);
    expect(result.report).toMatchObject({
      status: 'pass',
      ok: true,
      code: 'MONOTONIC_OK',
      previousCycle: 1,
      currentCycle: 2,
      monotonicityViolation: false
    });
    expect(cycleLines(root)).toHaveLength(2);
    expect(eventLines(root)).toHaveLength(1);
    expect(eventLines(root)[0]?.['detail']).toEqual({
      report: 'pass',
      action: 'MONOTONIC_OK'
    });
  });

  it('when an evaluator regresses beyond the threshold, should block and report the regression', () => {
    // given: a prior cycle where karpathy scored 2 while the dispatcher now returns pass 1
    // when: runMonotonicCheck runs
    // then: the report blocks with one named regression and emits a block event
    const root = tempRoot();
    appendRaw(root, cycleLine(RID, 1, [{ ...MATCHING_ROWS[0], score: 2 }]));
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID });
    expect(result.report).toMatchObject({
      status: 'block',
      ok: false,
      code: 'MONOTONIC_VIOLATION',
      monotonicityViolation: true,
      previousCycle: 1,
      currentCycle: 2,
      regressions: [{ evaluator: 'karpathy', previousScore: 2, currentScore: 1, delta: 1 }]
    });
    expect(result.report.reason).toContain('MONOTONICITY_VIOLATION');
    expect(eventLines(root)[0]?.['detail']).toEqual({
      report: 'block',
      action: 'MONOTONIC_VIOLATION'
    });
  });

  it('when threshold and cycle are supplied, should honor both overrides', () => {
    // given: a prior karpathy score of 2, a threshold of 1.5 and an explicit cycle 7
    // when: runMonotonicCheck runs
    // then: the delta of 1 is tolerated and cycle 7 is persisted
    const root = tempRoot();
    appendRaw(root, cycleLine(RID, 1, [{ ...MATCHING_ROWS[0], score: 2 }]));
    const result = runMonotonicCheck({
      projectRoot: root,
      sid: SID,
      rid: RID,
      threshold: 1.5,
      cycle: 7
    });
    expect(result.currentCycle).toBe(7);
    expect(result.previousCycle).toBe(1);
    expect(result.persistedAt).toBe(`jsonl:${SID}#cycle=7`);
    expect(result.report).toMatchObject({
      status: 'pass',
      threshold: 1.5,
      currentCycle: 7,
      previousCycle: 1
    });
  });

  it('when an evaluator dispatcher throws, should degrade that row to a warn 0.25 row', () => {
    // given: the code-review dispatcher throwing during the walk
    // when: runMonotonicCheck runs
    // then: the walk still returns four rows with code-review degraded
    const root = tempRoot();
    dispatcherState.failKind = 'code-review';
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID });
    expect(result.rows).toHaveLength(4);
    const degraded = result.rows.find((row) => row.evaluator === 'code-review');
    expect(degraded).toMatchObject({
      score: 0.25,
      gateAction: 'warn',
      degraded: true
    });
    expect(Number.isNaN(Date.parse(degraded?.observedAt ?? ''))).toBe(false);
    expect(result.rows.find((row) => row.evaluator === 'karpathy')?.score).toBe(1);
  });

  it('when persistence is disabled, should return no persistedAt and append no cycle line', () => {
    // given: an empty project and persist false
    // when: runMonotonicCheck runs
    // then: no cycle line is written and persistedAt is null
    const root = tempRoot();
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID, persist: false });
    expect(result.persistedAt).toBeNull();
    expect(result.warnings).toBeUndefined();
    expect(result.currentCycle).toBe(1);
    expect(cycleLines(root)).toHaveLength(0);
    expect(readMetricLines(root, SID)).toHaveLength(0);
  });

  it('when the session id is invalid, should return an append warning without throwing', () => {
    // given: a session id containing a path separator
    // when: runMonotonicCheck runs
    // then: evaluation still completes and the persistence warning is surfaced
    const root = tempRoot();
    const badSid = 'bad/id';
    const result = runMonotonicCheck({ projectRoot: root, sid: badSid, rid: RID });
    expect(result.sid).toBe(badSid);
    expect(result.rows).toHaveLength(4);
    expect(result.currentCycle).toBe(1);
    expect(result.persistedAt).toBeNull();
    expect(result.warnings).toEqual([`append-failed: jsonl-store for sid=${badSid} cycle=1`]);
    expect(result.report.status).toBe('skip');
  });
});

describe('render — result envelope fields', () => {
  it('when a run completes, should expose the documented result fields', () => {
    // given: a temp project with persistence disabled
    // when: runMonotonicCheck returns
    // then: the result carries exactly the documented top-level fields
    const root = tempRoot();
    const result = runMonotonicCheck({ projectRoot: root, sid: SID, rid: RID, persist: false });
    expect(Object.keys(result).sort()).toEqual([
      'currentCycle',
      'persistedAt',
      'previousCycle',
      'projectRoot',
      'report',
      'rid',
      'rows',
      'sid'
    ]);
  });
});

describe('a11y — plain warning and status strings', () => {
  it('when persistence fails, should surface a readable warning and plain report status', () => {
    // given: an invalid session id
    // when: runMonotonicCheck returns
    // then: report status is plain text and the warning names the append failure
    const root = tempRoot();
    const result = runMonotonicCheck({ projectRoot: root, sid: 'bad/id', rid: RID });
    expect(result.report.status).toBe('skip');
    expect(result.warnings?.[0]).toContain('append-failed: jsonl-store');
  });
});
