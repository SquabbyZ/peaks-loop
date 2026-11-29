import type { HumanSignature } from './retro-ticket.js';

export type CriterionStatus = 'candidate' | 'active' | 'suspect' | 'retired';

export interface CriterionPredicate {
  readonly kind: 'gate-fail-at-least';
  readonly gateId: string;
  readonly count: number;
}

export interface Criterion {
  readonly id: string;
  readonly statement: string;
  readonly layer: 'method' | 'implementation';
  readonly status: CriterionStatus;
  readonly predicate: CriterionPredicate;
  readonly supportingTickets: readonly string[];
  readonly promotedAt: string | null;
  readonly signature: HumanSignature | null;
}

export type CriterionError =
  'MISSING_ID' | 'EMPTY_STATEMENT' | 'EMPTY_SUPPORT' | 'DUPLICATE_SUPPORT' | 'INVALID_PREDICATE';

export type CriterionVerdict =
  | { readonly ok: true; readonly value: Criterion }
  | { readonly ok: false; readonly errors: readonly CriterionError[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string {
  const raw = record[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

// An unrecognised status is never approved: it lands on the candidate state,
// which the retrieval path refuses to serve a decision.
function asStatus(value: unknown): CriterionStatus {
  return value === 'active' || value === 'suspect' || value === 'retired' ? value : 'candidate';
}

function asLayer(value: unknown): 'method' | 'implementation' {
  return value === 'method' ? value : 'implementation';
}

function asSupportingTickets(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((rid): rid is string => typeof rid === 'string')
    .map((rid) => rid.trim())
    .filter((rid) => rid.length > 0);
}

function asPredicate(value: unknown): CriterionPredicate | null {
  if (!isRecord(value) || value.kind !== 'gate-fail-at-least') return null;
  const gateId = text(value, 'gateId');
  if (gateId.length === 0) return null;
  const count = value.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null;
  return { kind: 'gate-fail-at-least', gateId, count };
}

function asSignature(value: unknown): HumanSignature | null {
  if (!isRecord(value)) return null;
  const decidedBy = text(value, 'decidedBy');
  const decidedAt = text(value, 'decidedAt');
  const verbatimChoice = text(value, 'verbatimChoice');
  if (decidedBy.length === 0 || decidedAt.length === 0 || verbatimChoice.length === 0) return null;
  return { decidedBy, decidedAt, verbatimChoice };
}

export function validateCriterion(input: unknown): CriterionVerdict {
  const record = isRecord(input) ? input : {};
  const errors: CriterionError[] = [];

  const id = text(record, 'id');
  if (id.length === 0) errors.push('MISSING_ID');

  const statement = text(record, 'statement');
  if (statement.length === 0) errors.push('EMPTY_STATEMENT');

  const supportingTickets = asSupportingTickets(record.supportingTickets);
  if (supportingTickets.length === 0) {
    errors.push('EMPTY_SUPPORT');
  } else if (new Set(supportingTickets).size !== supportingTickets.length) {
    errors.push('DUPLICATE_SUPPORT');
  }

  const predicate = asPredicate(record.predicate);
  if (predicate === null) errors.push('INVALID_PREDICATE');

  if (predicate === null || errors.length > 0) return { ok: false, errors };

  const promotedAt = text(record, 'promotedAt');

  return {
    ok: true,
    value: {
      id,
      statement,
      layer: asLayer(record.layer),
      status: asStatus(record.status),
      predicate,
      supportingTickets,
      promotedAt: promotedAt.length === 0 ? null : promotedAt,
      signature: asSignature(record.signature)
    }
  };
}
