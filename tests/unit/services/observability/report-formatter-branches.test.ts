// tests/unit/services/observability/report-formatter-branches.test.ts
//
// Branch coverage for the markdown observability report: duration and padding
// helpers, empty tables, scope and warning headers, outcome markers, fanout
// zero rows, repair-cycle cap lines, the top-5 slowest ordering, and the
// optional near-miss / hotspot sections.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — the formatter is pure and reads no filesystem,
// process or environment state.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  REPAIR_CYCLE_METRIC_VERSION,
  type Period,
  type RepairCycleReport,
  type SliceRollup,
  type StatusAggregate
} from '../../../../src/services/observability/aggregation.js';
import { ZERO_FANOUT } from '../../../../src/services/observability/aggregation-types.js';
import { computeNearMiss } from '../../../../src/services/observability/near-miss.js';
import {
  __reportTestHelpers,
  renderObservabilityReport,
  type ReportInput
} from '../../../../src/services/observability/report-formatter.js';

declareDimensions(
  'tests/unit/services/observability/report-formatter-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the formatter is a pure function: no file, process or environment is read'
    }
  ]
);

function status(over: Partial<StatusAggregate> = {}): StatusAggregate {
  return {
    totalEvents: 0,
    totalSlices: 0,
    successCount: 0,
    failCount: 0,
    stalledCount: 0,
    repairCyclePeak: 0,
    fanoutCostTotal: 0,
    ...over
  };
}

function slice(sliceRid: string, over: Partial<SliceRollup> = {}): SliceRollup {
  return {
    sliceRid,
    transitions: 1,
    firstTs: null,
    lastTs: null,
    durationMs: null,
    finalState: null,
    fanoutCount: 0,
    repairCycleCount: 0,
    success: false,
    ...over
  };
}

function repairCycles(over: Partial<RepairCycleReport> = {}): RepairCycleReport {
  return {
    metric: 'repair-cycles',
    metricVersion: REPAIR_CYCLE_METRIC_VERSION,
    definition: 'A repair cycle definition.',
    totalCycles: 0,
    cap: 3,
    capHit: false,
    capHitCount: 0,
    perSlice: [{ sliceRid: 'slice-a', cycleCount: 0 }],
    qaRounds: { metric: 'qa-rounds', total: 0, peak: 0, perSlice: [] },
    legacyQaEventCount: {
      metric: 'qa-role-transition-event-count',
      metricVersion: 1,
      note: 'legacy note text',
      total: 0,
      peak: 0,
      capHitCount: 0,
      perSlice: []
    },
    ...over
  };
}

function input(over: Partial<ReportInput> = {}): ReportInput {
  const period: Period = 'month';
  return {
    scope: 'session',
    scopeId: 'session-1',
    period,
    generatedAt: '2026-12-22T00:00:00.000Z',
    status: status(),
    slices: [slice('slice-a')],
    fanout: { total: 0, perRole: { ...ZERO_FANOUT } },
    repairCycles: repairCycles(),
    ...over
  };
}

function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(heading);
  if (start === -1) throw new Error(`missing section ${heading}`);
  const next = markdown.indexOf('\n## ', start + heading.length);
  return next === -1 ? markdown.slice(start) : markdown.slice(start, next);
}

describe('(behavior) padding and duration helpers', () => {
  it('when a value is shorter than the width, should pad with trailing spaces', () => {
    // given: short strings and a number with a target width
    // when: the test helper pad is called
    // then: shorter values gain spaces and longer values are untouched
    const { pad } = __reportTestHelpers;
    expect(pad('ab', 5)).toBe('ab   ');
    expect(pad(7, 3)).toBe('7  ');
    expect(pad('abcdef', 3)).toBe('abcdef');
    expect(pad('abc', 3)).toBe('abc');
  });

  it('when durations span null, zero, milliseconds, seconds and minutes, should format each bucket', () => {
    // given: representative durations for every formatting bucket
    // when: the test helper formatDurationMs is called
    // then: each value renders in its bucket and null/zero render as 0
    const { formatDurationMs } = __reportTestHelpers;
    expect(formatDurationMs(null)).toBe('0');
    expect(formatDurationMs(0)).toBe('0');
    expect(formatDurationMs(999)).toBe('999ms');
    expect(formatDurationMs(1500)).toBe('1.5s');
    expect(formatDurationMs(90_000)).toBe('1.5m');
  });
});

