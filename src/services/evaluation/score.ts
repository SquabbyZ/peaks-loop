/**
 * The deterministic scoring half of an evaluation: the weighted total, the 90
 * verdict and the prioritized gaps. It reads only the parsed review, so the same
 * review always produces the same score.
 */
import {
  MAX_SCORE,
  NINETY_MIN_DIMENSION,
  NINETY_TOTAL,
  TOP_FINDINGS,
  type EvaluationReview
} from './review-schema.js';
import { presetDimensions, type EvaluationPresetId } from './presets.js';

export type EvaluationTopFinding = {
  dimension: string;
  weight: number;
  score: number;
  gap: number;
  evidence: string;
  finding: string;
};

export type EvaluationScore = {
  preset: EvaluationPresetId;
  dimensions: Record<string, number>;
  weights: Record<string, number>;
  total: number;
  ninety: boolean;
  topFindings: EvaluationTopFinding[];
};

function weightsOf(preset: EvaluationPresetId): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const spec of presetDimensions(preset)) {
    weights[spec.id] = spec.weight;
  }
  return weights;
}

function dimensionsOf(review: EvaluationReview): Record<string, number> {
  const dimensions: Record<string, number> = {};
  for (const dimension of review.dimensions) {
    dimensions[dimension.id] = dimension.score;
  }
  return dimensions;
}

function weightedTotal(
  dimensions: Record<string, number>,
  weights: Record<string, number>
): number {
  let sum = 0;
  for (const [id, score] of Object.entries(dimensions)) {
    sum += score * (weights[id] ?? 0);
  }
  return Math.round(sum / MAX_SCORE);
}

function reachesNinety(total: number, dimensions: Record<string, number>): boolean {
  return (
    total >= NINETY_TOTAL &&
    Object.values(dimensions).every((score) => score >= NINETY_MIN_DIMENSION)
  );
}

function topFindingsOf(
  review: EvaluationReview,
  weights: Record<string, number>
): EvaluationTopFinding[] {
  const order = presetDimensions(review.preset).map((spec) => spec.id);
  const findings = review.dimensions.map((dimension) => {
    const weight = weights[dimension.id] ?? 0;
    return {
      dimension: dimension.id,
      weight,
      score: dimension.score,
      gap: weight * (MAX_SCORE - dimension.score),
      evidence: dimension.evidence,
      finding: dimension.findings[0] ?? ''
    };
  });
  return findings
    .sort((a, b) => {
      const gap = b.gap - a.gap;
      if (gap !== 0) return gap;
      return order.indexOf(a.dimension) - order.indexOf(b.dimension);
    })
    .slice(0, TOP_FINDINGS);
}

/** Score a parsed review against its preset weights. */
export function scoreReview(review: EvaluationReview): EvaluationScore {
  const weights = weightsOf(review.preset);
  const dimensions = dimensionsOf(review);
  const total = weightedTotal(dimensions, weights);
  return {
    preset: review.preset,
    dimensions,
    weights,
    total,
    ninety: reachesNinety(total, dimensions),
    topFindings: topFindingsOf(review, weights)
  };
}
