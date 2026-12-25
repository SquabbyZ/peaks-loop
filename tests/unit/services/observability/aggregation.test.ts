// tests/unit/services/observability/aggregation.test.ts
//
// Edge-case coverage for the read-side aggregations: slice rollup ordering and
// duration refusals, the three outcome buckets, fanout role filtering, period
// boundaries, token-usage detail fallbacks, and the file-backed dashboard
// reader over a throwaway temp project.
//
// Dimensions:
//   - behavior:    aggregate values and refusal/fallback branches
//   - integration: temp-project JSONL reading through the real reader
//   - render:      OMITTED — aggregations return structured objects; the report
//                  formatter owns rendered text in its own test file
//   - a11y:        OMITTED — no human-facing text surface

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  aggregateDashboardMetrics,
  aggregateDashboardMetricsFromEvents,
  aggregateFanout,
  aggregateRepairCycles,
  aggregateSlices,
  aggregateStatus,
  filterByPeriod,
  periodStartIso,
  readAllSessionEvents,
  readSessionEvents,
  sliceOutcome
} from '../../../../src/services/observability/aggregation.js';
import type {
  ObservabilityEvent,
  ObservabilitySubagentRole
} from '../../../../src/services/observability/observability-service.js';
import type { SliceRollup } from '../../../../src/services/observability/aggregation-types.js';

declareDimensions(
  'tests/unit/services/observability/aggregation.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'aggregations return structured values, not rendered text' },
    { dim: 'a11y', reason: 'no human-facing text surface' }
  ]
);

const SESSION_ID = '2026-01-01-session-agg';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function tsAt(seconds: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
}

type Extra = {
  sliceRid?: string;
  role?: ObservabilitySubagentRole;
  detail?: Record<string, unknown>;
  ts?: string;
  sessionId?: string;
};

function event(
  category: ObservabilityEvent['category'],
  seconds: number,
  extra: Extra = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts: extra.ts ?? tsAt(seconds),
    sessionId: extra.sessionId ?? SESSION_ID,
    category,
    detail: extra.detail ?? {},
    ...(extra.sliceRid === undefined ? {} : { sliceRid: extra.sliceRid }),
    ...(extra.role === undefined ? {} : { role: extra.role })
  };
}

function transition(
  rid: string,
  to: string | null,
  seconds: number,
  role = 'rd'
): ObservabilityEvent {
  const detail: Record<string, unknown> = { artifactRole: role };
  if (to !== null) detail['to'] = to;
  return event('slice-transition', seconds, { sliceRid: rid, detail });
}

function rollup(overrides: Partial<SliceRollup>): SliceRollup {
  return {
    sliceRid: 'x',
    transitions: 0,
    firstTs: null,
    lastTs: null,
    durationMs: null,
    finalState: null,
    fanoutCount: 0,
    repairCycleCount: 0,
    success: false,
    ...overrides
  };
}

function writeMetrics(
  root: string,
  sessionId: string,
  events: ObservabilityEvent[],
  junk = ''
): void {
  const dir = join(root, '.peaks', '_runtime', sessionId, 'metrics');
  mkdirSync(dir, { recursive: true });
  const lines = events.map((entry) => JSON.stringify(entry));
  writeFileSync(join(dir, 'slices.jsonl'), `${[...lines].join('\n')}${junk}\n`, 'utf8');
}

