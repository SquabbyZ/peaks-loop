/**
 * Stats, verdict consistency and overall evaluation for P5 benchmark evidence.
 */
import {
  BENCHMARK_MIN_RUNS,
  BENCHMARK_NOISE_LIMIT,
  BENCHMARK_PERCENT,
  checkBenchmarkCommands,
  checkBenchmarkEnvironment,
  checkBenchmarkExports,
  checkBenchmarkHeader,
  checkBenchmarkOutliers,
  checkBenchmarkRuns,
  isBenchmarkFinite,
  isBenchmarkRecord,
  isBenchmarkText,
  type BenchmarkCheckOutcome,
  type BenchmarkRecord,
  type BenchmarkStats
} from './quality-benchmark-schema.js';

const STAT_FIELDS = ['mean', 'stddev', 'median', 'min', 'max'] as const;
const NOISE_DECIMALS = 4;

function checkStatsShape(
  value: BenchmarkRecord,
  label: string,
  minRuns: number,
  errors: string[]
): boolean {
  let complete = true;
  if (!Number.isInteger(value.runs) || (value.runs as number) < minRuns) {
    errors.push(`${label}.runs must be an integer >= ${minRuns}`);
    complete = false;
  }
  for (const field of STAT_FIELDS) {
    if (!isBenchmarkFinite(value[field])) {
      errors.push(`${label}.${field} must be a finite number`);
      complete = false;
    }
  }
  if (value.exitCode !== 0 || !Number.isInteger(value.exitCode)) {
    errors.push(`${label}.exitCode must be 0`);
    complete = false;
  }
  return complete;
}

function checkStatsBounds(value: BenchmarkRecord, label: string, errors: string[]): void {
  if ((value.mean as number) <= 0) errors.push(`${label}.mean must be > 0`);
  if ((value.stddev as number) < 0) errors.push(`${label}.stddev must be >= 0`);
  const median = value.median as number;
  if ((value.min as number) > median || median > (value.max as number)) {
    errors.push(`${label} must satisfy min <= median <= max`);
  }
}

function parseStats(
  variant: 'before' | 'after',
  value: unknown,
  minRuns: number,
  errors: string[]
): BenchmarkStats | null {
  if (!isBenchmarkRecord(value)) {
    errors.push(`${variant} must be an object`);
    return null;
  }
  if (!checkStatsShape(value, variant, minRuns, errors)) return null;
  checkStatsBounds(value, variant, errors);
  return {
    runs: value.runs as number,
    mean: value.mean as number,
    stddev: value.stddev as number,
    median: value.median as number,
    min: value.min as number,
    max: value.max as number,
    exitCode: value.exitCode as number
  };
}

function statsNoiseRatio(stats: BenchmarkStats): number {
  return stats.stddev / stats.mean;
}

function rangesOverlap(before: BenchmarkStats, after: BenchmarkStats): boolean {
  return before.min <= after.max && after.min <= before.max;
}

function checkDirection(
  verdict: string | null,
  before: BenchmarkStats,
  after: BenchmarkStats,
  errors: string[]
): void {
  if (verdict !== 'improvement' && verdict !== 'regression') return;
  const signOk = verdict === 'improvement' ? after.mean < before.mean : after.mean > before.mean;
  if (!signOk) errors.push(`${verdict} direction does not match the means`);
}

function checkDelta(input: {
  readonly verdict: string | null;
  readonly before: BenchmarkStats;
  readonly after: BenchmarkStats;
  readonly thresholdPct: number;
  readonly errors: string[];
}): void {
  const { verdict, before, after, thresholdPct, errors } = input;
  if (verdict !== 'improvement' && verdict !== 'regression') return;
  const deltaPct = ((after.mean - before.mean) / before.mean) * BENCHMARK_PERCENT;
  if (Math.abs(deltaPct) < thresholdPct) {
    errors.push(`${verdict} delta ${deltaPct.toFixed(2)}% is below thresholdPct ${thresholdPct}%`);
  }
}

function checkNoiseAndRange(input: {
  readonly verdict: string | null;
  readonly before: BenchmarkStats;
  readonly after: BenchmarkStats;
  readonly errors: string[];
}): void {
  const { verdict, before, after, errors } = input;
  if (verdict !== 'improvement' && verdict !== 'regression') return;
  const noisy =
    statsNoiseRatio(before) > BENCHMARK_NOISE_LIMIT ||
    statsNoiseRatio(after) > BENCHMARK_NOISE_LIMIT;
  if (noisy) errors.push('stddev/mean exceeds 5%; verdict must be inconclusive');
  if (rangesOverlap(before, after)) {
    errors.push('before/after ranges overlap; verdict must be inconclusive');
  }
}

