import type {
  CheckMonotonicOptions,
  MonotonicCycle,
  MonotonicRegression,
  MonotonicReport,
  MonotonicScoreRow
} from './monotonic-guard-types.js';
import { DEFAULT_MONOTONIC_THRESHOLD } from './monotonic-guard-score.js';

/** Strict-greater-than with a small epsilon to absorb FP rounding. */
const DELTA_EPSILON = 1e-9;
/** Decimal places used to report a regression delta. */
const REGRESSION_PRECISION = 4;
/** Scale that turns the reported precision into an integer round. */
const REGRESSION_ROUND_FACTOR = 10000;

function round4(n: number): number {
  return Math.round(n * REGRESSION_ROUND_FACTOR) / REGRESSION_ROUND_FACTOR;
}

/** Compare the two cycles and collect the regressions past `threshold`. */
function findRegressions(
  previous: MonotonicCycle,
  current: MonotonicCycle,
  threshold: number
): { regressions: MonotonicRegression[]; comparable: number } {
  const prevMap = new Map<string, MonotonicScoreRow>();
  for (const row of previous.scores) prevMap.set(row.evaluator, row);

  const regressions: MonotonicRegression[] = [];
  let comparable = 0;
  for (const cur of current.scores) {
    const prev = prevMap.get(cur.evaluator);
    if (prev === undefined) continue;
    comparable++;
    const delta = prev.score - cur.score;
    if (delta > threshold + DELTA_EPSILON) {
      regressions.push({
        evaluator: cur.evaluator,
        previousScore: prev.score,
        currentScore: cur.score,
        delta: round4(delta)
      });
    }
  }

  regressions.sort((a, b) => b.delta - a.delta);
  return { regressions, comparable };
}

/** The human-readable "evaluator before→after (Δ=…)" list for a violation. */
function summarizeRegressions(regressions: readonly MonotonicRegression[]): string {
  return regressions
    .map(
      (r) =>
        `${r.evaluator} ${r.previousScore.toFixed(REGRESSION_PRECISION)}→${r.currentScore.toFixed(REGRESSION_PRECISION)} (Δ=${r.delta.toFixed(REGRESSION_PRECISION)})`
    )
    .join(', ');
}

interface ReportFields {
  status: MonotonicReport['status'];
  ok: boolean;
  reason: string;
  threshold: number;
  previousCycle: number | null;
  currentCycle: number;
  regressions: MonotonicRegression[];
  monotonicityViolation: boolean;
  code: MonotonicReport['code'];
}

/** Assemble a `MonotonicReport` from its fields. */
function makeReport(input: ReportFields): MonotonicReport {
  return {
    status: input.status,
    ok: input.ok,
    reason: input.reason,
    threshold: input.threshold,
    previousCycle: input.previousCycle,
    currentCycle: input.currentCycle,
    regressions: input.regressions,
    monotonicityViolation: input.monotonicityViolation,
    code: input.code
  };
}

function skipNoPrevious(threshold: number, current: MonotonicCycle): MonotonicReport {
  return makeReport({
    status: 'skip',
    ok: true,
    reason:
      'no previous cycle recorded — monotonicity check is a no-op (first run is allowed to start anywhere)',
    threshold,
    previousCycle: null,
    currentCycle: current.cycle,
    regressions: [],
    monotonicityViolation: false,
    code: 'MONOTONIC_NO_PREVIOUS'
  });
}

function skipIncomparable(
  threshold: number,
  previous: MonotonicCycle,
  current: MonotonicCycle
): MonotonicReport {
  return makeReport({
    status: 'skip',
    ok: true,
    reason: 'no evaluator appears in both the previous and current cycle — nothing to compare',
    threshold,
    previousCycle: previous.cycle,
    currentCycle: current.cycle,
    regressions: [],
    monotonicityViolation: false,
    code: 'MONOTONIC_INCOMPARABLE_EVALUATORS'
  });
}

interface BlockInput {
  threshold: number;
  previous: MonotonicCycle;
  current: MonotonicCycle;
  regressions: MonotonicRegression[];
  at: string;
}

function blockRegressions(input: BlockInput): MonotonicReport {
  return makeReport({
    status: 'block',
    ok: false,
    reason: `MONOTONICITY_VIOLATION: ${input.regressions.length} evaluator(s) regressed beyond threshold ${input.threshold} (at ${input.at}): ${summarizeRegressions(input.regressions)}`,
    threshold: input.threshold,
    previousCycle: input.previous.cycle,
    currentCycle: input.current.cycle,
    regressions: input.regressions,
    monotonicityViolation: true,
    code: 'MONOTONIC_VIOLATION'
  });
}

function passSummary(
  threshold: number,
  previous: MonotonicCycle,
  current: MonotonicCycle,
  comparable: number
): MonotonicReport {
  return makeReport({
    status: 'pass',
    ok: true,
    reason: `all ${comparable} evaluators held or improved (threshold ${threshold})`,
    threshold,
    previousCycle: previous.cycle,
    currentCycle: current.cycle,
    regressions: [],
    monotonicityViolation: false,
    code: 'MONOTONIC_OK'
  });
}

/** Compare `previous` against `current` and report monotonicity. */
export function checkMonotonicImprovement(
  previous: MonotonicCycle | null,
  current: MonotonicCycle,
  options: CheckMonotonicOptions = {}
): MonotonicReport {
  const threshold = options.threshold ?? DEFAULT_MONOTONIC_THRESHOLD;
  const at = options.nowIso ?? new Date().toISOString();

  if (previous === null) return skipNoPrevious(threshold, current);

  const { regressions, comparable } = findRegressions(previous, current, threshold);

  if (comparable === 0) return skipIncomparable(threshold, previous, current);

  if (regressions.length > 0) {
    return blockRegressions({ threshold, previous, current, regressions, at });
  }

  return passSummary(threshold, previous, current, comparable);
}
