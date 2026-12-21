/**
 * Aggregation and scoring for the CLI quality check. Any failing case fails
 * the check; otherwise any not-run case makes the whole check not-run. The
 * scorecard is informational — the report status is the verdict.
 */

import type { CliCaseMeasurement, CliCaseStatus } from './quality-cli-types.js';
import type { ScoreDimension } from './quality-types.js';

// eslint-disable-next-line no-magic-numbers -- informational weighting only
const PASSED_WEIGHT = 0.6;
// eslint-disable-next-line no-magic-numbers -- informational weighting only
const MEASURED_WEIGHT = 0.4;
const PERCENT = 100;

/** Any fail fails the check; otherwise any not-run makes the whole check not-run. */
export function statusOf(cases: readonly CliCaseMeasurement[]): CliCaseStatus {
  if (cases.some((entry) => entry.status === 'fail')) return 'fail';
  if (cases.length === 0 || cases.some((entry) => entry.status === 'not-run')) return 'not-run';
  return 'pass';
}

function percentOf(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * PERCENT);
}

export function dimensionsOf(cases: readonly CliCaseMeasurement[]): ScoreDimension[] {
  const passed = cases.filter((entry) => entry.status === 'pass').length;
  const measured = cases.filter((entry) => entry.status !== 'not-run').length;
  return [
    {
      dimension: 'cases_passed',
      score: percentOf(passed, cases.length),
      weight: PASSED_WEIGHT,
      evidence: `${passed} of ${cases.length} CLI case(s) matched every expectation`
    },
    {
      dimension: 'cases_measured',
      score: percentOf(measured, cases.length),
      weight: MEASURED_WEIGHT,
      evidence: `${measured} of ${cases.length} CLI case(s) could be measured`
    }
  ];
}

/** The weighted total; a not-run case lowers it, never raises it. */
export function scorecardOf(dimensions: readonly ScoreDimension[]): {
  readonly total: number;
  readonly dimensions: readonly ScoreDimension[];
} {
  return {
    total: Math.round(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0)),
    dimensions
  };
}
