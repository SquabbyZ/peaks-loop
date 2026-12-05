/**
 * Field-level classification for `peaks api check --diff` (P6).
 *
 * Split out of `api-check-diff.ts` for the 300-line file-size cap: that module
 * keeps the operation/location walk and the service; this one owns how ONE
 * field difference becomes a stable `DIFF00x` reason code or a compatible note.
 * The split is mechanical — the functions and messages are the same.
 */

import { normalizeType } from '../scan/api-diff-openapi.js';
import type { ApiDiffBreaking, ApiDiffCompatible, ApiDiffRuleId } from './api-check-types.js';

/** The two lists one diff pass writes into. Passed as one value so no helper
 *  needs more than the four parameters the lint budget allows. */
export type DiffCollector = {
  breaking: ApiDiffBreaking[];
  compatible: ApiDiffCompatible[];
};

/** One remediation per reason code. The message is per-instance; the fix is
 *  the same rule for every instance of a code, so it lives here once. */
const SUGGESTIONS: Record<ApiDiffRuleId, string> = {
  DIFF001:
    'Keep the endpoint for the current major version and deprecate it, or ship the removal in a new major.',
  DIFF002:
    'Keep the response field for one major version and deprecate it (Deprecation/Sunset), or ship the removal in a new major.',
  DIFF003:
    'Keep the wire type stable within a major version, or add a new field and deprecate the old one.',
  DIFF004:
    'Accept the field as optional with a server default; making it required breaks existing callers.',
  DIFF005: 'Keep the field nullable for the current major version; clients already handle null.',
  DIFF006:
    'Keep the status response within the current major version, or ship the change in a new major.',
  DIFF007:
    'Keep the cursor opaque and unchanged within a major version; a format move breaks every stored cursor.',
  DIFF008:
    'Restore the request field, or make the removal additive-only; a client still sending it will hit additionalProperties: false.',
  DIFF009:
    'Keep the removed value (clients may still read it) or ship the removal in a new major version.'
};

/** A field named `*cursor*` carries the pagination format, so a type move there
 *  is its own breaking class (`DIFF007`), not a generic type change. */
const CURSOR_FIELD_RE = /cursor/i;

/** A field is optional exactly when the parser rendered it `T | undefined`. */
function isOptional(type: string): boolean {
  return /\|\s*undefined\b/.test(type);
}

function isNullable(type: string): boolean {
  return /\|\s*null\b/.test(type);
}

/** The quoted enum members the parser rendered into a union, if any. */
function enumValues(type: string): string[] {
  return [...type.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? '');
}

export function breaking(
  code: ApiDiffRuleId,
  location: string,
  field: string | null,
  message: string
): ApiDiffBreaking {
  return { code, location, field, message, suggestion: SUGGESTIONS[code] };
}

export function compatible(
  kind: ApiDiffCompatible['kind'],
  location: string,
  message: string
): ApiDiffCompatible {
  return { kind, location, message };
}

/** Routes a classified change into the list its shape belongs to. */
export function pushChange(out: DiffCollector, change: ApiDiffBreaking | ApiDiffCompatible): void {
  if ('code' in change) out.breaking.push(change);
  else out.compatible.push(change);
}

export function removedField(
  location: string,
  field: string,
  isResponse: boolean
): ApiDiffBreaking {
  const where = isResponse ? 'response' : 'request';
  return breaking(
    isResponse ? 'DIFF002' : 'DIFF008',
    location,
    field,
    `${where} field "${field}" was removed`
  );
}

type FieldMove = {
  location: string;
  field: string;
  baseType: string;
  headType: string;
  isResponse: boolean;
};

function cursorChange(move: FieldMove): ApiDiffBreaking | null {
  if (!CURSOR_FIELD_RE.test(move.field)) return null;
  return breaking(
    'DIFF007',
    move.location,
    move.field,
    `cursor field "${move.field}" changed format (${move.baseType} -> ${move.headType})`
  );
}

/** `undefined` means "not an enum-shaped field", so the caller falls through. */
function enumChange(move: FieldMove): ApiDiffBreaking | ApiDiffCompatible | undefined {
  const baseEnum = enumValues(move.baseType);
  if (baseEnum.length === 0) return undefined;
  const headEnum = enumValues(move.headType);
  const lost = baseEnum.filter((value) => !headEnum.includes(value));
  if (lost.length > 0) {
    return breaking(
      'DIFF009',
      move.location,
      move.field,
      `enum value(s) removed from "${move.field}": ${lost.join(', ')}`
    );
  }
  if (headEnum.length > baseEnum.length) {
    const codeShaped = move.field.toLowerCase().includes('code');
    return compatible(
      codeShaped ? 'new-error-code' : 'new-enum-value',
      move.location,
      `new ${codeShaped ? 'error code' : 'enum value'} on "${move.field}"`
    );
  }
  return undefined;
}

function shapeChange(move: FieldMove): ApiDiffBreaking {
  if (move.isResponse && isNullable(move.baseType) && !isNullable(move.headType)) {
    return breaking(
      'DIFF005',
      move.location,
      move.field,
      `response field "${move.field}" became non-nullable (${move.baseType} -> ${move.headType})`
    );
  }
  if (!move.isResponse && isOptional(move.baseType) && !isOptional(move.headType)) {
    return breaking(
      'DIFF004',
      move.location,
      move.field,
      `optional request field "${move.field}" became required`
    );
  }
  return breaking(
    'DIFF003',
    move.location,
    move.field,
    `field "${move.field}" changed type (${move.baseType} -> ${move.headType})`
  );
}

/** Classifies a field present on both sides whose rendered type moved. */
function changedField(move: FieldMove): ApiDiffBreaking | ApiDiffCompatible | null {
  if (normalizeType(move.baseType) === normalizeType(move.headType)) return null;
  return cursorChange(move) ?? enumChange(move) ?? shapeChange(move);
}

type AddedField = {
  location: string;
  field: string;
  headType: string;
  isResponse: boolean;
};

/** Classifies a field present only in the head document. */
export function addedField(input: AddedField): ApiDiffBreaking | ApiDiffCompatible {
  if (input.isResponse) {
    return compatible(
      isOptional(input.headType) ? 'new-optional-response-field' : 'new-response-field',
      input.location,
      `new ${isOptional(input.headType) ? 'optional ' : ''}response field "${input.field}"`
    );
  }
  if (isOptional(input.headType)) {
    return compatible(
      'new-optional-request-field',
      input.location,
      `new optional request field "${input.field}"`
    );
  }
  return breaking(
    'DIFF004',
    input.location,
    input.field,
    `new request field "${input.field}" is required`
  );
}

type FieldDiff = {
  location: string;
  baseFields: ReadonlyMap<string, string>;
  headFields: ReadonlyMap<string, string>;
  isResponse: boolean;
  out: DiffCollector;
};

/** Classifies every field of one location that both documents declare. */
export function diffFields(input: FieldDiff): void {
  for (const [field, baseType] of input.baseFields) {
    const headType = input.headFields.get(field);
    if (headType === undefined) {
      input.out.breaking.push(removedField(input.location, field, input.isResponse));
      continue;
    }
    const change = changedField({
      location: input.location,
      field,
      baseType,
      headType,
      isResponse: input.isResponse
    });
    if (change !== null) pushChange(input.out, change);
  }
  for (const [field, headType] of input.headFields) {
    if (input.baseFields.has(field)) continue;
    pushChange(
      input.out,
      addedField({
        location: input.location,
        field,
        headType,
        isResponse: input.isResponse
      })
    );
  }
}
