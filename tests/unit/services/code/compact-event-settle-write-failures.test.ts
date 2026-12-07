// tests/unit/services/code/compact-event-settle-write-failures.test.ts
//
// A lifecycle write that failed is not "nothing to settle": the deferred
// observation and the sibling-path alignment. Split out of
// compact-event-settle.test.ts (5.0.8); every case is moved verbatim.
//
// Dimensions covered: behavior (defer rather than assert), integration (a
// forced store refusal observed through the lifecycle store). Omitted: render
// (no rendered output), a11y (no human-visible text in this path).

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
import {
  computeWindowCalibration,
  summarizeCompactHistory
} from '~/src/services/compact-history/compact-history-service';
import {
  cleanupProjects,
  envAtRatio,
  makeProject,
  openRun,
  readHistory,
  ruler
} from './_compact-event-settle-helpers.js';

declareDimensions(
  'tests/unit/services/code/compact-event-settle-write-failures.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the settle path has no rendered output' },
    { dim: 'a11y', reason: 'no human-visible text in this path' }
  ]
);

afterEach(cleanupProjects);

describe('A — a lifecycle write that failed is not "nothing to settle"', () => {
  it('when the lifecycle record cannot be written, should report the failure rather than an empty session', () => {
    // given: an open run whose record cannot be rewritten
    // when:  the harness event arrives and the lifecycle write fails
    // then:  the run's own facts are still reported, because the run WAS there
    //        The defect this pins: `settleOpenLifecycleRunOnCompactEvent` returned the
    //        SAME `null` for "there is no open run" and for "the write threw", so the
    //        caller rendered the second case as "No compact run was open" — a
    //        falsehood, and the repo's own lint names the conflation at that line.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-a1';
    openRun(root, sid, 0.92);
    const outcome = settleOpenLifecycleRunOnCompactEvent({
      projectRoot: root,
      sessionId: sid,
      measuredRatio: 0.04,
      failLifecycleWrite: true
    });
    expect(outcome).not.toBeNull();
    expect(outcome?.runId).toBe('compact-test-run');
    expect(outcome?.triggerRatio).toBe(0.92);
    // ...and the failed write is reported as exactly that
    expect(outcome?.lifecycleWritten).toBe(false);
    // ...so the run is still open on disk, which is what the CLI now says
    const read = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (read.kind !== 'valid') throw new Error(`expected a valid record, got ${read.kind}`);
    expect(read.record.stage).toBe('compacting');
  });

  it('when the lifecycle record cannot be written, should DEFER the observation rather than assert it', () => {
    // given: an open run
    // when:  the lifecycle write fails
    // then:  both halves are reported, and neither is reported as the other
    //        REVERSED BY REPAIR R9, and the reversal is the point. Read alone, the
    //        harness's statement is evidence independent of the lifecycle write — which
    //        is why this row used to be appended anyway. Read against the sibling
    //        path, it is not: R6 made the probe caller defer its row on exactly this
    //        failure, and the row this path appended claimed `kind: 'observed'`,
    //        `ok: true` and `afterRatio` for a run the store still holds at
    //        `compacting` — a settled measurement the store never made, one row per
    //        arrival, and a SECOND row for the same compaction once the store
    //        recovered. `compact-event-settle.ts` and `auto-compact-orchestrator.ts`
    //        are two answers to one question and must not disagree.
    //        Nothing is lost by deferring: the run stays open, so the retry that does
    //        land settles it and owns the row, measuring the ratio at that moment.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-a2';
    openRun(root, sid, 0.92);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      failLifecycleWrite: true,
      measure: ruler({ ratio: 0.04, ide: 'claude-code', windowTokens: null, windowSource: null })
    });
    expect(result.settled).toBe(true);
    if (!result.settled) return;
    expect(result.lifecycleWritten).toBe(false);
    expect(result.historyWritten).toBe(false);
    // ...nothing asserting a settlement is on disk...
    expect(readHistory(root, sid)).toEqual([]);
    // ...the run is demonstrably still where it was...
    const still = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (still.kind !== 'valid') throw new Error(`expected a valid record, got ${still.kind}`);
    expect(still.record.stage).toBe('compacting');
    // ...and the retry, once the write lands, appends exactly one row — at the
    // ratio IT measured, which is the settlement the row is about
    const retry = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      measure: ruler({ ratio: 0.05, ide: 'claude-code', windowTokens: null, windowSource: null })
    });
    expect(retry.settled).toBe(true);
    if (!retry.settled) return;
    expect(retry.historyWritten).toBe(true);
    const rows = readHistory(root, sid);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pathway).toBe('post-compact-hook');
    expect(rows[0]?.trigger).toBe('auto');
    expect(rows[0]?.afterRatio).toBe(0.05);
  });
});

