// tests/unit/services/code/compact-event-settle-ruler.test.ts
//
// The production ruler's "unknown" versus "zero", and the one probe that cannot
// close the calibration pair. Split out of compact-event-settle.test.ts
// (5.0.8); every case is moved verbatim.
//
// Dimensions covered: behavior (a measurement that is honest), integration
// (the real ruler and a real dispatch on disk). Omitted: render (no rendered
// output), a11y (no human-visible text in this path).

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runAutoCompact } from '~/src/services/code/auto-compact-orchestrator';
import {
  measurePostCompact,
  settleCompactFromHarnessEvent
} from '~/src/services/code/compact-event-settle';
import { readCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import { computeWindowCalibration } from '~/src/services/compact-history/compact-history-service';
import {
  cleanupProjects,
  envAtRatio,
  makeProject,
  readHistory,
  ruler
} from './_compact-event-settle-helpers.js';

declareDimensions(
  'tests/unit/services/code/compact-event-settle-ruler.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the settle path has no rendered output' },
    { dim: 'a11y', reason: 'no human-visible text in this path' }
  ]
);

afterEach(cleanupProjects);

describe('the production ruler distinguishes "unknown" from "zero"', () => {
  it('when nothing is readable, should report null rather than a fabricated ratio', () => {
    // given: a project with no transcript, no statusline state and no bound
    //        outer session — the machine the suite actually runs on
    // when:  the real probe is asked
    // then:  no ratio is claimed — but an adapter is, because which adapter
    //        could not measure is itself diagnostic
    const root = makeProject();
    const measurement = measurePostCompact({
      projectRoot: root,
      sessionId: '2026-09-13-session-settle12',
      env: {}
    });
    expect(measurement.ratio).toBeNull();
    expect(typeof measurement.ide).toBe('string');
    expect(measurement.ratio).not.toBe(0);
  });
});

describe('D — the one probe that cannot close the pair (the R1 doc block, measured)', () => {
  it('when the next probe commits to compacting, should leave the pair unmeasured', async () => {
    // given: a dispatch whose event-settled record is still owed a number
    // when:  the next probe crosses the threshold and dispatches again
    // then:  the record the pair was owed is overwritten, not deferred
    //        R1's repair closes the pair on the next BELOW-THRESHOLD probe, and the
    //        doc block used to claim every probe reaches it. This pins the exception
    //        rather than the claim: a probe that commits to compacting never reaches
    //        `fillEventSettledMeasurement` (`auto-compact-orchestrator.ts:567` guards
    //        it), and it does not defer the measurement — `advance('queued')` writes a
    //        fresh run to the one-record-per-session store, so the record the pair was
    //        owed is gone for good.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-d1';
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
    const owed = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (owed.kind !== 'valid') throw new Error(`expected a valid record, got ${owed.kind}`);
    expect(owed.record.stage).toBe('completed');
    expect(owed.record.afterRatio).toBeUndefined();
    const recommitted = await runAutoCompact({
      projectRoot: root,
      sessionId: sid,
      env: envAtRatio(0.93)
    });
    expect(recommitted.code).toBe('AUTO_COMPACT_DISPATCHED');
    const after = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (after.kind !== 'valid') throw new Error(`expected a valid record, got ${after.kind}`);
    expect(after.record.runId).not.toBe(owed.record.runId);
    expect(after.record.afterRatio).toBeUndefined();
    // ...so the first dispatch's pair stays unmeasured, which is where the loss
    //    is visible to a reader of `peaks compact history`
    const calibration = computeWindowCalibration(readHistory(root, sid));
    expect(calibration.pairs[0]?.measured).toBe(false);
    expect(calibration.pairs[0]?.observedRatio).toBeNull();
  });
});
