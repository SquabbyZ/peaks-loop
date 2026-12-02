/**
 * `src/services/observability/benchmark-spec.ts`
 *
 * The versioned sampling and holdout rules the longitudinal benchmark carries
 * verbatim in every artifact. A benchmark freezes these rules beside its
 * measured baseline, so a reader can tell which split and holdout thresholds
 * produced a score.
 */

import type { FirstPassSpec } from './first-pass-spec.js';

export const BENCHMARK_SCHEMA_VERSION = 1 as const;

/** The one sampling rule a benchmark may freeze. */
export const BENCHMARK_SAMPLING_RULE = 'slice-transition-first-measurable-80-20' as const;

/** The deterministic order of the frozen key set. */
export const BENCHMARK_KEY_ORDER = 'firstMeasuredAt-ascending-input-order' as const;

const BENCHMARK_ID_MAX = 128;
const BENCHMARK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type BenchmarkSpec = {
  /** Increments when a rule or threshold below changes meaning. */
  readonly specVersion: number;
  readonly evaluationShare: number;
  readonly holdoutShare: number;
  /** Below this many holdout keys the guard is advisory, never a pass. */
  readonly holdoutMinKeys: number;
  /** Percentage points the holdout may drop before the ratchet forces revert. */
  readonly holdoutMaxDropPp: number;
};

export const BENCHMARK_SPEC: BenchmarkSpec = {
  specVersion: 1,
  evaluationShare: 0.8,
  holdoutShare: 0.2,
  holdoutMinKeys: 10,
  holdoutMaxDropPp: 5
};

/** A benchmark id becomes a filename, so it must be one safe path segment. */
export function isSafeBenchmarkId(id: string): boolean {
  return id.length > 0 && id.length <= BENCHMARK_ID_MAX && BENCHMARK_ID_PATTERN.test(id);
}

/**
 * Why a window cannot carry a usable benchmark, or null when it can. The
 * thresholds are the first-pass spec's own, applied to the check-bearing
 * population: move-only keys are not part of the prerequisite metric and the
 * caller excludes them from both the numerator and the denominator.
 */
export function insufficientDataReason(args: {
  measuredKeys: number;
  unmeasuredKeys: number;
  spec: FirstPassSpec;
}): string | null {
  const total = args.measuredKeys + args.unmeasuredKeys;
  const share = total === 0 ? 0 : args.unmeasuredKeys / total;
  if (args.measuredKeys < args.spec.measuredMinKeys) {
    return `measured keys ${String(args.measuredKeys)} < ${String(args.spec.measuredMinKeys)}`;
  }
  if (share > args.spec.unmeasuredMaxShare) {
    return `unmeasured key share ${share.toFixed(2)} > ${args.spec.unmeasuredMaxShare.toFixed(2)}`;
  }
  return null;
}
