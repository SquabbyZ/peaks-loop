/**
 * Rule-computed dimensions for the design-fidelity score.
 */

/* eslint-disable no-magic-numbers -- score weights are protocol constants */

import type { DesignRegion } from './quality-design-types.js';
import type { ScoreDimension } from './quality-types.js';

function budgetScore(value: number, budget: number): number {
  if (value <= budget) return 100;
  return Math.max(0, 100 - Math.ceil(((value - budget) / budget) * 100));
}

function hotspotCoverage(regions: readonly DesignRegion[], mismatchPct: number): number {
  if (mismatchPct === 0) return 100;
  const covered = regions.reduce((sum, region) => sum + region.share, 0);
  return Math.min(100, Math.round(covered));
}

export function dimensionsFor(
  mismatchPct: number,
  thresholdPct: number,
  regions: readonly DesignRegion[]
): ScoreDimension[] {
  return [
    {
      dimension: 'pixel_diff',
      score: budgetScore(mismatchPct, thresholdPct),
      weight: 0.5,
      evidence: `${mismatchPct}% mismatch against the ${thresholdPct}% threshold`
    },
    {
      dimension: 'hotspot_coverage',
      score: hotspotCoverage(regions, mismatchPct),
      weight: 0.2,
      evidence: `top regions cover ${hotspotCoverage(regions, mismatchPct)}% of the diff pixels`
    },
    {
      dimension: 'fidelity',
      score: Math.max(0, Math.min(100, Math.round(100 - mismatchPct))),
      weight: 0.3,
      evidence: `${mismatchPct}% of pixels differ`
    }
  ];
}
