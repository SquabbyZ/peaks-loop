/**
 * `src/services/observability/benchmark-split.ts`
 *
 * Turns the ordered measured key set into the evaluation/holdout split and the
 * scores the ratchet consumes. The split is by time: the first 80% of the
 * ordered keys are evaluation, the last 20% are holdout. `score` is the
 * first-pass rate over the evaluation split on the 0..10 scale, rounded to two
 * decimals; `firstPassRate` keeps the four-decimal convention the first-pass
 * projection uses.
 */

import { BENCHMARK_SPEC, type BenchmarkSpec } from './benchmark-spec.js';
import { compareCodeUnits } from './first-pass-events.js';
import type { BenchmarkKey, BenchmarkRoleRow, BenchmarkSplit } from './benchmark-types.js';

const RATE_SCALE = 10000;
const SCORE_SCALE = 10;
const SCORE_SCALE_PRECISION = 100;

function round4(value: number): number {
  return Math.round(value * RATE_SCALE) / RATE_SCALE;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Summarize one key set. The input order is preserved in `keys`. */
function summarizeKeys(keys: readonly BenchmarkKey[]): BenchmarkSplit {
  let firstPass = 0;
  for (const key of keys) {
    if (key.firstPass) firstPass += 1;
  }
  const keysCount = keys.length;
  const ratio = keysCount === 0 ? 0 : firstPass / keysCount;
  return {
    keys: [...keys],
    keysCount,
    firstPass,
    blocked: keysCount - firstPass,
    firstPassRate: round4(ratio),
    score: Math.round(ratio * SCORE_SCALE * SCORE_SCALE_PRECISION) / SCORE_SCALE_PRECISION
  };
}

/**
 * Split an ordered key set into its evaluation and holdout halves. The caller
 * supplies keys already ordered by first measurable instant; the returned
 * sets are disjoint and together hold every input key.
 */
export function splitKeysByTime(
  keys: readonly BenchmarkKey[],
  spec: BenchmarkSpec = BENCHMARK_SPEC
): { evaluation: BenchmarkSplit; holdout: BenchmarkSplit } {
  const holdoutCount = Math.floor(keys.length * spec.holdoutShare);
  const evaluationCount = keys.length - holdoutCount;
  return {
    evaluation: summarizeKeys(keys.slice(0, evaluationCount)),
    holdout: summarizeKeys(keys.slice(evaluationCount))
  };
}

/** Per-role rates over one key set, ordered like the first-pass role rows. */
export function roleRowsOf(keys: readonly BenchmarkKey[]): BenchmarkRoleRow[] {
  const rows = new Map<string, { keys: number; firstPass: number }>();
  for (const key of keys) {
    const row = rows.get(key.role) ?? { keys: 0, firstPass: 0 };
    row.keys += 1;
    if (key.firstPass) row.firstPass += 1;
    rows.set(key.role, row);
  }
  return [...rows.entries()]
    .map(([role, row]) => ({
      role,
      keys: row.keys,
      firstPass: row.firstPass,
      blocked: row.keys - row.firstPass,
      firstPassRate: round4(row.keys === 0 ? 0 : row.firstPass / row.keys)
    }))
    .sort((a, b) => b.keys - a.keys || compareCodeUnits(a.role, b.role));
}
