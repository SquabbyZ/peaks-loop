import type { Criterion } from './criterion.js';
import type { PromotionTicketFact } from './criterion-promotion.js';

export interface RetrievalInput {
  readonly criteria: readonly Criterion[];
  readonly limit?: number;
}

const DEFAULT_LIMIT = 3;

// A method criterion is explained by a criterion-layer ticket; an implementation
// criterion by an execution or design ticket. An unresolved attribution explains
// neither, whatever layer the criterion claims.
function ticketMatchesCriterion(
  criterionLayer: Criterion['layer'],
  ticketLayer: PromotionTicketFact['layer']
): boolean {
  if (ticketLayer === 'unresolved') return false;
  return criterionLayer === 'method'
    ? ticketLayer === 'criterion'
    : ticketLayer === 'execution' || ticketLayer === 'design';
}

function compareCriteria(left: Criterion, right: Criterion): number {
  const leftRank = left.status === 'suspect' ? 0 : 1;
  const rightRank = right.status === 'suspect' ? 0 : 1;
  if (leftRank !== rightRank) return leftRank - rightRank;
  if (left.id < right.id) return -1;
  return left.id > right.id ? 1 : 0;
}

// Only an approved criterion may reach a decision: a candidate was never
// approved and a retired one was withdrawn. A suspect criterion stays available
// (R3-2) but is served first so the caller cannot miss the warning. The cap keeps
// a decision's criterion block small (R3-4).
export function selectCriteriaForDecision(input: RetrievalInput): readonly Criterion[] {
  return input.criteria
    .filter((criterion) => criterion.status === 'active' || criterion.status === 'suspect')
    .sort(compareCriteria)
    .slice(0, input.limit ?? DEFAULT_LIMIT);
}

// A counterexample only downranks a criterion it actually explains: the ticket
// must be a clearer and must sit on the layer the criterion governs. The input is
// never mutated, and an unmatched ticket returns the criterion unchanged.
export function downgradeOnCounterexample(
  criterion: Criterion,
  ticket: PromotionTicketFact
): Criterion {
  if (ticket.clearer !== true || !ticketMatchesCriterion(criterion.layer, ticket.layer)) {
    return criterion;
  }
  return { ...criterion, status: 'suspect' };
}
