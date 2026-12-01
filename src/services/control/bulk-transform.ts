/**
 * The bulk-transform evidence record: the structured proof that a repetitive
 * change was produced script-first, judged from the diff, and closed by a
 * mechanical detector rather than by the transform's own matcher.
 *
 * This module is a pure boundary check. It turns an unknown document into
 * either a typed `BulkTransformEvidence` or the full list of shape errors, so a
 * caller learns every defect in one pass instead of one per retry. Unknown
 * fields are dropped: the record has a fixed shape, and extra keys are not
 * evidence of anything.
 *
 * The closure rule is the point of the record. `closed` means the loop reached
 * convergence; a closed record that still reports misses is refused, because a
 * script that stopped without converging has not proven anything.
 */

export interface BulkTransformEvidence {
  readonly scriptPath: string;
  readonly scriptSha256: string;
  readonly detectorCmd: string;
  readonly iterations: number;
  readonly misses: number;
  readonly changedFileCount: number;
  readonly closed: boolean;
  readonly diffStat?: string;
}

export type BulkEvidenceError =
  | 'MISSING_SCRIPT'
  | 'MISSING_SHA'
  | 'INVALID_SHA'
  | 'NO_DETECTOR'
  | 'INVALID_ITERATIONS'
  | 'INVALID_MISSES'
  | 'INVALID_CHANGED_COUNT'
  | 'MISSES_AT_CLOSE';

export type BulkEvidenceVerdict =
  | { readonly ok: true; readonly value: BulkTransformEvidence }
  | { readonly ok: false; readonly errors: readonly BulkEvidenceError[] };

/** A sha256 is exactly 64 lowercase hex characters. */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** A non-record still has every field shape error; none is reported twice. */
const NON_RECORD_ERRORS: readonly BulkEvidenceError[] = [
  'MISSING_SCRIPT',
  'MISSING_SHA',
  'NO_DETECTOR',
  'INVALID_ITERATIONS',
  'INVALID_MISSES',
  'INVALID_CHANGED_COUNT'
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A trimmed non-empty string, or the field's error. */
function readText(
  record: Record<string, unknown>,
  key: string,
  error: BulkEvidenceError,
  errors: BulkEvidenceError[]
): string {
  const raw = record[key];
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) {
    errors.push(error);
    return '';
  }
  return text;
}

/** Absent is MISSING_SHA; present but not a sha256 is INVALID_SHA. */
function readSha(record: Record<string, unknown>, errors: BulkEvidenceError[]): string {
  const raw = record.scriptSha256;
  if (raw === undefined) {
    errors.push('MISSING_SHA');
    return '';
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!SHA256_HEX.test(text)) {
    errors.push('INVALID_SHA');
    return '';
  }
  return text;
}

/** Each count field's lower bound and the error a violation reports. */
const COUNT_RULES = {
  iterations: { minimum: 1, error: 'INVALID_ITERATIONS' },
  misses: { minimum: 0, error: 'INVALID_MISSES' },
  changedFileCount: { minimum: 0, error: 'INVALID_CHANGED_COUNT' }
} as const satisfies Record<
  string,
  { readonly minimum: number; readonly error: BulkEvidenceError }
>;

type CountField = keyof typeof COUNT_RULES;

/** An integer at or above its bound, or the field's error; NaN marks failure. */
function readCount(
  record: Record<string, unknown>,
  key: CountField,
  errors: BulkEvidenceError[]
): number {
  const raw = record[key];
  const rule = COUNT_RULES[key];
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= rule.minimum) {
    return raw;
  }
  errors.push(rule.error);
  return Number.NaN;
}

export function validateBulkEvidence(input: unknown): BulkEvidenceVerdict {
  if (!isRecord(input)) {
    return { ok: false, errors: NON_RECORD_ERRORS };
  }

  const errors: BulkEvidenceError[] = [];
  const scriptPath = readText(input, 'scriptPath', 'MISSING_SCRIPT', errors);
  const scriptSha256 = readSha(input, errors);
  const detectorCmd = readText(input, 'detectorCmd', 'NO_DETECTOR', errors);
  const iterations = readCount(input, 'iterations', errors);
  const misses = readCount(input, 'misses', errors);
  const changedFileCount = readCount(input, 'changedFileCount', errors);
  const closed = input.closed === true;

  if (closed && misses > 0) {
    errors.push('MISSES_AT_CLOSE');
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const diffStat = typeof input.diffStat === 'string' ? input.diffStat.trim() : '';
  const value: BulkTransformEvidence = {
    scriptPath,
    scriptSha256,
    detectorCmd,
    iterations,
    misses,
    changedFileCount,
    closed,
    ...(diffStat.length === 0 ? {} : { diffStat })
  };
  return { ok: true, value };
}
