/**
 * Envelope and status rules: API001, API002, API003.
 *
 * Every rule reads the OpenAPI document only. A rule whose precondition is
 * absent (no 201, no error schema, no readable envelope) reports nothing —
 * absent is not a violation, but an UNREADABLE document never reaches these
 * functions at all (the service exits 2 first).
 */

import { isRecord } from '../scan/api-diff-types.js';
import {
  collectOperations,
  hasHeader,
  isErrorStatus,
  isHttpStatus,
  isSuccessStatus,
  propertiesOf,
  resolveSchema,
  responseSchema,
  responsesOf,
  type ApiOperation
} from './api-check-schema.js';
import { violation, type ApiCheckViolation } from './api-check-types.js';

const ENVELOPE_SUGGESTION =
  'Use the standard envelope: success `{ok: true, data}` and failure `{ok: false, error}`, never both halves in one response.';

function isConst(schema: unknown, value: boolean): boolean {
  if (!isRecord(schema)) return false;
  if (schema['const'] === value) return true;
  const values = schema['enum'];
  return Array.isArray(values) && values.includes(value) && !values.includes(!value);
}

function checkSuccessEnvelope(
  op: ApiOperation,
  status: string,
  properties: Record<string, unknown>,
  doc: Record<string, unknown>
): ApiCheckViolation[] {
  const location = `${op.location} ${status}`;
  const out: ApiCheckViolation[] = [];
  if (!('ok' in properties)) {
    out.push(
      violation('API001', location, 'success response does not declare `ok`', ENVELOPE_SUGGESTION)
    );
  } else if (!isConst(resolveSchema(properties['ok'], doc), true)) {
    out.push(
      violation(
        'API001',
        location,
        'success response `ok` is not the constant true',
        ENVELOPE_SUGGESTION
      )
    );
  }
  if (!('data' in properties)) {
    out.push(
      violation('API001', location, 'success response does not declare `data`', ENVELOPE_SUGGESTION)
    );
  }
  if ('error' in properties) {
    out.push(
      violation('API001', location, 'success response declares `error`', ENVELOPE_SUGGESTION)
    );
  }
  return out;
}

function checkErrorEnvelope(
  op: ApiOperation,
  status: string,
  properties: Record<string, unknown>,
  doc: Record<string, unknown>
): ApiCheckViolation[] {
  const location = `${op.location} ${status}`;
  const out: ApiCheckViolation[] = [];
  if (!('ok' in properties)) {
    out.push(
      violation('API001', location, 'error response does not declare `ok`', ENVELOPE_SUGGESTION)
    );
  } else if (!isConst(resolveSchema(properties['ok'], doc), false)) {
    out.push(
      violation(
        'API001',
        location,
        'error response `ok` is not the constant false',
        ENVELOPE_SUGGESTION
      )
    );
  }
  if (!('error' in properties)) {
    out.push(
      violation('API001', location, 'error response does not declare `error`', ENVELOPE_SUGGESTION)
    );
  }
  if ('data' in properties) {
    out.push(violation('API001', location, 'error response declares `data`', ENVELOPE_SUGGESTION));
  }
  return out;
}

export function ruleEnvelope(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    for (const { status, response } of responsesOf(op)) {
      if (!isHttpStatus(status) || status === '204') continue;
      const properties = propertiesOf(responseSchema(response, doc));
      if (!properties) continue;
      if (isSuccessStatus(status)) out.push(...checkSuccessEnvelope(op, status, properties, doc));
      else if (isErrorStatus(status)) out.push(...checkErrorEnvelope(op, status, properties, doc));
    }
  }
  return out;
}

export function ruleStatusCodes(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    for (const { status, response } of responsesOf(op)) {
      if (status === '201' && !hasHeader(response, 'Location')) {
        out.push(
          violation(
            'API002',
            `${op.location} 201`,
            '201 Created does not declare a Location header',
            'Add `headers.Location` (schema type string) to the 201 response.'
          )
        );
      }
      if (
        status === '204' &&
        isRecord(response['content']) &&
        Object.keys(response['content']).length > 0
      ) {
        out.push(
          violation(
            'API002',
            `${op.location} 204`,
            '204 No Content declares a response body',
            'Remove `content` from the 204 response; a 204 must carry no body.'
          )
        );
      }
    }
  }
  return out;
}

const CODE_ENUM_SUGGESTION =
  'Declare `error.code` as `{type: string, enum: [SCREAMING_SNAKE_CASES...]}` so clients can branch on a stable code.';

export function ruleErrorCodes(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    for (const { status, response } of responsesOf(op)) {
      if (!isErrorStatus(status)) continue;
      const error = resolveSchema(propertiesOf(responseSchema(response, doc))?.['error'], doc);
      const errorProperties = propertiesOf(error);
      if (!errorProperties || !('code' in errorProperties)) continue;
      const location = `${op.location} ${status}`;
      const codeSchema = resolveSchema(errorProperties['code'], doc);
      const values = isRecord(codeSchema) ? codeSchema['enum'] : undefined;
      if (!Array.isArray(values) || values.length === 0) {
        out.push(
          violation('API003', location, 'error.code is not a fixed enum', CODE_ENUM_SUGGESTION)
        );
        continue;
      }
      const stable = values.every(
        (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]*$/.test(value)
      );
      if (!stable) {
        out.push(
          violation(
            'API003',
            location,
            'error.code enum contains a non SCREAMING_SNAKE_CASE value',
            CODE_ENUM_SUGGESTION
          )
        );
      }
    }
  }
  return out;
}
