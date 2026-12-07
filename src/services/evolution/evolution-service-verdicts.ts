/**
 * `src/services/evolution/evolution-service-verdicts.ts`
 *
 * Verdict marking, revert, read/list and the status snapshot for the evolution
 * ratchet. Split out of `evolution-service.ts` in the size-debt batch: the
 * keep guard, storage calls and by-verdict counts are unchanged.
 */
import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import {
  getEvolutionEvaluation,
  listEvolutionEvaluationsByTarget,
  updateEvolutionVerdict
} from './evolution-store.js';
import { assertKeepAllowed } from './evolution-service-validation.js';
import type {
  EvolutionEvaluation,
  EvolutionTargetKind,
  EvolutionVerdict
} from './evolution-types.js';

export function markVerdictRecord(
  db: SqliteDatabase,
  proposalId: string,
  verdict: EvolutionVerdict,
  userConfirmationPointer?: string
): EvolutionEvaluation | undefined {
  const existing = getEvolutionEvaluation(db, proposalId);
  if (!existing) return undefined;

  if (verdict === 'keep') {
    assertKeepAllowed(existing.proposal, userConfirmationPointer);
  }

  return updateEvolutionVerdict(db, proposalId, verdict, userConfirmationPointer);
}

export function revertRecord(
  db: SqliteDatabase,
  proposalId: string,
  userConfirmationPointer?: string
): EvolutionEvaluation | undefined {
  return updateEvolutionVerdict(db, proposalId, 'revert', userConfirmationPointer);
}

export function readRecord(
  db: SqliteDatabase,
  proposalId: string
): EvolutionEvaluation | undefined {
  return getEvolutionEvaluation(db, proposalId);
}

export function listByTargetRecords(
  db: SqliteDatabase,
  opts: {
    target_kind: EvolutionTargetKind;
    target_release_id: string;
    verdict?: EvolutionVerdict;
  }
): EvolutionEvaluation[] {
  return listEvolutionEvaluationsByTarget(db, opts);
}

/**
 * Status snapshot for `peaks evolution status`. Returns counts of
 * evaluations by verdict for the given target, plus the latest
 * evaluation id (if any).
 */
export function statusSnapshot(
  db: SqliteDatabase,
  target: { target_kind: EvolutionTargetKind; target_release_id: string }
): {
  target_kind: EvolutionTargetKind;
  target_release_id: string;
  total: number;
  byVerdict: Record<EvolutionVerdict, number>;
  latest: EvolutionEvaluation | undefined;
} {
  const all = listEvolutionEvaluationsByTarget(db, {
    target_kind: target.target_kind,
    target_release_id: target.target_release_id
  });
  const byVerdict: Record<EvolutionVerdict, number> = {
    keep: 0,
    revert: 0,
    'needs-user-decision': 0
  };
  for (const row of all) byVerdict[row.verdict] += 1;
  const latest = all.length > 0 ? all[0] : undefined;
  return {
    target_kind: target.target_kind,
    target_release_id: target.target_release_id,
    total: all.length,
    byVerdict,
    latest
  };
}
