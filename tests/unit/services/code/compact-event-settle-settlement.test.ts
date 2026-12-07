// tests/unit/services/code/compact-event-settle-settlement.test.ts
//
// Settlement semantics for the harness event: a completed compact is settled
// from the event rather than from a measurement. Split out of
// compact-event-settle.test.ts (5.0.8); every case is moved verbatim.
//
// Dimensions covered: behavior (settle / refuse), integration (the lifecycle
// store on disk). Omitted: render (the settle path renders nothing), a11y (no
// human-visible text in this path).

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { readCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import { settleOpenLifecycleRunOnCompactEvent } from '~/src/services/code/auto-compact-lifecycle';
import { cleanupProjects, makeProject, openRun } from './_compact-event-settle-helpers.js';

declareDimensions(
  'tests/unit/services/code/compact-event-settle-settlement.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the settle path has no rendered output' },
    { dim: 'a11y', reason: 'no human-visible text in this path' }
  ]
);

afterEach(cleanupProjects);

describe('settling on the harness event rather than on a measurement', () => {
  it('when the ruler measures nothing, should still settle and say so', () => {
    // given: an open run and a ruler that reports no ratio
    // when:  the settle runs off the event alone
    // then:  the run is closed, with no fabricated after-ratio
    //        This is the case the probe path CANNOT serve: `settleOpenLifecycleRun`
    //        returns null on a `conservative-fallback` source, so a machine whose
    //        probe never resolves leaves the run open forever even though the harness
    //        said the compaction completed.
    const root = makeProject();
    const sid = '2026-09-13-session-settle1';
    openRun(root, sid, 0.92);
    const settled = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: null
    });
    expect(settled).not.toBeNull();
    expect(settled?.triggerRatio).toBe(0.92);
    expect(settled?.afterRatio).toBeNull();
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') return;
    expect(read.record.stage).toBe('completed');
    expect(read.record.afterRatio).toBeUndefined();
    expect(read.record.runId).toBe('compact-test-run');
  });

  it('when the ruler measures a rise, should settle without recording it', () => {
    // given: an open run and a ruler reporting the PRE-compact value
    // when:  the event settles it
    // then:  the run is completed and the misleading number is not on it
    //        The stale-statusline case. The number is real and it is the wrong
    //        number; `afterRatio` means "after", and a value above the dispatch ratio
    //        is not after anything. Omitting it leaves the calibration pair to be
    //        filled by a later, honest reading — recording it would close the pair on
    //        a measurement that says the opposite of what happened.
    const root = makeProject();
    const sid = '2026-09-13-session-settle2';
    openRun(root, sid, 0.55);
    const settled = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.9
    });
    expect(settled?.afterRatio).toBeNull();
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (read.kind !== 'valid') throw new Error(`expected a valid record, got ${read.kind}`);
    expect(read.record.stage).toBe('completed');
    expect(read.record.afterRatio).toBeUndefined();
  });

  it('when the ruler measures a drop, should record it', () => {
    // given: an open run and a post-compact reading genuinely below it
    // when:  the event settles it
    // then:  the drop is recorded, which is what makes the row useful
    const root = makeProject();
    const sid = '2026-09-13-session-settle3';
    openRun(root, sid, 0.92);
    const settled = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.04
    });
    expect(settled?.afterRatio).toBe(0.04);
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (read.kind !== 'valid') throw new Error(`expected a valid record, got ${read.kind}`);
    expect(read.record.afterRatio).toBe(0.04);
  });

  it('when no run is open, should refuse — that is attribution, not evidence', () => {
    // given: a session directory with no lifecycle record
    // when:  the event arrives
    // then:  nothing settled and nothing was written
    //        The one rule the event path keeps. `PostCompact` fires for a session
    //        peaks-loop may never have dispatched for; there is no run to complete and
    //        no honest `beforeRatio` to write, so there is no row.
    const root = makeProject();
    const sid = '2026-09-13-session-settle4';
    mkdirSync(join(root, '.peaks', '_runtime', sid), { recursive: true });
    const settled = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.02
    });
    expect(settled).toBeNull();
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    expect(read.kind).toBe('missing');
  });

  it('when the run had already completed, should not settle it twice', () => {
    // given: a run settled once already
    // when:  the news arrives again — from the hook, then from a later probe
    // then:  the second arrival is a no-op
    //        The de-duplication that keeps the hook and the probe from writing two
    //        rows for one compaction. A terminal run is not readable as open, so the
    //        second arrival of the same news finds nothing to attribute.
    const root = makeProject();
    const sid = '2026-09-13-session-settle5';
    openRun(root, sid, 0.92);
    expect(
      settleOpenLifecycleRunOnCompactEvent({
        projectRoot: root,
        sessionId: sid,
        measuredRatio: 0.04
      })
    ).not.toBeNull();
    const second = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.03
    });
    expect(second).toBeNull();
  });
});
