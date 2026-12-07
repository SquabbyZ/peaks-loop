import type { MonotonicScoreRow } from './monotonic-guard-types.js';

/** Score normalisation — gateAction maps to a 0..1 score:
 *    pass  → 1.0
 *    warn  → 0.5
 *    block → 0.0
 *
 *  `degraded` (evaluator fell back to stub) collapses to the degraded score so
 *  the guard never regresses past the boundary value; downstream callers can
 *  surface `degraded` separately.
 */
const DEGRADED_SCORE = 0.25;
const PASS_SCORE = 1.0;
const WARN_SCORE = 0.5;
const BLOCK_SCORE = 0.0;

export function gateActionToScore(
  gateAction: 'pass' | 'warn' | 'block',
  degraded: boolean
): number {
  if (degraded) return DEGRADED_SCORE;
  if (gateAction === 'pass') return PASS_SCORE;
  if (gateAction === 'warn') return WARN_SCORE;
  return BLOCK_SCORE;
}

/** Convert an envelope-shaped verdict row to `MonotonicScoreRow`.
 *  Pure helper, exported for the CLI layer. */
export function toScoreRow(
  evaluator: string,
  gateAction: 'pass' | 'warn' | 'block',
  degraded: boolean,
  observedAtIso = new Date(0).toISOString()
): MonotonicScoreRow {
  return {
    evaluator,
    score: gateActionToScore(gateAction, degraded),
    gateAction,
    degraded,
    observedAt: observedAtIso
  };
}

/** Default threshold = 5% of [0,1] scale → 0.05. */
export const DEFAULT_MONOTONIC_THRESHOLD = 0.05;
