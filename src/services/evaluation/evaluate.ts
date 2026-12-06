/**
 * Orchestration for `peaks evaluate`: validate the preset flag, load the judged
 * review, then compute the deterministic score. It never invents a score.
 */
import { isEvaluationPreset } from './presets.js';
import {
  EVALUATION_CODES,
  loadEvaluationReview,
  type EvaluationFailure,
  type EvaluationReview
} from './review-schema.js';
import { scoreReview, type EvaluationScore } from './score.js';

export type EvaluateInput = {
  projectRoot: string;
  preset: string;
  input: string;
};

export type EvaluationBuild =
  | { ok: true; review: EvaluationReview; score: EvaluationScore }
  | { ok: false; failure: EvaluationFailure };

/** Validate the flag, load the review and score it. */
export function buildEvaluation(input: EvaluateInput): EvaluationBuild {
  if (!isEvaluationPreset(input.preset)) {
    return {
      ok: false,
      failure: {
        code: EVALUATION_CODES.unknownPreset,
        message: '--preset must be one of product, design, engineering, data, ops or business.'
      }
    };
  }
  const loaded = loadEvaluationReview(input.projectRoot, input.input, input.preset);
  if (!loaded.ok) return loaded;
  return { ok: true, review: loaded.review, score: scoreReview(loaded.review) };
}

export * from './presets.js';
export * from './review-schema.js';
export * from './score.js';
export * from './report.js';
export { renderEvaluationHtml } from './report-html.js';
export type { EvaluationReportContent } from './report-html.js';
