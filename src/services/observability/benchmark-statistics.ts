/**
 * `src/services/observability/benchmark-statistics.ts`
 *
 * Quantitative validation for the longitudinal benchmark: a Wilson 95% score
 * interval for each split's first-pass rate, an explicit unmeasured summary,
 * and a sample-adequacy verdict with named reasons. The module is pure and
 * derived at read time — it is never stored in the benchmark artifact or the
 * measurement record, so their content hashes and validators stay unchanged.
 */

import { round2 } from './benchmark-split.js';
import type { BenchmarkArtifact, BenchmarkMeasurement } from './benchmark-types.js';

/** z-value for a 95% two-sided normal interval. */
const Z_95 = 1.96;
const RATE_SCALE = 10000;
const SCORE_MAX = 10;
const WILSON_QUADRATIC_FACTOR = 4;
const EVALUATION_MIN_KEYS = 30;
const HOLDOUT_MIN_KEYS = 10;
const MAX_UNMEASURED_SHARE = 0.2;
const NO_REPLAY_LIMITATION =
  'no-replay: before and after are different time windows/key sets, not paired replay';

export type Wilson95Interval = {
  readonly lower: number;
  readonly upper: number;
};

export type BenchmarkStatisticsSplitInput = {
  readonly keysCount: number;
  readonly firstPass: number;
  readonly firstPassRate?: number;
  readonly score?: number;
};

export type BenchmarkStatisticsUnmeasured = {
  readonly keys: number;
  readonly events: number;
  readonly share: number;
};

/**
 * A measurement carries `counts`, an artifact carries `baseline.unmeasured`,
 * and a split pair may carry either; all three are accepted.
 */
export type BenchmarkStatisticsInput = {
  readonly evaluation: BenchmarkStatisticsSplitInput;
  readonly holdout: BenchmarkStatisticsSplitInput;
  readonly counts?: {
    readonly unmeasuredKeys: number;
    readonly unmeasuredEvents: number;
    readonly unmeasuredShare: number;
  };
  readonly baseline?: { readonly unmeasured: BenchmarkStatisticsUnmeasured };
};

export type BenchmarkSplitStatistics = {
  readonly keys: number;
  readonly score: number;
  readonly firstPassRate: number;
  readonly ci95: {
    readonly scoreLower: number;
    readonly scoreUpper: number;
    readonly rateLower: number;
    readonly rateUpper: number;
  };
};

export type BenchmarkSampleAdequacy = {
  readonly evaluationMinKeys: number;
  readonly holdoutMinKeys: number;
  readonly maxUnmeasuredShare: number;
  readonly adequate: boolean;
  readonly reasons: string[];
};

export type BenchmarkStatistics = {
  readonly evaluation: BenchmarkSplitStatistics;
  readonly holdout: BenchmarkSplitStatistics;
  readonly unmeasured: BenchmarkStatisticsUnmeasured;
  readonly sampleAdequacy: BenchmarkSampleAdequacy;
  readonly limitations: string[];
};

function round4(value: number): number {
  return Math.round(value * RATE_SCALE) / RATE_SCALE;
}

/** Wilson 95% score interval for a hit/total rate; an empty set spans [0, 1]. */
export function wilson95Interval(hits: number, total: number): Wilson95Interval {
  if (total <= 0) return { lower: 0, upper: 1 };
  const p = hits / total;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const spread = (p * (1 - p)) / total + z2 / (WILSON_QUADRATIC_FACTOR * total * total);
  const margin = (Z_95 * Math.sqrt(spread)) / denom;
  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin)
  };
}

function splitStatistics(input: BenchmarkStatisticsSplitInput): BenchmarkSplitStatistics {
  const keys = input.keysCount;
  const ratio = keys === 0 ? 0 : input.firstPass / keys;
  const interval = wilson95Interval(input.firstPass, keys);
  return {
    keys,
    score: input.score ?? round2(ratio * SCORE_MAX),
    firstPassRate: input.firstPassRate ?? round4(ratio),
    ci95: {
      scoreLower: round2(interval.lower * SCORE_MAX),
      scoreUpper: round2(interval.upper * SCORE_MAX),
      rateLower: round4(interval.lower),
      rateUpper: round4(interval.upper)
    }
  };
}

function unmeasuredOf(input: BenchmarkStatisticsInput): BenchmarkStatisticsUnmeasured {
  if (input.counts !== undefined) {
    return {
      keys: input.counts.unmeasuredKeys,
      events: input.counts.unmeasuredEvents,
      share: input.counts.unmeasuredShare
    };
  }
  if (input.baseline !== undefined) return { ...input.baseline.unmeasured };
  return { keys: 0, events: 0, share: 0 };
}

function adequacyReasons(args: {
  evaluationKeys: number;
  holdoutKeys: number;
  unmeasuredShare: number;
}): string[] {
  const reasons: string[] = [];
  if (args.evaluationKeys < EVALUATION_MIN_KEYS) {
    reasons.push(`evaluation keys ${String(args.evaluationKeys)} < ${String(EVALUATION_MIN_KEYS)}`);
  }
  if (args.holdoutKeys < HOLDOUT_MIN_KEYS) {
    reasons.push(`holdout keys ${String(args.holdoutKeys)} < ${String(HOLDOUT_MIN_KEYS)}`);
  }
  if (args.unmeasuredShare > MAX_UNMEASURED_SHARE) {
    reasons.push(
      `unmeasured share ${args.unmeasuredShare.toFixed(2)} > ${MAX_UNMEASURED_SHARE.toFixed(2)}`
    );
  }
  return reasons;
}

/** Derive the statistical evidence for a measurement, artifact or split pair. */
export function buildBenchmarkStatistics(
  input: Readonly<BenchmarkStatisticsInput> | BenchmarkMeasurement | BenchmarkArtifact
): BenchmarkStatistics {
  const evaluation = splitStatistics(input.evaluation);
  const holdout = splitStatistics(input.holdout);
  const unmeasured = unmeasuredOf(input);
  const reasons = adequacyReasons({
    evaluationKeys: evaluation.keys,
    holdoutKeys: holdout.keys,
    unmeasuredShare: unmeasured.share
  });
  return {
    evaluation,
    holdout,
    unmeasured,
    sampleAdequacy: {
      evaluationMinKeys: EVALUATION_MIN_KEYS,
      holdoutMinKeys: HOLDOUT_MIN_KEYS,
      maxUnmeasuredShare: MAX_UNMEASURED_SHARE,
      adequate: reasons.length === 0,
      reasons
    },
    limitations: [NO_REPLAY_LIMITATION]
  };
}
