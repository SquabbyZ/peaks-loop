import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { ZodError } from 'zod';
import {
  EVOLUTION_DEFAULT_DELTA_MIN,
  type EvolutionEvaluation,
  type EvolutionProposal,
  type EvolutionProposalInput,
  type EvolutionTargetKind,
  type EvolutionVerdict,
  type IndependentEvaluatorResult,
  type RegressionSkepticResult
} from './evolution-types.js';
import { ensureEvolutionEvaluationTable } from './evolution-store.js';
import { createProposalRecord } from './evolution-service-proposal.js';
import { scoreRecord } from './evolution-service-score.js';
import {
  listByTargetRecords,
  markVerdictRecord,
  readRecord,
  revertRecord,
  statusSnapshot
} from './evolution-service-verdicts.js';

export { EvolutionIntegrityError } from './evolution-errors.js';
export type { EvolutionIntegrityErrorCode } from './evolution-errors.js';

/**
 * EvolutionService — Darwin-style ratchet enforcement.
 *
 * Hard rules enforced at THIS layer (not just the Zod schema) so
 * the ratchet cannot be bypassed by a malformed input:
 *
 *            exactly one optimization dimension per round.
 *            Code:  EVOLUTION_MULTI_OBJECT, EVOLUTION_MULTI_DIMENSION.
 *            Code:  EVOLUTION_SELF_SCORE.
 *            score_delta < score_delta_min (default 1.0).
 *            Code:  EVOLUTION_DELTA_BELOW_THRESHOLD.
 *            author_id and skeptic_id.
 *            author_id and evaluator_id.
 *
 * The service is intentionally narrow: createProposal / score /
 * markVerdict / list / get. The actual scoring agents
 * (IndependentEvaluatorRunner, RegressionSkepticRunner) live in
 * separate files so the author reasoning is NEVER imported into
 * the evaluator's process boundary.
 *
 * The guard, persistence and query implementations live in sibling
 * `evolution-service-*.ts` modules; every public method and signature here is
 * unchanged.
 */
export class EvolutionService {
  private readonly db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.db = db;
    // Idempotent — safe to call on every constructor invocation; the
    // openStateDb pipeline already applied the SQL migration, but a
    // caller-built DB (e.g. tests) needs this.
    ensureEvolutionEvaluationTable(this.db);
  }

  /**
   * single dimension) BEFORE writing the row.
   *
   * The proposal id is auto-generated (`eval-<hex>`); callers supply the
   * proposal content only. The proposal's `verdict` is set to
   * `needs-user-decision` until the score + skeptic step lands.
   */
  createProposal(
    input: EvolutionProposalInput,
    options: { briefPointer?: string } = {}
  ): EvolutionProposal {
    return createProposalRecord(this.db, input, options);
  }

  /**
   * threshold: cannot mark `keep` when `score_delta < score_delta_min`).
   *
   * Returns the FINAL evaluation row with verdict derived from the
   * evaluator + skeptic results:
   *   - `verdict = 'revert'` if the skeptic returned a blocker.
   *   - `verdict = 'revert'` if the score delta is below threshold.
   *   - `verdict = 'needs-user-decision'` otherwise; the CLI
   *     (`peaks evolution evaluate`) surfaces this to the user for
   *     a `keep` / `revert` choice.
   */
  score(
    proposalId: string,
    args: {
      evaluator_id: string;
      skeptic_id: string;
      evaluator_result: IndependentEvaluatorResult;
      skeptic_result: RegressionSkepticResult;
      brief_pointer?: string;
      user_confirmation_pointer?: string;
    }
  ): EvolutionEvaluation {
    return scoreRecord(this.db, proposalId, args);
  }

  /**
   * Mark a verdict explicitly (after the user has confirmed via
   * natural-language or a pick). Enforces the delta threshold and the
   * user-confirmation requirement for `keep`.
   */
  markVerdict(
    proposalId: string,
    verdict: EvolutionVerdict,
    userConfirmationPointer?: string
  ): EvolutionEvaluation | undefined {
    return markVerdictRecord(this.db, proposalId, verdict, userConfirmationPointer);
  }

  /** Revert a proposal (universal recovery). Always allowed. */
  revert(proposalId: string, userConfirmationPointer?: string): EvolutionEvaluation | undefined {
    return revertRecord(this.db, proposalId, userConfirmationPointer);
  }

  /** Read an evolution evaluation by id. */
  read(proposalId: string): EvolutionEvaluation | undefined {
    return readRecord(this.db, proposalId);
  }

  /** List evaluations for a given target. */
  listByTarget(opts: {
    target_kind: EvolutionTargetKind;
    target_release_id: string;
    verdict?: EvolutionVerdict;
  }): EvolutionEvaluation[] {
    return listByTargetRecords(this.db, opts);
  }

  /**
   * Status snapshot for `peaks evolution status`. Returns counts of
   * evaluations by verdict for the given target, plus the latest
   * evaluation id (if any).
   */
  status(target: { target_kind: EvolutionTargetKind; target_release_id: string }): {
    target_kind: EvolutionTargetKind;
    target_release_id: string;
    total: number;
    byVerdict: Record<EvolutionVerdict, number>;
    latest: EvolutionEvaluation | undefined;
  } {
    return statusSnapshot(this.db, target);
  }
}

/**
 * Convenience: re-export the Zod error guard.
 */
export function isZodError(err: unknown): err is ZodError {
  return err instanceof ZodError;
}

/**
 * Convenience: get the default `score_delta_min` from the spec.
 */
export { EVOLUTION_DEFAULT_DELTA_MIN };
