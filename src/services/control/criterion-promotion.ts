import type { Criterion } from './criterion.js';
import type { HumanSignature } from './retro-ticket.js';

export interface PromotionTicketFact {
  readonly rid: string;
  readonly layer: 'criterion' | 'execution' | 'design' | 'unresolved';
  readonly clearer: boolean;
}

export interface PromotionInput {
  readonly criterion: Criterion;
  readonly tickets: readonly PromotionTicketFact[];
  readonly wouldFireOn: readonly string[];
  readonly signature: HumanSignature;
}

export type PromotionError =
  | 'NOT_ENOUGH_SUPPORT'
  | 'DUPLICATE_SUPPORT'
  | 'TICKET_MISSING'
  | 'MECHANISM_NOT_CLEAR'
  | 'LAYER_MISMATCH'
  | 'NO_REPLAY_PROOF'
  | 'MISSING_SIGNATURE'
  | 'EMPTY_VERBATIM_CHOICE';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string {
  const raw = record[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function normalizeRids(rids: readonly string[]): string[] {
  return rids.map((rid) => rid.trim()).filter((rid) => rid.length > 0);
}

// A method criterion is owed a criterion-layer ticket; an implementation
// criterion is owed an execution or design ticket. An unresolved attribution
// never qualifies, whichever layer the criterion claims.
function layerMatches(
  criterionLayer: Criterion['layer'],
  ticketLayer: PromotionTicketFact['layer']
): boolean {
  if (ticketLayer === 'unresolved') return false;
  return criterionLayer === 'method'
    ? ticketLayer === 'criterion'
    : ticketLayer === 'execution' || ticketLayer === 'design';
}

function asSignature(value: unknown, errors: PromotionError[]): HumanSignature {
  if (!isRecord(value)) {
    errors.push('MISSING_SIGNATURE');
    return { decidedBy: '', decidedAt: '', verbatimChoice: '' };
  }
  const decidedBy = text(value, 'decidedBy');
  const decidedAt = text(value, 'decidedAt');
  const verbatimChoice = text(value, 'verbatimChoice');
  if (decidedBy.length === 0 || decidedAt.length === 0) errors.push('MISSING_SIGNATURE');
  if (verbatimChoice.length === 0) errors.push('EMPTY_VERBATIM_CHOICE');
  return { decidedBy, decidedAt, verbatimChoice };
}

// The promotion gate: two distinct clearer tickets that match the criterion's
// layer, at least one of them caught by replay, and a human signature that
// carries the user's choice verbatim. Every unmet condition is reported, so a
// refusal names all of them rather than only the first.
export function evaluatePromotion(
  input: PromotionInput
):
  | { readonly ok: true; readonly value: Criterion }
  | { readonly ok: false; readonly errors: readonly PromotionError[] } {
  const errors: PromotionError[] = [];
  const support = normalizeRids(input.criterion.supportingTickets);
  const distinctSupport = [...new Set(support)];

  if (distinctSupport.length < 2) errors.push('NOT_ENOUGH_SUPPORT');
  if (support.length !== distinctSupport.length) errors.push('DUPLICATE_SUPPORT');

  const facts = distinctSupport.map((rid) =>
    input.tickets.find((ticket) => ticket.rid.trim() === rid)
  );
  if (facts.some((fact) => fact === undefined)) errors.push('TICKET_MISSING');
  const unclear = facts.some((fact) => fact !== undefined && fact.clearer !== true);
  if (unclear) errors.push('MECHANISM_NOT_CLEAR');
  const mismatched = facts.some(
    (fact) => fact !== undefined && !layerMatches(input.criterion.layer, fact.layer)
  );
  if (mismatched) errors.push('LAYER_MISMATCH');

  const firing = new Set(normalizeRids(input.wouldFireOn));
  if (!distinctSupport.some((rid) => firing.has(rid))) errors.push('NO_REPLAY_PROOF');

  const signature = asSignature(input.signature, errors);

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      ...input.criterion,
      status: 'active',
      promotedAt: signature.decidedAt,
      signature
    }
  };
}