describe('(behavior) slice outcomes and rollups', () => {
  it('when a rollup is scored, should classify success, failure and stalled outcomes', () => {
    // given: four rollups covering success priority, failure, in-flight and no-state
    // when: each outcome is read
    // then: success wins first, blocked fails and anything else stalls
    expect(sliceOutcome(rollup({ success: true, finalState: 'blocked' }))).toBe('success');
    expect(sliceOutcome(rollup({ finalState: 'blocked' }))).toBe('failed');
    expect(sliceOutcome(rollup({ finalState: 'qa-handoff' }))).toBe('stalled');
    expect(sliceOutcome(rollup({ finalState: null }))).toBe('stalled');
  });

  it('when slices span out-of-order and increasing timestamps, should compute bounds and durations', () => {
    // given: slice-a with decreasing timestamps, slice-c increasing, plus noise events
    // when: slices are aggregated
    // then: bounds, duration, final state and sort order are deterministic
    const events = [
      transition('002-slice-b', 'qa-handoff', 5),
      transition('slice-a', 'handed-off', 3),
      transition('slice-a', null, 1),
      transition('slice-c', 'draft', 0),
      transition('slice-c', 'blocked', 2),
      event('dispatch', 4, { role: 'rd' }),
      event('slice-transition', 2)
    ];
    const slices = aggregateSlices(events);
    expect(slices.map((row) => row.sliceRid)).toEqual(['slice-a', 'slice-b', 'slice-c']);
    expect(slices[0]).toMatchObject({
      transitions: 2,
      firstTs: tsAt(1),
      lastTs: tsAt(3),
      durationMs: 2000,
      finalState: 'handed-off',
      success: true,
      repairCycleCount: 0
    });
    expect(slices[1]).toMatchObject({
      transitions: 1,
      firstTs: tsAt(5),
      lastTs: tsAt(5),
      durationMs: 0,
      finalState: 'qa-handoff',
      success: false
    });
    expect(slices[2]).toMatchObject({
      transitions: 2,
      firstTs: tsAt(0),
      lastTs: tsAt(2),
      durationMs: 2000,
      finalState: 'blocked',
      success: false
    });
  });

  it('when timestamps are unparseable, should report zero duration instead of NaN', () => {
    // given: one slice with only invalid timestamps and one whose last timestamp is invalid
    // when: slices are aggregated
    // then: both duration values collapse to zero
    const events: ObservabilityEvent[] = [
      { ...transition('bad-a', 'handed-off', 0), ts: 'not-a-date' },
      { ...transition('bad-b', 'handed-off', 0), ts: tsAt(0) },
      { ...transition('bad-b', 'handed-off', 1), ts: 'not-a-date' }
    ];
    const slices = aggregateSlices(events);
    expect(slices.map((row) => row.sliceRid)).toEqual(['bad-a', 'bad-b']);
    expect(slices.every((row) => row.durationMs === 0)).toBe(true);
  });

  it('when events include every outcome and rework, should partition status counts and count fanout', () => {
    // given: slices reaching handed-off, blocked, qa-handoff, no state and two repair cycles
    // when: status is aggregated
    // then: the three buckets reconcile with totalSlices and peak cycles is derived
    const events: ObservabilityEvent[] = [
      transition('slice-ok', 'handed-off', 20),
      transition('slice-fail', 'blocked', 21),
      transition('slice-stall', 'qa-handoff', 22),
      transition('slice-noto', null, 23),
      transition('slice-rework', 'running', 0, 'qa'),
      transition('slice-rework', 'implemented', 1),
      transition('slice-rework', 'running', 2, 'qa'),
      transition('slice-rework', 'implemented', 3),
      event('dispatch', 30, { sliceRid: 'slice-ok', role: 'rd' }),
      event('dispatch', 31),
      event('cycle', 32)
    ];
    const status = aggregateStatus(events);
    expect(status).toEqual({
      totalEvents: 11,
      totalSlices: 5,
      successCount: 1,
      failCount: 1,
      stalledCount: 3,
      repairCyclePeak: 2,
      fanoutCostTotal: 2
    });
    expect(aggregateStatus([])).toEqual({
      totalEvents: 0,
      totalSlices: 0,
      successCount: 0,
      failCount: 0,
      stalledCount: 0,
      repairCyclePeak: 0,
      fanoutCostTotal: 0
    });
  });
});

