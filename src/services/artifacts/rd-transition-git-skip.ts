/**
 * The named warning an RD transition carries when the project is not a git
 * work tree, and the `bypass` events that say no gate was evaluated.
 *
 * Split out of `rd-transition-gates.ts` (300-line cap): that file gains one
 * call and this module owns the record loop, so the skip cannot drift from the
 * warning text the artifact carries.
 */
import { liveGateIds, type RdGateRecorder } from './rd-gate-event.js';

/** Worded as a SKIP, not as a pass: no file was measured. */
export const NOT_A_GIT_REPOSITORY_WARNING = 'file-size scan skipped: not a git repository';

/** Record every gate live for this transition as a bypass and return the
 *  warning the artifact's transition note carries. */
export function skipGatesOutsideGitRepo(
  record: RdGateRecorder,
  phase: Parameters<typeof liveGateIds>[0],
  judged: boolean
): string {
  for (const gateId of liveGateIds(phase, judged)) {
    record(gateId, 'bypass', { reason: NOT_A_GIT_REPOSITORY_WARNING });
  }
  return NOT_A_GIT_REPOSITORY_WARNING;
}
