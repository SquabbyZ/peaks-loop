export type SliceKind = 'execution' | 'exploration';

/**
 * The upstream decision a slice implements: the idea brief its outcome is
 * measured against.
 *
 * A brief is frozen by path and sha256 at declaration time, so a later reader
 * can attribute a late-discovered requirement error to the setpoint decision
 * and can see a silent edit to the brief as visible drift. `none` records that
 * no brief existed and why. `unset` is read-only: it is what a declaration
 * written before setpoints existed reports, and the CLI never writes it.
 */
export type SetpointRef =
  | {
      readonly kind: 'brief';
      readonly path: string;
      readonly sha256: string;
      readonly declaredAt: string;
    }
  | { readonly kind: 'none'; readonly reason: string; readonly declaredAt: string }
  | { readonly kind: 'unset' };

/** The declared shape without its upstream setpoint. */
export type SliceDeclarationBase =
  | { readonly rid: string; readonly kind: 'execution'; readonly discoveryPoint: string }
  | {
      readonly rid: string;
      readonly kind: 'exploration';
      readonly question: string;
      readonly timeBoxMinutes: number;
    };

export type SliceDeclaration =
  | {
      readonly rid: string;
      readonly kind: 'execution';
      readonly discoveryPoint: string;
      readonly setpoint: SetpointRef;
    }
  | {
      readonly rid: string;
      readonly kind: 'exploration';
      readonly question: string;
      readonly timeBoxMinutes: number;
      readonly setpoint: SetpointRef;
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
  | { readonly ok: true; readonly value: SliceDeclarationBase }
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