describe('(behavior) fanout, repair cycles and periods', () => {
  it('when dispatch events carry valid, missing or unknown roles, should count only known roles', () => {
    // given: dispatches with known roles, one without a role, one with a retired role and a non-dispatch
    // when: fanout is aggregated
    // then: only known dispatch roles enter perRole and total; fresh calls start zeroed
    const events = [
      event('dispatch', 1, { role: 'rd' }),
      event('dispatch', 2, { role: 'rd' }),
      event('dispatch', 3, { role: 'qa' }),
      event('dispatch', 4),
      event('dispatch', 5, { role: 'security-reviewer' as ObservabilitySubagentRole }),
      event('cycle', 6, { role: 'rd' })
    ];
    const fanout = aggregateFanout(events);
    expect(fanout.total).toBe(3);
    expect(fanout.perRole).toEqual({
      rd: 2,
      qa: 1,
      'code-reviewer': 0,
      'karpathy-reviewer': 0,
      'peaks-security-audit': 0,
      'peaks-perf-audit': 0,
      prd: 0,
      ui: 0,
      sc: 0,
      txt: 0
    });
    expect(aggregateFanout([])).toEqual({ total: 0, perRole: { ...fanout.perRole, rd: 0, qa: 0 } });
  });

  it('when a slice reworks past the cap, should report cap hit and per-slice cycles', () => {
    // given: three QA-to-RD repair cycles on one slice
    // when: the repair report is built and slices aggregated
    // then: the v2 report marks the cap and the slice rollup carries the count
    const events: ObservabilityEvent[] = [];
    for (let cycle = 0; cycle < 3; cycle += 1) {
      events.push(transition('slice-r', 'running', cycle * 2, 'qa'));
      events.push(transition('slice-r', 'implemented', cycle * 2 + 1, 'rd'));
    }
    const report = aggregateRepairCycles(events);
    expect(report).toMatchObject({
      metric: 'repair-cycles',
      metricVersion: 2,
      totalCycles: 3,
      capHit: true,
      capHitCount: 1,
      perSlice: [{ sliceRid: 'slice-r', cycleCount: 3 }]
    });
    expect(report.qaRounds).toMatchObject({ total: 3, peak: 3 });
    expect(aggregateSlices(events)[0]?.repairCycleCount).toBe(3);
    expect(aggregateRepairCycles([])).toMatchObject({
      totalCycles: 0,
      capHit: false,
      capHitCount: 0,
      perSlice: []
    });
  });

  it('when period starts are computed, should honor UTC day, Monday week and month boundaries', () => {
    // given: fixed timestamps across a Wednesday, a Monday, a Sunday and a month edge
    // when: each period start is requested
    // then: the ISO string starts at the expected UTC boundary
    const wednesday = () => new Date('2026-01-07T15:30:45.123Z');
    expect(periodStartIso('day', wednesday)).toBe('2026-01-07T00:00:00.000Z');
    expect(periodStartIso('week', () => new Date('2026-01-05T12:00:00.000Z'))).toBe(
      '2026-01-05T00:00:00.000Z'
    );
    expect(periodStartIso('week', () => new Date('2026-01-04T12:00:00.000Z'))).toBe(
      '2025-12-29T00:00:00.000Z'
    );
    expect(periodStartIso('month', () => new Date('2026-02-15T08:00:00+02:00'))).toBe(
      '2026-02-01T00:00:00.000Z'
    );
    expect(periodStartIso('day')).toMatch(/T00:00:00\.000Z$/);
  });

  it('when events are filtered by period, should keep events at or after the start', () => {
    // given: events on the previous month, at the month start and later in the month
    // when: filtered by month and day with a fixed clock, and by month with the default clock
    // then: boundary events are included and earlier ones are dropped
    const events = [
      event('cycle', 0, { ts: '2025-12-31T23:59:59.999Z' }),
      event('cycle', 1, { ts: '2026-01-01T00:00:00.000Z' }),
      event('cycle', 2, { ts: '2026-01-02T00:00:00.000Z' })
    ];
    const fixedNow = () => new Date('2026-01-02T10:00:00.000Z');
    expect(filterByPeriod(events, 'month', fixedNow).map((entry) => entry.ts)).toEqual([
      '2026-01-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z'
    ]);
    expect(filterByPeriod(events, 'day', fixedNow).map((entry) => entry.ts)).toEqual([
      '2026-01-02T00:00:00.000Z'
    ]);
    const farFuture = event('cycle', 0, { ts: '2999-01-01T00:00:00.000Z' });
    const past = event('cycle', 0, { ts: '2000-01-01T00:00:00.000Z' });
    expect(filterByPeriod([past, farFuture], 'month').map((entry) => entry.ts)).toEqual([
      '2999-01-01T00:00:00.000Z'
    ]);
  });
});

describe('(behavior) dashboard metric aggregation', () => {
  it('when token usage varies in shape, should sum totalTokens or fall back to input plus output', () => {
    // given: events of every dashboard category with six token-usage detail shapes
    // when: metrics are aggregated with no cutoff
    // then: every category count and the best-effort token total are returned
    const events = [
      event('cycle', 0),
      event('token-usage', 1, { detail: { totalTokens: 100, inputTokens: 999 } }),
      event('token-usage', 2, { detail: { inputTokens: 10, outputTokens: 5 } }),
      event('token-usage', 3, { detail: { inputTokens: 7 } }),
      event('token-usage', 4, { detail: { outputTokens: 3 } }),
      event('token-usage', 5, {
        detail: { totalTokens: 'bad', inputTokens: 2, outputTokens: 'x' }
      }),
      event('token-usage', 6, { detail: {} }),
      event('dispatch', 7),
      event('dispatch', 8, { role: 'qa' }),
      event('post-compact', 9),
      event('monotonic-trigger', 10),
      event('lease', 11),
      event('checkpoint', 12)
    ];
    expect(aggregateDashboardMetricsFromEvents(events)).toEqual({
      cycleCount: 1,
      tokenCount: 127,
      dispatchCount: 2,
      compactCount: 1,
      monotonicTriggerCount: 1
    });
    expect(aggregateDashboardMetricsFromEvents(events, null)).toEqual({
      cycleCount: 1,
      tokenCount: 127,
      dispatchCount: 2,
      compactCount: 1,
      monotonicTriggerCount: 1
    });
  });

  it('when a since cutoff is supplied, should skip older finite timestamps only', () => {
    // given: cycles before and at the cutoff, a later dispatch and an event with invalid timestamp
    // when: metrics are aggregated with the cutoff and with an invalid date
    // then: the invalid timestamp is retained and the invalid cutoff disables filtering
    const events: ObservabilityEvent[] = [
      { ...event('cycle', 0), ts: '2026-01-01T00:00:00.000Z' },
      { ...event('cycle', 1), ts: '2026-01-02T00:00:00.000Z' },
      { ...event('dispatch', 2), ts: '2026-01-03T00:00:00.000Z' },
      { ...event('cycle', 3), ts: 'not-a-date' }
    ];
    const since = new Date('2026-01-02T00:00:00.000Z');
    expect(aggregateDashboardMetricsFromEvents(events, since)).toEqual({
      cycleCount: 2,
      tokenCount: 0,
      dispatchCount: 1,
      compactCount: 0,
      monotonicTriggerCount: 0
    });
    expect(aggregateDashboardMetricsFromEvents(events, new Date('bad'))).toEqual({
      cycleCount: 3,
      tokenCount: 0,
      dispatchCount: 1,
      compactCount: 0,
      monotonicTriggerCount: 0
    });
    expect(aggregateDashboardMetricsFromEvents([])).toEqual({
      cycleCount: 0,
      tokenCount: 0,
      dispatchCount: 0,
      compactCount: 0,
      monotonicTriggerCount: 0
    });
  });
});

