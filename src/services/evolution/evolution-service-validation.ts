/**
 * `src/services/evolution/evolution-service-validation.ts`
 *
 * The ratchet's service-boundary guards: proposal schema translation, the
 * single-object / single-dimension checks, agent-separation checks and the
 * keep-eligibility checks. Split out of `evolution-service.ts` in the
 * size-debt batch: every error code, message and detail is unchanged.
 */
import { ZodError } from 'zod';
import { EvolutionIntegrityError } from './evolution-errors.js';
import {
  EvolutionProposalInputSchema,
  type EvolutionProposal,
  type EvolutionProposalInput
} from './evolution-types.js';

const MULTI_OBJECT_MESSAGE =
  'proposal must target exactly one object (single_object=true); split multi-object changes into multiple rounds';
const MULTI_DIMENSION_MESSAGE =
  'proposal must declare exactly one optimization dimension (single_optimization_dimension=true); split multi-dimension changes into multiple rounds';

function assertProposalFlags(parsedInput: EvolutionProposalInput): void {
  if (parsedInput.single_object !== true) {
    throw new EvolutionIntegrityError('EVOLUTION_MULTI_OBJECT', MULTI_OBJECT_MESSAGE, [
      { path: 'single_object', message: 'must be true (AC-8)' }
    ]);
  }
  if (parsedInput.single_optimization_dimension !== true) {
    throw new EvolutionIntegrityError('EVOLUTION_MULTI_DIMENSION', MULTI_DIMENSION_MESSAGE, [
      { path: 'single_optimization_dimension', message: 'must be true (AC-8)' }
    ]);
  }
}

/**
 * Parse a proposal input, mapping the two schema literal failures to their
 * typed integrity codes and re-throwing anything else unchanged.
 */
export function parseProposalInput(input: EvolutionProposalInput): EvolutionProposalInput {
  let parsedInput: EvolutionProposalInput;
  try {
    parsedInput = EvolutionProposalInputSchema.parse(input);
  } catch (err) {
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      if (issue?.path[0] === 'single_object') {
        throw new EvolutionIntegrityError('EVOLUTION_MULTI_OBJECT', MULTI_OBJECT_MESSAGE, [
          { path: 'single_object', message: issue.message }
        ]);
      }
      if (issue?.path[0] === 'single_optimization_dimension') {
        throw new EvolutionIntegrityError('EVOLUTION_MULTI_DIMENSION', MULTI_DIMENSION_MESSAGE, [
          { path: 'single_optimization_dimension', message: issue.message }
        ]);
      }
    }
    throw err;
  }
  assertProposalFlags(parsedInput);
  return parsedInput;
}

/** Refuse a score submitted by the proposal's own author, or a non-separate skeptic/evaluator pair. */
export function assertDistinctAgents(
  proposal: EvolutionProposal,
  args: { evaluator_id: string; skeptic_id: string }
): void {
  if (args.evaluator_id === proposal.author_id) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_SELF_SCORE',
      `evaluator_id '${args.evaluator_id}' equals author_id '${proposal.author_id}'; self-scoring is forbidden (AC-10)`,
      [{ path: 'evaluator_id', message: 'must differ from author_id' }]
    );
  }
  if (args.skeptic_id === proposal.author_id) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_SELF_SCORE',
      `skeptic_id '${args.skeptic_id}' equals author_id '${proposal.author_id}'; the skeptic must be a separate agent (AC-14)`,
      [{ path: 'skeptic_id', message: 'must differ from author_id' }]
    );
  }
  if (args.skeptic_id === args.evaluator_id) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_SELF_SCORE',
      `skeptic_id '${args.skeptic_id}' equals evaluator_id '${args.evaluator_id}'; the skeptic must be a separate agent from the evaluator (AC-12/AC-14)`,
      [{ path: 'skeptic_id', message: 'must differ from evaluator_id' }]
    );
  }
}

/** Enforce the delta threshold and the user-confirmation requirement before marking `keep`. */
export function assertKeepAllowed(
  proposal: EvolutionProposal,
  userConfirmationPointer: string | undefined
): void {
  if (proposal.score_delta < proposal.score_delta_min) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_DELTA_BELOW_THRESHOLD',
      `score_delta ${proposal.score_delta} is below score_delta_min ${proposal.score_delta_min}; cannot mark keep (AC-11)`,
      [
        {
          path: 'verdict',
          message: 'score_delta below score_delta_min; revert instead or raise the score'
        }
      ]
    );
  }
  if (userConfirmationPointer === undefined || userConfirmationPointer.trim().length === 0) {
    throw new EvolutionIntegrityError(
      'EVOLUTION_MISSING_USER_CONFIRMATION',
      "marking verdict='keep' requires a user_confirmation_pointer (AC-15)",
      [
        {
          path: 'user_confirmation_pointer',
          message: "required for verdict='keep'"
        }
      ]
    );
  }
}
