// tests/unit/services/code/compact-event-settle-calibration.test.ts
//
// The calibration pair a harness-settled compaction still closes, and the
// observed row the hook appends. Split out of compact-event-settle.test.ts
// (5.0.8); every case is moved verbatim.
//
// Dimensions covered: behavior (settle -> observed row -> pair), integration
// (compact-history.jsonl and the lifecycle store on disk). Omitted: render (no
// rendered output), a11y (no human-visible text in this path).

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  fillEventSettledMeasurement,
  settleOpenLifecycleRunOnCompactEvent
} from '~/src/services/code/auto-compact-lifecycle';
import { runAutoCompact } from '~/src/services/code/auto-compact-orchestrator';
import {
  settleCompactFromHarnessEvent,
  type PostCompactMeasurement
} from '~/src/services/code/compact-event-settle';
import { readCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import { computeWindowCalibration } from '~/src/services/compact-history/compact-history-service';
import {
  cleanupProjects,
  envAtRatio,
  makeProject,
  openRun,
  readHistory,
  ruler
} from './_compact-event-settle-helpers.js';

declareDimensions(
  'tests/unit/services/code/compact-event-settle-calibration.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the settle path has no rendered output' },
    { dim: 'a11y', reason: 'no human-visible text in this path' }
  ]
);

afterEach(cleanupProjects);

describe('R1 — a harness-settled compaction still closes its calibration pair', () => {
  it('when the event settles on a stale reading, should let the next probe fill the pair', async () => {
    // given: a dispatch at 0.93, which opens a run and writes the dispatch row
    // when:  the event settles it on the still-stale pre-compact reading
    // then:  it settles, and drops the number rather than laundering it
    //        The QA measurement this repair exists for, reproduced end to end: a REAL
    //        dispatch through the orchestrator, the harness event firing while the
    //        ruler still holds the PRE-compact value (the reading the event path
    //        deliberately drops), then a REAL probe holding the honest number.
    //        Before the repair the probe appended nothing — it found no OPEN run — and
    //        `computeWindowCalibration` skips an `observed` row with no number, so the
    //        pair stayed unmeasured forever. `rowsAfterProbe === rowsAfterEvent` was
    //        the exact symptom.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r1';
    const dispatched = await runAutoCompact({
      projectRoot: root,
      sessionId: sid,
      env: envAtRatio(0.93)
    });
    expect(dispatched.code).toBe('AUTO_COMPACT_DISPATCHED');
    const event = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      measure: ruler({
        ratio: 0.93,
        ide: 'claude-code',
        windowTokens: 200_000,
        windowSource: 'qa-ruler'
      })
    });
    expect(event.settled).toBe(true);
    if (!event.settled) return;
    expect(event.afterRatio).toBeNull();
    // when: the honest post-compact number reaches a later real probe
    const probe = await runAutoCompact({
      projectRoot: root,
      sessionId: sid,
      env: envAtRatio(0.04)
    });
    expect(probe.code).toBe('AUTO_COMPACT_SKIP');
    // then: the pair closes — one pair, measured, reading the honest number
    const calibration = computeWindowCalibration(readHistory(root, sid));
    expect(calibration.pairs).toHaveLength(1);
    expect(calibration.pairs[0]?.measured).toBe(true);
    expect(calibration.pairs[0]?.observedRatio).toBe(0.04);
    expect(calibration.unmeasured).toBe(0);
  });

  it('when a later probe measures a drop, should fill once and only once', () => {
    // given: a run the event closed with no honest number
    // when:  two successive probes each measure a genuine drop
    // then:  the first fills, the second is silent — one compaction, one number
    //        The lifecycle record IS the idempotence token: the fill writes the number
    //        onto it, so every later probe finds it present and stays silent. Without
    //        that, a context that stays low would append a row per probe.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r2';
    openRun(root, sid, 0.92);
    expect(
      settleOpenLifecycleRunOnCompactEvent({
        projectRoot: root,
        sessionId: sid,
        measuredRatio: null
      })
    ).not.toBeNull();
    const first = fillEventSettledMeasurement({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.04,
      source: 'statusline'
    });
    const second = fillEventSettledMeasurement({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.03,
      source: 'statusline'
    });
    expect(first?.afterRatio).toBe(0.04);
    expect(second).toBeNull();
  });

  it('when the late reading is not a drop, should refuse to fill', () => {
    // given: a run the event closed with no honest number
    // when:  a later probe offers a ratio at or above the dispatch ratio
    // then:  nothing is recorded, and the record still claims no after-ratio
    //        `afterRatio` means "below the ratio this run was dispatched at" — the rule
    //        the event path already enforces. A later number that is NOT below it would
    //        push a non-drop through the one path that can still write a `completed`
    //        record. The run here is dispatched at 0.60, under the auto-fire threshold,
    //        which is exactly where the probe path's own threshold gate would not help.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r3';
    openRun(root, sid, 0.6);
    expect(
      settleOpenLifecycleRunOnCompactEvent({
        projectRoot: root,
        sessionId: sid,
        measuredRatio: null
      })
    ).not.toBeNull();
    const filled = fillEventSettledMeasurement({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.7,
      source: 'statusline'
    });
    expect(filled).toBeNull();
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (read.kind !== 'valid') throw new Error(`expected a valid record, got ${read.kind}`);
    expect(read.record.afterRatio).toBeUndefined();
  });
});