describe('(render) header scope and warnings', () => {
  it('when the scope is all sessions with warnings, should render the all-sessions header and each warning', () => {
    // given: an all-sessions report carrying two warnings
    // when: the report is rendered
    // then: the scope label and both warning lines are present
    const markdown = renderObservabilityReport(
      input({ scope: 'all-sessions', scopeId: 'ignored', warnings: ['first warning', 'second'] })
    );
    expect(markdown).toContain('- **scope**: all sessions');
    expect(markdown).toContain('> **warning**: first warning');
    expect(markdown).toContain('> **warning**: second');
  });

  it('when the session scope has an empty warning list, should render no warning line', () => {
    // given: a session-scoped report with an explicit empty warnings array
    // when: the report is rendered
    // then: the scope id is shown and no warning line appears
    const markdown = renderObservabilityReport(input({ warnings: [] }));
    expect(markdown).toContain('- **scope**: session `session-1`');
    expect(markdown).not.toContain('> **warning**:');
  });
});

describe('(render) slice table branches', () => {
  it('when there are no slices, should say none were recorded and omit the table header', () => {
    // given: a report with an empty slice list
    // when: the report is rendered
    // then: the empty-state sentence replaces the table
    const markdown = renderObservabilityReport(input({ slices: [] }));
    expect(section(markdown, '## Slices')).toContain(
      '_No slice transitions recorded for this period._'
    );
    expect(markdown).not.toContain('| rid | transitions | final state | duration | outcome |');
  });

  it('when slices carry different final states and durations, should render each row with its marker', () => {
    // given: success, failed, stalled and zero-duration slices with missing final states
    // when: the report is rendered
    // then: each row carries its outcome marker, formatted duration and final-state fallback
    const markdown = renderObservabilityReport(
      input({
        slices: [
          slice('s-success', { success: true, finalState: 'handed-off', durationMs: 500 }),
          slice('s-failed', { finalState: 'blocked', durationMs: null }),
          slice('s-stalled', { finalState: null, durationMs: 120_000 }),
          slice('s-zero', { finalState: 'qa-handoff', durationMs: 0 })
        ]
      })
    );
    const row = (rid: string): string =>
      markdown.split('\n').find((line) => line.startsWith(`| ${rid} |`)) ?? '';
    expect(row('s-success')).toContain('| handed-off | 500ms | ✓ |');
    expect(row('s-failed')).toContain('| blocked | 0 | ✗ |');
    expect(row('s-stalled')).toContain('| — | 2.0m | … |');
    expect(row('s-zero')).toContain('| qa-handoff | 0 | … |');
  });
});

describe('(render) fanout and repair-cycle tables', () => {
  it('when no dispatch was recorded, should render the fanout empty state', () => {
    // given: a report with zero fanout
    // when: the report is rendered
    // then: the fanout section carries the empty sentence
    const markdown = renderObservabilityReport(input());
    expect(section(markdown, '## Fanout')).toContain(
      '_No sub-agent dispatches recorded for this period._'
    );
  });

  it('when some roles have zero dispatches, should render only positive roles plus the total', () => {
    // given: fanout with two dispatches for rd and zero for every other role
    // when: the report is rendered
    // then: only rd is listed and the total row is present
    const markdown = renderObservabilityReport(
      input({ fanout: { total: 2, perRole: { ...ZERO_FANOUT, rd: 2 } } })
    );
    const fanout = section(markdown, '## Fanout');
    expect(fanout).toContain('| rd | 2 |');
    expect(fanout).not.toContain('| qa | 0 |');
    expect(fanout).toContain('| **total** | **2** |');
  });

  it('when there are no repair-cycle slices, should render the empty state after the metric lines', () => {
    // given: a repair-cycle report with no per-slice rows
    // when: the report is rendered
    // then: the metric and definition survive while the table is replaced by the empty sentence
    const markdown = renderObservabilityReport(
      input({ repairCycles: repairCycles({ perSlice: [] }) })
    );
    const repair = section(markdown, '## Repair cycles');
    expect(repair).toContain('- **metric**: `repair-cycles`');
    expect(repair).toContain('_No slice transitions recorded for this period._');
    expect(repair).not.toContain('| slice rid | repair cycles |');
  });

  it('when a repair-cycle cap is hit, should render the cap hit yes and the per-slice count', () => {
    // given: a repair-cycle report with a cap hit and a cycle count
    // when: the report is rendered
    // then: the cap-hit line says yes and the row shows the count
    const markdown = renderObservabilityReport(
      input({
        repairCycles: repairCycles({
          perSlice: [{ sliceRid: 'slice-a', cycleCount: 2 }],
          totalCycles: 2,
          capHit: true,
          capHitCount: 1
        })
      })
    );
    const repair = section(markdown, '## Repair cycles');
    expect(repair).toContain('| slice-a | 2 |');
    expect(repair).toContain('- **cap hit**: yes');
    expect(repair).toContain('- **slices at cap');
    expect(repair).toContain('legacy note text');
  });

  it('when the cap is not hit, should render the cap hit no line', () => {
    // given: a repair-cycle report with capHit false
    // when: the report is rendered
    // then: the cap-hit line says no
    const markdown = renderObservabilityReport(input());
    expect(section(markdown, '## Repair cycles')).toContain('- **cap hit**: no');
  });
});

