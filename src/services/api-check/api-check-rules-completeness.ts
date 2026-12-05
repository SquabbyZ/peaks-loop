/**
 * Completeness rules: API008, API009, API010.
 *
 * Split from `api-check-rules-response.ts` to stay under the file-size cap. The
 * three rules are independent of API001–API003; they only need the operation
 * list and the response headers/schemas.
 */

import {
  collectOperations,
  hasHeader,
  isErrorStatus,
  isSuccessStatus,
  requestSchema,
  responseSchema,
  responsesOf,
  type ApiOperation
} from './api-check-schema.js';
import { violation, type ApiCheckViolation } from './api-check-types.js';

function operationIdViolation(op: ApiOperation): ApiCheckViolation | null {
  const operationId = op.operation['operationId'];
  if (typeof operationId === 'string' && operationId.trim() !== '') return null;
  return violation(
    'API008',
    op.location,
    'operation has no operationId',
    'Add a stable `operationId` so generated clients and tests can name the operation.'
  );
}

function requestSchemaViolation(
  op: ApiOperation,
  doc: Record<string, unknown>
): ApiCheckViolation | null {
  if (!['post', 'put', 'patch'].includes(op.method) || requestSchema(op, doc) !== undefined)
    return null;
  return violation(
    'API008',
    op.location,
    'operation declares no JSON request schema',
    'Add a `requestBody` with `content.application/json.schema`.'
  );
}

function responseSchemaViolations(
  op: ApiOperation,
  doc: Record<string, unknown>
): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const responses = responsesOf(op);
  const hasSuccessSchema = responses.some(
    ({ status, response }) =>
      isSuccessStatus(status) && status !== '204' && responseSchema(response, doc) !== undefined
  );
  const hasNoContentSuccess = responses.some(({ status }) => status === '204');
  if (!hasSuccessSchema && !hasNoContentSuccess) {
    out.push(
      violation(
        'API008',
        op.location,
        'operation declares no success response with a schema',
        'Add a 2xx response with a JSON schema (or a 204 when the operation returns no body).'
      )
    );
  }
  const hasErrorSchema = responses.some(
    ({ status, response }) => isErrorStatus(status) && responseSchema(response, doc) !== undefined
  );
  if (!hasErrorSchema) {
    out.push(
      violation(
        'API008',
        op.location,
        'operation declares no error response with a schema',
        'Add at least one 4xx/5xx response with a JSON error schema.'
      )
    );
  }
  return out;
}

export function ruleEndpointCompleteness(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    const head = [operationIdViolation(op), requestSchemaViolation(op, doc)];
    for (const entry of head) if (entry !== null) out.push(entry);
    out.push(...responseSchemaViolations(op, doc));
  }
  return out;
}

export function ruleRetryAfter(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    for (const { status, response } of responsesOf(op)) {
      if (status !== '429') continue;
      if (!hasHeader(response, 'Retry-After')) {
        out.push(
          violation(
            'API009',
            `${op.location} 429`,
            '429 response does not declare a Retry-After header',
            'Add `headers.Retry-After` to the 429 response so clients know when to retry.'
          )
        );
      }
    }
  }
  return out;
}

export function ruleDeprecation(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    if (op.operation['deprecated'] !== true) continue;
    for (const { status, response } of responsesOf(op)) {
      if (!isSuccessStatus(status)) continue;
      const missing = ['Deprecation', 'Sunset'].filter((name) => !hasHeader(response, name));
      if (missing.length === 0) continue;
      out.push(
        violation(
          'API010',
          `${op.location} ${status}`,
          `deprecated operation does not declare ${missing.join(' and ')} response header(s)`,
          'Add `Deprecation` and `Sunset` headers to every successful response of a deprecated operation.'
        )
      );
    }
  }
  return out;
}