describe('the observed row the hook appends', () => {
  it('when the harness reports a trigger, should persist it on the row', () => {
    // given: an open run
    // when:  the event settles it
    // then:  the settlement is reported
    const root = makeProject();
    const sid = '2026-09-13-session-settle6';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'manual',
      measure: ruler({
        ratio: 0.04,
        ide: 'claude-code',
        windowTokens: 123_456,
        windowSource: 'harness-env'
      })
    });
    expect(result.settled).toBe(true);
    if (!result.settled) return;
    expect(result.afterRatio).toBe(0.04);
    // ...and the row carries the harness's own word, on a pathway that
    //    identifies it as a NOTIFICATION rather than an inference
    const rows = readHistory(root, sid);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.kind).toBe('observed');
    expect(row.trigger).toBe('manual');
    expect(row.pathway).toBe('post-compact-hook');
    expect(row.beforeRatio).toBe(0.92);
    expect(row.afterRatio).toBe(0.04);
    expect(row.windowTokens).toBe(123_456);
    expect(row.windowSource).toBe('harness-env');
    expect(row.ok).toBe(true);
    expect(row.target).toBe('main');
  });

  it('when the harness reports a different trigger, should persist a different row', () => {
    // given: two identical projects, each with an open run
    // when:  the harness reports `auto` on one and `manual` on the other
    // then:  the two persisted rows differ in exactly that field
    //        AC2 stated as an inequality, which is the form that catches a hardcoded
    //        literal: two runs, two triggers, two rows that differ in that field.
    const root = makeProject();
    const sidA = '2026-09-13-session-settle7';
    const sidB = '2026-09-13-session-settle8';
    const measurement: PostCompactMeasurement = {
      ratio: 0.04,
      ide: 'claude-code',
      windowTokens: null,
      windowSource: null
    };
    openRun(root, sidA, 0.92);
    openRun(root, sidB, 0.92);
    settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sidA,
      trigger: 'auto',
      measure: ruler(measurement)
    });
    settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sidB,
      trigger: 'manual',
      measure: ruler(measurement)
    });
    expect(readHistory(root, sidA)[0]?.trigger).toBe('auto');
    expect(readHistory(root, sidB)[0]?.trigger).toBe('manual');
    expect(readHistory(root, sidA)[0]?.trigger).not.toBe(readHistory(root, sidB)[0]?.trigger);
  });

  it('when the harness reports nothing, should omit the field instead of defaulting it', () => {
    // given: an open run
    // when:  the payload carried no trigger at all
    // then:  the row exists and does NOT claim a cause
    const root = makeProject();
    const sid = '2026-09-13-session-settle9';
    openRun(root, sid, 0.92);
    settleCompactFromHarnessEvent({ projectRoot: root, sessionId: sid, measure: ruler(null) });
    const row = readHistory(root, sid)[0]!;
    expect(row.kind).toBe('observed');
    expect(row.trigger).toBeUndefined();
    expect('trigger' in row).toBe(false);
    // ...and with no honest measurement there is no after-ratio either
    expect('afterRatio' in row).toBe(false);
    expect('windowTokens' in row).toBe(false);
  });

  it('when there is no run to settle, should append nothing', () => {
    // given: a session directory with no lifecycle record
    // when:  the event arrives
    // then:  no settlement, and no row that would need a fabricated before-ratio
    const root = makeProject();
    const sid = '2026-09-13-session-settle10';
    mkdirSync(join(root, '.peaks', '_runtime', sid), { recursive: true });
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto'
    });
    expect(result.settled).toBe(false);
    expect(readHistory(root, sid)).toEqual([]);
  });

  it('when the ruler throws, should still settle on the event', () => {
    // given: an open run and a ruler that throws
    // when:  the event arrives
    // then:  the run is settled, the row is written, the trigger is kept
    //        The hook runs on the harness's compaction path: a ruler that broke is a
    //        telemetry problem, and refusing the harness's statement because of it
    //        would resurrect exactly the inference this slice deletes.
    const root = makeProject();
    const sid = '2026-09-13-session-settle11';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      measure: () => {
        throw new Error('statusline unavailable');
      }
    });
    expect(result.settled).toBe(true);
    const row = readHistory(root, sid)[0]!;
    expect(row.trigger).toBe('auto');
    expect('afterRatio' in row).toBe(false);
  });
});
