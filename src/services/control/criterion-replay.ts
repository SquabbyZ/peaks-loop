import type { Criterion } from './criterion.js';

export interface ReplayFact {
  readonly rid: string;
  readonly gateId: string;
  readonly outcome: string;
}

export interface ReplayResult {
  readonly measured: boolean;
  readonly firedOn: readonly string[];
}

// A criterion's predicate is replayed over historical gate facts. Only a
// failure of the predicate's own gate counts; a rid fires once it has at least
// predicate.count such failures. An empty fact set is reported as unmeasured,
// never as "verified with no hit", so a caller cannot mistake missing data for
// a clean replay.
export function replayCriterion(criterion: Criterion, facts: readonly ReplayFact[]): ReplayResult {
  if (facts.length === 0) return { measured: false, firedOn: [] };

  const failuresByRid = new Map<string, number>();
  for (const fact of facts) {
    if (fact.outcome !== 'fail' || fact.gateId !== criterion.predicate.gateId) continue;
    failuresByRid.set(fact.rid, (failuresByRid.get(fact.rid) ?? 0) + 1);
  }

  const firedOn = [...failuresByRid]
    .filter(([, failures]) => failures >= criterion.predicate.count)
    .map(([rid]) => rid)
    .sort();

  return { measured: true, firedOn };
}
