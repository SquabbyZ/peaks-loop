export type MechanismClarity = 'clear' | 'reproducible-unclear' | 'not-reproducible';

export type AttributionLayer = 'criterion' | 'execution' | 'design' | 'unresolved';

export interface HumanSignature {
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly verbatimChoice: string;
}

export interface RetroTicket {
  readonly rid: string;
  readonly observedAt: string;
  readonly mechanism: string;
  readonly clarity: MechanismClarity;
  readonly layer: AttributionLayer;
  readonly evidenceRefs: readonly string[];
  readonly proposal: string;
  readonly signature: HumanSignature;
  readonly promotesCriterion: boolean;
}

export type TicketError =
  | 'MISSING_RID'
  | 'EMPTY_MECHANISM'
  | 'CRITERION_FORBIDDEN'
  | 'UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM'
  | 'MISSING_SIGNATURE'
  | 'EMPTY_VERBATIM_CHOICE';

export type RetroTicketVerdict =
  | { readonly ok: true; readonly value: RetroTicket }
  | { readonly ok: false; readonly errors: readonly TicketError[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string {
  const raw = record[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

// An unrecognised clarity or layer is treated as the most conservative value:
// an unknown mechanism is never clear, so it can never promote a criterion.
function asClarity(value: unknown): MechanismClarity {
  return value === 'clear' || value === 'reproducible-unclear' || value === 'not-reproducible'
    ? value
    : 'not-reproducible';
}

function asLayer(value: unknown): AttributionLayer {
  return value === 'criterion' || value === 'execution' || value === 'design'
    ? value
    : 'unresolved';
}

function asEvidenceRefs(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((ref): ref is string => typeof ref === 'string');
}

function asSignature(value: unknown, errors: TicketError[]): HumanSignature {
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

export function validateRetroTicket(input: unknown): RetroTicketVerdict {
  const record = isRecord(input) ? input : {};
  const errors: TicketError[] = [];

  const rid = text(record, 'rid');
  if (rid.length === 0) errors.push('MISSING_RID');

  const mechanism = text(record, 'mechanism');
  if (mechanism.length === 0) errors.push('EMPTY_MECHANISM');

  const signature = asSignature(record.signature, errors);

  const clarity = asClarity(record.clarity);
  const layer = asLayer(record.layer);
  const promotesCriterion = record.promotesCriterion === true;

  if (clarity !== 'clear' && promotesCriterion) errors.push('CRITERION_FORBIDDEN');
  if (layer === 'unresolved' && clarity === 'clear') {
    errors.push('UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM');
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      rid,
      observedAt: text(record, 'observedAt'),
      mechanism,
      clarity,
      layer,
      evidenceRefs: asEvidenceRefs(record.evidenceRefs),
      proposal: text(record, 'proposal'),
      signature,
      promotesCriterion
    }
  };
}