describe('(render) top slowest slices', () => {
  it('when more than five slices have durations, should sort descending and keep only positive top five', () => {
    // given: eight slices with null, zero and positive durations
    // when: the report is rendered
    // then: only the five largest positive durations appear in descending order
    const markdown = renderObservabilityReport(
      input({
        slices: [
          slice('a', { durationMs: null }),
          slice('b', { durationMs: 0 }),
          slice('c', { durationMs: 5000 }),
          slice('d', { durationMs: 3000 }),
          slice('e', { durationMs: 7000 }),
          slice('f', { durationMs: 1000 }),
          slice('g', { durationMs: 9000, finalState: null }),
          slice('h', { durationMs: 2000 })
        ]
      })
    );
    const slowest = section(markdown, '## Top-5 slowest slices');
    expect(slowest).not.toContain('_No slice durations available._');
    expect(slowest).not.toContain('| f |');
    expect(slowest).not.toContain('| a |');
    expect(slowest).not.toContain('| b |');
    const positions = ['g', 'e', 'c', 'd', 'h'].map((rid) => slowest.indexOf(`| ${rid} |`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);
    expect(slowest).toContain('| g | 9.0s | 1 | — |');
  });

  it('when no slice has a positive duration, should render the no-durations sentence', () => {
    // given: slices whose durations are all null or zero
    // when: the report is rendered
    // then: the empty-state sentence replaces the slowest table
    const markdown = renderObservabilityReport(
      input({ slices: [slice('a', { durationMs: null }), slice('b', { durationMs: 0 })] })
    );
    expect(section(markdown, '## Top-5 slowest slices')).toContain(
      '_No slice durations available._'
    );
  });
});

describe('(behavior) optional measurement sections', () => {
  it('when a near-miss report is supplied, should place its section between the summary and slices', () => {
    // given: a report with a computed near-miss measurement
    // when: the report is rendered
    // then: the near-miss section appears before the slice table and after the summary
    const markdown = renderObservabilityReport(input({ nearMiss: computeNearMiss([]) }));
    const summaryAt = markdown.indexOf('## Status summary');
    const nearMissAt = markdown.indexOf('## Near-misses');
    const slicesAt = markdown.indexOf('## Slices');
    expect(nearMissAt).toBeGreaterThan(summaryAt);
    expect(nearMissAt).toBeLessThan(slicesAt);
  });

  it('when a hotspot ranking is supplied, should place its section between slices and fanout', () => {
    // given: a report with an empty hotspot ranking
    // when: the report is rendered
    // then: the hotspot section renders its empty state before the fanout table
    const markdown = renderObservabilityReport(input({ hotspots: [] }));
    const slicesAt = markdown.indexOf('## Slices');
    const hotspotsAt = markdown.indexOf('## Hotspots');
    const fanoutAt = markdown.indexOf('## Fanout');
    expect(hotspotsAt).toBeGreaterThan(slicesAt);
    expect(hotspotsAt).toBeLessThan(fanoutAt);
    expect(markdown).toContain('_No hotspot recorded for this period._');
  });
});

describe('(a11y) reader-facing labels', () => {
  it('when the report renders the summary, should label the repair-cycle metric version', () => {
    // given: a report with a known repair-cycle metric version
    // when: the summary is rendered
    // then: the metric version appears beside the peak value
    const markdown = renderObservabilityReport(input());
    expect(markdown).toContain(
      `| repair-cycle peak (v${REPAIR_CYCLE_METRIC_VERSION} metric) | 0 |`
    );
  });
});