describe('C — the sibling settle path, aligned (repair R9)', () => {
  /** The measurement both tests below are taken at: the same drop, three times. */
  const drop: PostCompactMeasurement = {
    ratio: 0.04,
    ide: 'claude-code',
    windowTokens: null,
    windowSource: null
  };

  /**
   * Force the lifecycle write to fail, portably, and OBSERVE that it did.
   *
   * The forcing used to be `chmodSync(recordPath, 0o444)`, which was a property
   * of the OS that ran the test rather than of the fixture. `rename(2)` replaces
   * an existing target according to the CONTAINING DIRECTORY's write permission
   * and ignores the target's own mode, so on POSIX the rename SUCCEEDS, the
   * write is never forced to fail and the cases below read the success path —
   * green here three times, red on CI's ubuntu. Only Windows turns the
   * read-only attribute into a refusal (measured on Windows: `renameSync` onto a
   * `0o444` target throws EPERM).
   *
   * No file mode replaces it portably. `0o555` on the session directory blocks
   * the rename on POSIX but is a no-op on Windows, whose directory read-only
   * attribute does not gate creation (measured: `writeFileSync` into a `0o555`
   * directory succeeds). A directory in the record's place refuses the rename on
   * both platforms by syscall semantics, but it also makes the record UNREADABLE
   * (measured: `readFileSync` on a directory throws EISDIR) — and the settle
   * reads the open run BEFORE it writes, so `readOpenCompactLifecycle` would
   * collapse to `unresolvable`, return null, and the injection would destroy the
   * premise it exists to hold fixed.
   *
   * The portable mechanism is the seam the production code already carries for
   * this — the same `failLifecycleWrite` describe A uses. It is not OS-scoped by
   * construction. What it costs is the independence file modes had: a seam that
   * stops firing reads exactly like a passing guard. So the canary is NOT a
   * restatement of the flag it just passed — it reads the STORE, which a write
   * that landed would have advanced to `completed`.
   */
  function forceWriteRefusal(root: string, sid: string): void {
    const before = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    expect(before.kind).toBe('valid');
    if (before.kind !== 'valid') return;

    const canary = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      failLifecycleWrite: true,
      measure: ruler(drop)
    });
    expect(canary.settled).toBe(true);
    if (!canary.settled) return;
    expect(canary.lifecycleWritten).toBe(false);

    const after = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    expect(after.kind).toBe('valid');
    if (after.kind !== 'valid') return;
    expect(after.record.stage).toBe(before.record.stage);
    expect(after.record.stage).not.toBe('completed');
  }

  it('when the lifecycle record cannot be written, should append no row for a compaction the store never recorded', () => {
    // given: an open run whose record cannot be rewritten
    // when:  the injection is confirmed live — the write really does refuse
    // then:  every arrival reports the run still unsettled
    //        AC1 + AC2. The PROBE caller defers its `observed` row when the lifecycle
    //        write fails (repair R6, `auto-compact-orchestrator.ts`); this path did not,
    //        so ONE failure produced a row here and nothing there.
    //        THE FAILURE IS GENUINE, and the injection is proved to fire before either
    //        direction is believed. It is deliberately not a file mode any more: the
    //        objection a seam fixture once met here — that an injection which never
    //        fires reads exactly like a passing guard — is answered by
    //        `forceWriteRefusal` reading the refusal off the store, and the reason the
    //        seam is used now is that it is the only forcing here whose effect does not
    //        depend on which OS runs the test (see that helper). The seam is live on the
    //        path under test — `settleCompactFromHarnessEvent` →
    //        `settleOpenLifecycleRunOnCompactEvent` carries it, and a seam fixture on it
    //        goes RED against the defect with 3 rows, the reverse of repair R9 (that
    //        test is red pre-fix for the same reason, measured). It was inoperative on
    //        the SIBLING path only, whose pre-fix signature did not carry it: the flag
    //        was ignored and the record advanced to `completed` anyway, which is why
    //        R6's measurement of that path could not have expressed this defect.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r9a';
    openRun(root, sid, 0.92);

    forceWriteRefusal(root, sid);

    const results = [0, 1, 2].map(() =>
      settleCompactFromHarnessEvent({
        projectRoot: root,
        sessionId: sid,
        trigger: 'auto',
        failLifecycleWrite: true,
        measure: ruler(drop)
      })
    );

    for (const result of results) {
      expect(result.settled).toBe(true);
      if (!result.settled) continue;
      expect(result.lifecycleWritten).toBe(false);
      expect(result.historyWritten).toBe(false);
    }

    // ...and NOT ONE row was appended. PRE-FIX this was 3 rows, each carrying
    // `afterRatio: 0.04` — a settled measurement asserted for a run the store
    // still holds at `compacting`, one per arrival, bounded only by how often
    // the harness fires.
    expect(readHistory(root, sid)).toEqual([]);
    const still = readCompactLifecycle({
      projectRoot: root,
      sessionId: sid,
      nowMs: Date.now(),
      staleAfterMs: 60_000
    });
    if (still.kind !== 'valid') throw new Error(`expected a valid record, got ${still.kind}`);
    expect(still.record.stage).toBe('compacting');

    // and the control that falsifies "this path never appends anything": with
    // the write restored, the SAME event appends exactly one row
    const recovered = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      measure: ruler(drop)
    });
    expect(recovered.settled).toBe(true);
    if (!recovered.settled) return;
    expect(recovered.lifecycleWritten).toBe(true);
    expect(recovered.historyWritten).toBe(true);
    expect(readHistory(root, sid)).toHaveLength(1);
  });

  it('when the row is deferred, should leave the calibration pair open for the retry that lands it', async () => {
    // given: a real dispatch, so there is a pair to close
    // when:  the harness event arrives while the lifecycle record cannot be written
    // then:  the pair is OPEN — an unmeasured dispatch, not a measurement attached
    //        AC3, readers 1 and 2 of 3, measured rather than argued.
    //        The justification for deferring is that the row is DEFERRED, not lost: the
    //        pair `computeWindowCalibration` builds is still owed a measurement, and the
    //        retry — the settlement this row is about — pays it. That only holds if
    //        neither reader reads an ABSENT row as "a compact landed". It does not:
    //        `computeWindowCalibration` skips an `observed` row carrying no number and
    //        `summarizeCompactHistory` reports counts and the last row, never a
    //        conclusion. What would close a pair on nothing is a row that is there but
    //        describes a settlement the store never made — which is what was removed.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r9c';
    const dispatched = await runAutoCompact({
      projectRoot: root,
      sessionId: sid,
      env: envAtRatio(0.93)
    });
    expect(dispatched.code).toBe('AUTO_COMPACT_DISPATCHED');

    forceWriteRefusal(root, sid);
    const deferred = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      failLifecycleWrite: true,
      measure: ruler(drop)
    });
    expect(deferred.settled).toBe(true);
    if (!deferred.settled) return;
    expect(deferred.historyWritten).toBe(false);

    let calibration = computeWindowCalibration(readHistory(root, sid));
    expect(calibration.pairs).toHaveLength(1);
    expect(calibration.unmeasured).toBe(1);
    expect(calibration.pairs[0]?.observedRatio).toBeNull();
    expect(summarizeCompactHistory(readHistory(root, sid)).totalCompacts).toBe(1);

    // when: the retry lands — the same run, still open
    const retry = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'auto',
      measure: ruler(drop)
    });
    expect(retry.settled).toBe(true);
    if (!retry.settled) return;
    expect(retry.historyWritten).toBe(true);

    // then: exactly ONE observed row, and the pair closes on it
    calibration = computeWindowCalibration(readHistory(root, sid));
    expect(calibration.unmeasured).toBe(0);
    expect(calibration.pairs).toHaveLength(1);
    expect(calibration.pairs[0]?.observedRatio).toBe(0.04);
    expect(readHistory(root, sid).filter((e) => e.kind === 'observed')).toHaveLength(1);
  });

  it('when the lifecycle record cannot be written, should still report the harness trigger it was told', () => {
    // given: an open run whose record cannot be rewritten
    // when:  the injection is confirmed live — the write really does refuse
    // then:  the outcome is reported, the row is not written, and the two are
    //        separate fields rather than one collapsed value
    //        The deferred/deferred asymmetry, pinned: what the row loses is the
    //        SETTLEMENT claim, not the harness's own word. A caller told "unsettled"
    //        still learns which compaction this was.
    const root = makeProject();
    const sid = '2026-09-13-session-settle-r9b';
    openRun(root, sid, 0.92);
    forceWriteRefusal(root, sid);
    const result = settleCompactFromHarnessEvent({
      projectRoot: root,
      sessionId: sid,
      trigger: 'manual',
      failLifecycleWrite: true,
      measure: ruler(drop)
    });
    expect(result.settled).toBe(true);
    if (!result.settled) return;
    expect(result.trigger).toBe('manual');
    expect(result.runId).toBe('compact-test-run');
    expect(result.beforeRatio).toBe(0.92);
    expect(result.lifecycleWritten).toBe(false);
    expect(result.historyWritten).toBe(false);
    expect(readHistory(root, sid)).toEqual([]);
  });
});
