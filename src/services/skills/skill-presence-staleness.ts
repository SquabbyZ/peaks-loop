/**
 * Staleness of the recorded presence relative to the outer session now driving
 * peaks.
 *
 * Stale reasons (in priority order):
 *
 *   - `'outer-session-mismatch'` — the presence was stamped by a different
 *     outer (Claude / harness) session than the one that is now driving peaks.
 *   - `'no-presence'` — there is no presence on disk; surfaced as `stale: true`
 *     so the ask path is uniform.
 *   - `null` — the presence exists AND its outer session id matches; not stale.
 *
 * Pure read-only: never deletes the presence file. Test seam: `--current-outer`
 * lets tests inject a deterministic current outer id without touching env vars.
 */

import { getBoundOuterSessionId, getCurrentOuterSessionId } from './skill-presence-session.js';
import type { SkillPresence } from './skill-presence-model.js';
import { readSkillPresenceFromLease } from './skill-presence-read.js';

export type StaleReason = 'outer-session-mismatch' | 'no-presence';

export type StalenessCheck = {
  stale: boolean;
  reason: StaleReason | null;
  /** What was on disk; null when no presence was found. */
  presence: SkillPresence | null;
  /** Current outer session id (env-driven). Undefined when no signal. */
  currentOuterSessionId: string | undefined;
  /** Outer session id recorded on the presence marker. Undefined when no signal. */
  recordedOuterSessionId: string | undefined;
};

export function checkStalePresence(opts?: {
  projectRootOverride?: string | undefined;
  /**
   * Override the *current* outer session id. Test seam only.
   *   - `undefined` (omitted): read from `PEAKS_OUTER_SESSION_ID` /
   *     `CLAUDE_CODE_SESSION_ID` env vars.
   *   - explicit `string`: use the value verbatim (empty string means
   *     "no signal", same as a missing env var).
   */
  currentOuter?: string | undefined;
}): StalenessCheck {
  const result = readSkillPresenceFromLease(opts?.projectRootOverride);
  // `opts?.currentOuter === undefined` is the omitted-key case. A falsy string
  // `''` is an explicit "no signal" (used by tests to simulate a CLI run with no
  // harness env vars). The env signal wins; the bound session's recorded
  // outer-session id is the fallback, so a presence written with an explicit
  // caller id (no harness env var) is still recognised as belonging to the
  // current session.
  const current =
    opts && 'currentOuter' in opts
      ? opts.currentOuter
      : (getCurrentOuterSessionId() ?? getBoundOuterSessionId(opts?.projectRootOverride));
  if (result === null) {
    return {
      stale: true,
      reason: 'no-presence',
      presence: null,
      currentOuterSessionId: current,
      recordedOuterSessionId: undefined
    };
  }
  const recorded = result.outerSessionId;
  // Suppress false-positives when NEITHER side recorded an outer session id
  // (legacy project, no harness signal). Two unknowns are not a swap — they are
  // "no signal available yet".
  const hasSignal =
    (recorded !== undefined && recorded.length > 0) ||
    (current !== undefined && current.length > 0);
  if (!hasSignal) {
    return {
      stale: false,
      reason: null,
      presence: result,
      currentOuterSessionId: current,
      recordedOuterSessionId: recorded
    };
  }
  if (recorded === current) {
    return {
      stale: false,
      reason: null,
      presence: result,
      currentOuterSessionId: current,
      recordedOuterSessionId: recorded
    };
  }
  return {
    stale: true,
    reason: 'outer-session-mismatch',
    presence: result,
    currentOuterSessionId: current,
    recordedOuterSessionId: recorded
  };
}
