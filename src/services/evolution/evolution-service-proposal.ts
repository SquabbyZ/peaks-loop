/**
 * `src/services/evolution/evolution-service-proposal.ts`
 *
 * Creates a proposal row: parse/guard the input, verify measurement evidence,
 * build the proposal and persist the `needs-user-decision` stub. Split out of
 * `evolution-service.ts` in the size-debt batch: the generated id, stub fields
 * and persisted row are unchanged.
 */
import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { assertPolicyMeasurementEvidence } from './evolution-measurement-evidence.js';
import { buildProposal, insertEvolutionEvaluation, newEvaluationId } from './evolution-store.js';
import { parseProposalInput } from './evolution-service-validation.js';
import type {
  EvolutionEvaluationInput,
  EvolutionProposal,
  EvolutionProposalInput
} from './evolution-types.js';

export function createProposalRecord(
  db: SqliteDatabase,
  input: EvolutionProposalInput,
  options: { briefPointer?: string } = {}
): EvolutionProposal {
  const parsedInput = parseProposalInput(input);

  assertPolicyMeasurementEvidence(parsedInput);

  const id = newEvaluationId();
  const proposal = buildProposal(id, parsedInput);
  // Persist a stub evaluation row with verdict='needs-user-decision';
  // the actual scoring happens in `score()` below.
  const stub: EvolutionEvaluationInput = {
    id,
    proposal,
    evaluator_id: 'pending',
    skeptic_id: 'pending',
    evaluator_result: {
      score: parsedInput.before_score,
      riskTags: [],
      refuteParagraph: 'pending'
    },
    skeptic_result: {
      driftRisks: [],
      overfitRisks: [],
      safetyRegressionRisks: []
    },
    verdict: 'needs-user-decision',
    ...(options.briefPointer !== undefined ? { brief_pointer: options.briefPointer } : {}),
    schema_version: 'peaks.evolution/1',
    created_at: proposal.created_at
  };
  insertEvolutionEvaluation(db, stub);
  return proposal;
}
