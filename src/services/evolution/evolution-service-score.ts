/**
 * `src/services/evolution/evolution-service-score.ts`
 *
 * Scores an existing proposal row: guard agent separation, derive the verdict
 * from the skeptic result and score delta, and persist the final evaluation.
 * Split out of `evolution-service.ts` in the size-debt batch: the verdict
 * derivation order, threshold comparison and re-validated row are unchanged.
 */
import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { EvolutionIntegrityError } from './evolution-errors.js';
import {
  computeScoreDelta,
  getEvolutionEvaluation,
  insertEvolutionEvaluation
} from './evolution-store.js';
import { assertDistinctAgents } from './evolution-service-validation.js';
import {
  EvolutionEvaluationSchema,
  type EvolutionEvaluation,
  type EvolutionEvaluationInput,
  type EvolutionVerdict,
  type IndependentEvaluatorResult,
  type RegressionSkepticResult
} from './evolution-types.js';

export interface ScoreArgs {
  evaluator_id: string;
  skeptic_id: string;
  evaluator_result: IndependentEvaluatorResult;
  skeptic_result: RegressionSkepticResult;
  brief_pointer?: string;
  user_confirmation_pointer?: string;
}

function buildScoredEvaluation(
  existing: EvolutionEvaluation,
  args: ScoreArgs
): EvolutionEvaluation {
  const after_score = args.evaluator_result.score;
  const score_delta = computeScoreDelta(existing.proposal.before_score, after_score);
  const min = existing.proposal.score_delta_min;

  // Derive verdict. The skeptic's `blocker` is a hard revert.
  let verdict: EvolutionVerdict = 'needs-user-decision';
  if (args.skeptic_result.blocker !== undefined) {
    verdict = 'revert';
  } else if (score_delta < min) {
    verdict = 'revert';
  }

  const briefPointer = args.brief_pointer ?? existing.brief_pointer;
  const next: EvolutionEvaluationInput = {
    id: existing.id,
    proposal: {
      ...existing.proposal,
      after_score,
      score_delta
    },
    evaluator_id: args.evaluator_id,
    skeptic_id: args.skeptic_id,
    evaluator_result: args.evaluator_result,
    skeptic_result: args.skeptic_result,
    verdict,
    ...(briefPointer !== undefined ? { brief_pointer: briefPointer } : {}),
    ...(args.user_confirmation_pointer !== undefined
      ? { user_confirmation_pointer: args.user_confirmation_pointer }
      : {}),
    schema_version: 'peaks.evolution/1',
    created_at: new Date().toISOString()
  };

  // Re-validate before persisting.
  return EvolutionEvaluationSchema.parse({
    ...next,
    score_delta
  });
}

export function scoreRecord(
  db: SqliteDatabase,
  proposalId: string,
  args: ScoreArgs
): EvolutionEvaluation {
  const existing = getEvolutionEvaluation(db, proposalId);
  if (!existing) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_BELOW_RUBRIC',
      `evolution_evaluation row '${proposalId}' not found`,
      [{ path: 'id', message: 'row not found' }]
    );
  }

  assertDistinctAgents(existing.proposal, args);

  const validated = buildScoredEvaluation(existing, args);

  // Delete + re-insert keeps the row simple; volume is tiny.
  db.prepare('DELETE FROM evolution_evaluation WHERE id = ?').run(existing.id);
  insertEvolutionEvaluation(db, validated);
  return validated;
}
