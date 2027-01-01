// src/services/code/auto-compact-lifecycle-settle.ts
//
// Settles an open compact run using a REAL post-compact measurement, and emits
// the one stage record for it. Split out of `auto-compact-lifecycle.ts` so that
// module stays under the raw-line cap; the measurement gates and the
// write-failure reporting are unchanged.
import {
  writeCompactLifecycle,
  type CompactLifecycleRecord,
  type CompactLifecycleStage
} from '../compact-statusline/compact-lifecycle-store.js';
import { readOpenCompactLifecycle } from './auto-compact-lifecycle-read.js';

/**
 * open compact run using a REAL measurement.
 *
 * This is the integration with the actual post-compact detection path.
 * The claude-code adapter's `postCompactDetectCommand` is
 * `peaks code auto-compact --json` — i.e. the next probe through this very
 * function. So when a probe finds a run still sitting at `compacting`
 * and MEASURES a ratio that has dropped below the auto-fire threshold,
 * that measurement is the proof the compact landed. Only then do we
 * emit `verifying` (we have a measurement in hand) followed by
 * `completed` (it confirms the drop), carrying the measured
 * `afterRatio`.
 *
 * We refuse to complete when:
 *   - the probe could not measure anything (`conservative-fallback`
 *     returns `ratio: 0`, which means "unknown", NOT "empty"). Writing
 *     `afterRatio: 0` there would publish a fabricated number;
 *   - the ratio is still at or above the auto-fire threshold — the
 *     compact has not landed, so the run stays open.
 *
 * Returns the settled record, or `null` when nothing settled. Slice
 * `afterRatio` to append the "observed compaction point" row that makes the
 * intent-vs-observed gap readable after a real session. The return value is
 * telemetry only — callers that ignore it are unaffected.
 *
 * `lifecycleWritten` (repair R6) makes the returned record honest about
 * whether the RUN actually moved. Before it, a failed write still returned
 * the full envelope, so a store that could not be written reported a settle
 * on every probe, forever: the run stayed `armed`, the next probe found it
 * open again, and each one added another "observed compaction point" row —
 * an unbounded append driven by a write that never happened. A failed write
 * is not an absent run (the facts are real and stay true, so the caller may
 * still record the measurement), but it is also not a settled one. This is
 * the same field `settleOpenLifecycleRunOnCompactEvent` carries, for the
 * same reason, so the two settle paths no longer disagree about what a write
 * failure means.
 */
export function settleOpenLifecycleRun(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly measuredRatio: number;
  readonly source: string;
  readonly autoFireThreshold: number;
  readonly onLifecycleStage?:
    ((stage: CompactLifecycleStage, record: CompactLifecycleRecord) => void) | undefined;
  /** Failure injection for the write below — the seam `CompactLifecyclePublisher` already takes. */
  readonly failLifecycleWrite?: boolean | undefined;
}): {
  readonly runId: string;
  readonly triggerRatio: number;
  readonly afterRatio: number;
  /** `false` when the `completed` write threw, so the run is STILL open. */
  readonly lifecycleWritten: boolean;
} | null {
  // A `conservative-fallback` probe means no signal was available at
  // all. Its `ratio: 0` is the absence of a measurement, so it can
  // never be evidence that the context shrank.
  if (input.source === 'conservative-fallback') return null;
  if (input.measuredRatio >= input.autoFireThreshold) return null;

  const openRead = readOpenCompactLifecycle({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId
  });
  // Both `none` and `unresolvable` mean "nothing to settle" HERE, and the
  // collapse is legitimate on this path rather than a fail-open: settling
  // ADMITS nothing. No record can exist under an id that names no session
  // directory, so there is nothing this probe could have been about.
  if (openRead.kind !== 'found') return null;
  const prior = openRead.record;
  // Only a run that was actually dispatched can be completed by a
  // post-compact measurement. Both `compacting` (the in-band trigger is
  // satisfied) and `armed` (a trigger was registered and could fire at
  // any time) qualify: the measured drop is proof that SOME compact
  // landed, and this is the only open run to attribute it to.
  if (prior.stage !== 'compacting' && prior.stage !== 'armed') return null;

  // `verifying` = we hold a measurement and are checking it.
  emitLifecycleStage(prior, input, 'verifying', false);
  // `completed` = the measurement confirms the drop; publish it. This write
  // is the one that closes the run, so it is the one that is reported.
  const lifecycleWritten = emitLifecycleStage(prior, input, 'completed', true);
  return {
    runId: prior.runId,
    triggerRatio: prior.triggerRatio,
    afterRatio: input.measuredRatio,
    lifecycleWritten
  };
}

/**
 * Publish one lifecycle stage for an open run (the `emit` closure of
 * `settleOpenLifecycleRun`, moved verbatim to a module-level function to
 * clear that function's `max-lines-per-function` arm; behavior unchanged).
 * Returns `false` when the store write failed, `true` when the record was
 * written (observer failures are not propagated — see the two catches).
 */
function emitLifecycleStage(
  prior: CompactLifecycleRecord,
  input: Parameters<typeof settleOpenLifecycleRun>[0],
  stage: 'verifying' | 'completed',
  withAfterRatio: boolean
): boolean {
  const record: CompactLifecycleRecord = {
    schemaVersion: 1,
    runId: prior.runId,
    stage,
    updatedAt: new Date().toISOString(),
    triggerRatio: prior.triggerRatio,
    redLine: prior.redLine,
    ...(withAfterRatio ? { afterRatio: input.measuredRatio } : {})
  };
  try {
    if (input.failLifecycleWrite) throw new Error('lifecycle store unavailable');
    writeCompactLifecycle({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      record
    });
  } catch {
    // Best-effort telemetry, as everywhere in this file — but the failure is
    // REPORTED to the caller as `lifecycleWritten: false` rather than folded
    // into a record that reads as settled.
    return false;
  }
  try {
    input.onLifecycleStage?.(stage, record);
  } catch (error: unknown) {
    void error; // Observer failures are not ours to propagate.
  }
  return true;
}