describe('(integration) temp-project event files', () => {
  it('when a session metrics file exists, should aggregate it with cutoff, malformed lines and missing session handling', () => {
    // given: a temp project with valid, malformed and schema-invalid lines in one session file
    // when: dashboard metrics are read for that session, a missing session and an unsafe id
    // then: valid events are counted, junk is skipped and missing sessions return zeros
    const root = mkdtempSync(join(tmpdir(), 'peaks-agg-'));
    roots.push(root);
    const events: ObservabilityEvent[] = [
      event('cycle', 0, { ts: '2025-12-31T23:59:59.000Z' }),
      event('cycle', 1, { ts: '2026-01-01T00:00:00.000Z' }),
      event('token-usage', 2, { ts: '2026-01-01T00:00:00.000Z', detail: { totalTokens: 42 } }),
      event('token-usage', 2, {
        ts: '2026-01-01T00:00:00.000Z',
        detail: { inputTokens: 8, outputTokens: 2 }
      }),
      event('token-usage', 2, { ts: '2026-01-01T00:00:00.000Z', detail: { inputTokens: 3 } }),
      event('token-usage', 2, { ts: '2026-01-01T00:00:00.000Z', detail: { outputTokens: 4 } }),
      event('token-usage', 2, { ts: '2026-01-01T00:00:00.000Z', detail: {} }),
      event('dispatch', 3, { ts: '2026-01-02T00:00:00.000Z', role: 'rd' }),
      event('post-compact', 4, { ts: '2026-01-02T00:00:00.000Z' }),
      event('monotonic-trigger', 5, { ts: '2026-01-02T00:00:00.000Z' }),
      event('lease', 6, { ts: '2026-01-02T00:00:00.000Z' })
    ];
    const junk = '\n{not json\n' + JSON.stringify({ ...events[0], schemaVersion: 2 });
    writeMetrics(root, SESSION_ID, events, junk);
    const since = new Date('2026-01-01T00:00:00.000Z');
    expect(aggregateDashboardMetrics(root, SESSION_ID, since)).toEqual({
      cycleCount: 1,
      tokenCount: 59,
      dispatchCount: 1,
      compactCount: 1,
      monotonicTriggerCount: 1
    });
    expect(aggregateDashboardMetrics(root, SESSION_ID, new Date('bad')).cycleCount).toBe(2);
    expect(aggregateDashboardMetrics(root, 'missing-session', since)).toEqual({
      cycleCount: 0,
      tokenCount: 0,
      dispatchCount: 0,
      compactCount: 0,
      monotonicTriggerCount: 0
    });
    expect(aggregateDashboardMetrics(root, '../evil', since).cycleCount).toBe(0);
  });

  it('when multiple sessions have metrics, should read one session and sort all sessions by timestamp', () => {
    // given: two temp sessions whose events are written out of timestamp order
    // when: one session and all sessions are read
    // then: one-session reading preserves file order and all-session reading is timestamp-sorted
    const root = mkdtempSync(join(tmpdir(), 'peaks-agg-all-'));
    roots.push(root);
    const late = event('cycle', 30, { sessionId: SESSION_ID });
    const early = event('cycle', 10, { sessionId: 'second-session' });
    writeMetrics(root, SESSION_ID, [late]);
    writeMetrics(root, 'second-session', [early]);
    expect(readSessionEvents(root, SESSION_ID).map((entry) => entry.ts)).toEqual([late.ts]);
    expect(readAllSessionEvents(root).map((entry) => entry.ts)).toEqual([early.ts, late.ts]);
    const emptyRoot = mkdtempSync(join(tmpdir(), 'peaks-agg-empty-'));
    roots.push(emptyRoot);
    expect(readAllSessionEvents(emptyRoot)).toEqual([]);
  });
});
