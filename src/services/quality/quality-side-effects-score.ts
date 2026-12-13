/**
 * Aggregation and scoring for the side-effect check. Any fail fails the check;
 * otherwise any not-run makes the whole check not-run. The scorecard is
 * informational — the report status is the verdict.
 */

import type {
  SideEffectProbeMeasurement,
  SideEffectProbeStatus
} from './quality-side-effects-types.js';
import type { ScoreDimension } from './quality-types.js';

const PASSED_WEIGHT = 0.6;
const MEASURED_WEIGHT = 0.4;
const PERCENT = 100;

/** Any fail fails the check; otherwise any not-run makes the whole check not-run. */
export function statusOf(probes: readonly SideEffectProbeMeasurement[]): SideEffectProbeStatus {
  if (probes.some((probe) => probe.status === 'fail')) return 'fail';
  if (probes.length === 0 || probes.some((probe) => probe.status === 'not-run')) return 'not-run';
  return 'pass';
}

function percentOf(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * PERCENT);
}

export function dimensionsOf(probes: readonly SideEffectProbeMeasurement[]): ScoreDimension[] {
  const passed = probes.filter((probe) => probe.status === 'pass').length;
  const measured = probes.filter((probe) => probe.status !== 'not-run').length;
  return [
    {
      dimension: 'probes_passed',
      score: percentOf(passed, probes.length),
      weight: PASSED_WEIGHT,
      evidence: `${passed} of ${probes.length} probe(s) matched their expectation`
    },
    {
      dimension: 'probes_measured',
      score: percentOf(measured, probes.length),
      weight: MEASURED_WEIGHT,
      evidence: `${measured} of ${probes.length} probe(s) could be measured`
    }
  ];
}

/** The weighted total; a not-run probe lowers it, never raises it. */
export function scorecardOf(dimensions: readonly ScoreDimension[]): {
  readonly total: number;
  readonly dimensions: readonly ScoreDimension[];
} {
  return {
    total: Math.round(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0)),
    dimensions
  };
}
