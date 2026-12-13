/**
 * Judgment for the E2E check: a deterministic failure is an error finding; a
 * live or healed step is a warning and marks its suite supplemental. The two
 * scorecard dimensions are informational — the report status is the verdict.
 */

import { measurementFinding } from './quality-measurement-plain-language.js';
import type { ParsedE2eReport } from './quality-e2e-report.js';
import type { E2eSuiteMeasurement } from './quality-e2e-types.js';
import type { QualityFinding, ScoreDimension } from './quality-types.js';

const DETERMINISTIC_WEIGHT = 0.7;
const CLEAN_SUITE_WEIGHT = 0.3;

const FAILED_STATUSES = new Set(['failed', 'timed-out', 'interrupted', 'flaky']);

/** One error finding per selected result that did not pass deterministically. */
export function failureFindings(
  suite: E2eSuiteMeasurement,
  parsed: ParsedE2eReport
): QualityFinding[] {
  const failed = parsed.results.filter(
    (result) => result.selected && FAILED_STATUSES.has(result.status)
  );
  if (failed.length > 0) {
    return failed.map((result) =>
      measurementFinding({
        checkId: 'e2e',
        ruleId: 'QUALITY_E2E_DETERMINISTIC_FAILED',
        message: `${suite.name}: ${result.test} — ${result.status}`
      })
    );
  }
  if (parsed.summary.failed > 0) {
    return [
      measurementFinding({
        checkId: 'e2e',
        ruleId: 'QUALITY_E2E_DETERMINISTIC_FAILED',
        message: `${suite.name}: the run reported ${parsed.summary.failed} failing test(s) as ${parsed.runStatus}`
      })
    ];
  }
  return [];
}

/** The one-line warning a supplemental suite carries; never a pass on its own. */
export function supplementalWarning(suite: E2eSuiteMeasurement): string {
  const healed = suite.healedSteps.length;
  const what = healed > 0 ? `${healed} step(s) ran live or healed` : 'the suite ran in live mode';
  return `${suite.name}: ${what}; supplemental evidence only, never a clean deterministic pass`;
}

function deterministicScore(suites: readonly E2eSuiteMeasurement[]): number {
  const selected = suites.reduce((sum, suite) => sum + suite.selected, 0);
  if (selected === 0) return 0;
  const clean = suites.reduce((sum, suite) => sum + suite.deterministicPassed, 0);
  return Math.round((clean / selected) * 100);
}

function cleanSuiteScore(suites: readonly E2eSuiteMeasurement[]): number {
  if (suites.length === 0) return 0;
  const clean = suites.filter((suite) => !suite.supplemental).length;
  return Math.round((clean / suites.length) * 100);
}

export function dimensionsOf(suites: readonly E2eSuiteMeasurement[]): ScoreDimension[] {
  return [
    {
      dimension: 'deterministic_pass',
      score: deterministicScore(suites),
      weight: DETERMINISTIC_WEIGHT,
      evidence: `${suites.reduce((sum, suite) => sum + suite.deterministicPassed, 0)} clean pass(es) of ${suites.reduce((sum, suite) => sum + suite.selected, 0)} selected`
    },
    {
      dimension: 'clean_suites',
      score: cleanSuiteScore(suites),
      weight: CLEAN_SUITE_WEIGHT,
      evidence: `${suites.filter((suite) => !suite.supplemental).length} of ${suites.length} suite(s) fully deterministic`
    }
  ];
}

/** The weighted total the report renders; a supplemental result lowers it, never raises it. */
export function scorecardOf(dimensions: readonly ScoreDimension[]): {
  readonly total: number;
  readonly dimensions: readonly ScoreDimension[];
} {
  return {
    total: Math.round(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0)),
    dimensions
  };
}