function baseData(record: BenchmarkRecord, verdict: string | null): BenchmarkCheckOutcome['data'] {
  return {
    advisory: true,
    name: isBenchmarkText(record.name) ? record.name : null,
    verdict,
    thresholdPct: isBenchmarkFinite(record.thresholdPct) ? record.thresholdPct : null,
    relativeChangePct: null,
    noiseRatio: null,
    beforeRuns: null,
    afterRuns: null
  };
}

function notMeasuredOutcome(
  record: BenchmarkRecord,
  verdict: string | null,
  errors: string[],
  warnings: string[]
): BenchmarkCheckOutcome {
  if (!isBenchmarkText(record.notMeasuredReason)) {
    errors.push('not-measured verdict requires a non-empty notMeasuredReason');
  }
  warnings.push('verdict is not-measured; this evidence cannot support a performance claim');
  return { ok: errors.length === 0, errors, warnings, data: baseData(record, verdict) };
}

interface MeasuredOutcomeArgs {
  readonly record: BenchmarkRecord;
  readonly verdict: string | null;
  readonly runs: { warmup: number; count: number } | null;
  readonly errors: string[];
  readonly warnings: string[];
}

function applyVerdictChecks(
  args: MeasuredOutcomeArgs,
  before: BenchmarkStats,
  after: BenchmarkStats
): void {
  const { record, verdict, errors } = args;
  checkDirection(verdict, before, after, errors);
  if (isBenchmarkFinite(record.thresholdPct)) {
    checkDelta({ verdict, before, after, thresholdPct: record.thresholdPct, errors });
  }
  checkNoiseAndRange({ verdict, before, after, errors });
}

function measuredOutcome(args: MeasuredOutcomeArgs): BenchmarkCheckOutcome {
  const { record, verdict, runs, errors, warnings } = args;
  const before = parseStats('before', record.before, runs?.count ?? BENCHMARK_MIN_RUNS, errors);
  const after = parseStats('after', record.after, runs?.count ?? BENCHMARK_MIN_RUNS, errors);
  checkBenchmarkOutliers(record, errors);
  if (before === null || after === null) {
    return { ok: false, errors, warnings, data: baseData(record, verdict) };
  }
  applyVerdictChecks(args, before, after);
  const deltaPct = ((after.mean - before.mean) / before.mean) * BENCHMARK_PERCENT;
  const noise = Math.max(statsNoiseRatio(before), statsNoiseRatio(after));
  if (noise > BENCHMARK_NOISE_LIMIT)
    warnings.push('stddev/mean exceeds 5%; treat result as inconclusive');
  if (rangesOverlap(before, after)) warnings.push('before/after ranges overlap');
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    data: {
      ...baseData(record, verdict),
      relativeChangePct: Number(deltaPct.toFixed(2)),
      noiseRatio: Number(noise.toFixed(NOISE_DECIMALS)),
      beforeRuns: before.runs,
      afterRuns: after.runs
    }
  };
}

export function evaluateBenchmarkDocument(
  record: unknown,
  projectRoot: string
): BenchmarkCheckOutcome {
  if (!isBenchmarkRecord(record)) {
    return {
      ok: false,
      errors: ['benchmark evidence must be a JSON object'],
      warnings: [],
      data: {
        advisory: true,
        name: null,
        verdict: null,
        thresholdPct: null,
        relativeChangePct: null,
        noiseRatio: null,
        beforeRuns: null,
        afterRuns: null
      }
    };
  }
  const errors: string[] = [];
  const warnings: string[] = [];
  checkBenchmarkHeader(record, errors);
  checkBenchmarkEnvironment(record, errors);
  checkBenchmarkCommands(record, errors);
  checkBenchmarkExports(record, projectRoot, errors);
  const verdict = typeof record.verdict === 'string' ? record.verdict : null;
  if (verdict === 'not-measured') return notMeasuredOutcome(record, verdict, errors, warnings);
  const runs = checkBenchmarkRuns(record, errors);
  return measuredOutcome({ record, verdict, runs, errors, warnings });
}
