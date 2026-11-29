export type SliceKind = 'execution' | 'exploration';

export type SliceDeclaration =
  | { readonly rid: string; readonly kind: 'execution'; readonly discoveryPoint: string }
  | {
      readonly rid: string;
      readonly kind: 'exploration';
      readonly question: string;
      readonly timeBoxMinutes: number;
    };

export type DeclarationError =
  | 'MISSING_RID'
  | 'MISSING_KIND'
  | 'MISSING_DISCOVERY_POINT'
  | 'EMPTY_DISCOVERY_POINT'
  | 'MISSING_QUESTION'
  | 'EMPTY_QUESTION'
  | 'INVALID_TIME_BOX';

export type SliceDeclarationVerdict =
  | { readonly ok: true; readonly value: SliceDeclaration }
  | { readonly ok: false; readonly errors: readonly DeclarationError[] };

type TextField = 'rid' | 'discoveryPoint' | 'question';

const TEXT_ERRORS: Record<TextField, readonly [DeclarationError, DeclarationError]> = {
  rid: ['MISSING_RID', 'MISSING_RID'],
  discoveryPoint: ['MISSING_DISCOVERY_POINT', 'EMPTY_DISCOVERY_POINT'],
  question: ['MISSING_QUESTION', 'EMPTY_QUESTION']
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

// Failures are recorded in `errors`; the empty string is only a sentinel.
function requireText(
  record: Record<string, unknown>,
  key: TextField,
  errors: DeclarationError[]
): string {
  const [missing, empty] = TEXT_ERRORS[key];
  const raw = record[key];
  if (raw === undefined) {
    errors.push(missing);
    return '';
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) {
    errors.push(empty);
  }
  return text;
}

export function validateSliceDeclaration(decl: unknown): SliceDeclarationVerdict {
  if (!isRecord(decl)) {
    return { ok: false, errors: ['MISSING_RID', 'MISSING_KIND'] };
  }

  const errors: DeclarationError[] = [];
  const rid = requireText(decl, 'rid', errors);
  const kind = decl.kind;
  if (kind !== 'execution' && kind !== 'exploration') {
    errors.push('MISSING_KIND');
    return { ok: false, errors };
  }

  if (kind === 'execution') {
    const discoveryPoint = requireText(decl, 'discoveryPoint', errors);
    return errors.length === 0
      ? { ok: true, value: { rid, kind, discoveryPoint } }
      : { ok: false, errors };
  }

  const question = requireText(decl, 'question', errors);
  const timeBox = isPositiveInteger(decl.timeBoxMinutes) ? decl.timeBoxMinutes : 0;
  if (timeBox === 0) {
    errors.push('INVALID_TIME_BOX');
  }
  return errors.length === 0
    ? { ok: true, value: { rid, kind, question, timeBoxMinutes: timeBox } }
    : { ok: false, errors };
}
