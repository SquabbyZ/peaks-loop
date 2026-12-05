/**
 * Contract-shaped rules: API004, API005, API006, API007, API011, API012, API013.
 *
 * These rules read every schema a rule can see (request body, response bodies,
 * parameters) and report a location built from the operation plus a schema
 * pointer, so a reader can find the exact node without re-running the checker.
 */

import { isRecord } from '../scan/api-diff-types.js';
import { previewExample } from './api-check-example-preview.js';
import {
  collectOperations,
  hasHeaderParameter,
  isObjectWithProperties,
  isSuccessStatus,
  propertiesOf,
  queryParameters,
  requestAndResponseRoots,
  resolveSchema,
  responseSchema,
  responseSchemaRoots,
  responsesOf,
  walkSchemaTree,
  type ApiOperation
} from './api-check-schema.js';
import { violation, type ApiCheckViolation } from './api-check-types.js';

export function ruleIdempotency(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    if (op.method !== 'post') continue;
    if (hasHeaderParameter(op, doc, 'Idempotency-Key')) continue;
    out.push(
      violation(
        'API004',
        op.location,
        'POST operation does not accept an Idempotency-Key header',
        'Declare an `Idempotency-Key` header parameter so a retried create returns the first response.'
      )
    );
  }
  return out;
}

function listSuccessSchema(
  op: ApiOperation,
  doc: Record<string, unknown>
): Record<string, unknown> | null {
  for (const { status, response } of responsesOf(op)) {
    if (!isSuccessStatus(status) || status === '204') continue;
    const properties = propertiesOf(responseSchema(response, doc));
    if (properties) return properties;
  }
  return null;
}

function isListDataSchema(data: unknown): boolean {
  return isRecord(data) && (data['type'] === 'array' || data['items'] !== undefined);
}

function limitCapViolation(
  op: ApiOperation,
  doc: Record<string, unknown>
): ApiCheckViolation | null {
  const limit = queryParameters(op, doc).find((parameter) => parameter.name === 'limit');
  const limitSchema = limit ? resolveSchema(limit.schema, doc) : undefined;
  if (limit && isRecord(limitSchema) && typeof limitSchema['maximum'] === 'number') return null;
  return violation(
    'API005',
    op.location,
    'list endpoint does not cap its `limit` query parameter',
    'Declare `limit` with a numeric `maximum` so the page size is capped — never an unbounded limit.'
  );
}

function cursorViolation(op: ApiOperation, doc: Record<string, unknown>): ApiCheckViolation | null {
  const hasCursor = queryParameters(op, doc).some((parameter) => parameter.name === 'cursor');
  if (hasCursor) return null;
  return violation(
    'API005',
    op.location,
    'list endpoint does not declare a `cursor` query parameter',
    'Switch the list to opaque cursor pagination with a `cursor` query parameter.'
  );
}

function metaViolation(
  op: ApiOperation,
  properties: Record<string, unknown>,
  doc: Record<string, unknown>
): ApiCheckViolation | null {
  const metaProperties = propertiesOf(resolveSchema(properties['meta'], doc));
  if (metaProperties && 'nextCursor' in metaProperties && 'hasMore' in metaProperties) return null;
  return violation(
    'API005',
    op.location,
    'paginated response `meta` does not declare both nextCursor and hasMore',
    'Add `meta.nextCursor` and `meta.hasMore` to the list response envelope.'
  );
}

export function rulePagination(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  for (const op of collectOperations(doc)) {
    if (op.method !== 'get') continue;
    const properties = listSuccessSchema(op, doc);
    if (!properties || !isListDataSchema(resolveSchema(properties['data'], doc))) continue;
    const found = [
      limitCapViolation(op, doc),
      cursorViolation(op, doc),
      metaViolation(op, properties, doc)
    ];
    for (const entry of found) {
      if (entry !== null) out.push(entry);
    }
  }
  return out;
}

export function ruleVersionedPaths(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const seen = new Set<string>();
  for (const op of collectOperations(doc)) {
    if (seen.has(op.path)) continue;
    seen.add(op.path);
    if (/^\/v\d+(?:\/|$)/.test(op.path)) continue;
    out.push(
      violation(
        'API006',
        op.location,
        `path has no major version segment (got ${op.path})`,
        'Prefix the path with a major version such as `/v1/`.'
      )
    );
  }
  return out;
}

export function ruleAdditionalProperties(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const reported = new Set<string>();
  for (const op of collectOperations(doc)) {
    for (const root of requestAndResponseRoots(op, doc)) {
      walkSchemaTree(root, doc, (node, pointer) => {
        if (!isObjectWithProperties(node)) return;
        if (node['additionalProperties'] === false) return;
        const location = `${op.location} (${pointer})`;
        if (reported.has(location)) return;
        reported.add(location);
        out.push(
          violation(
            'API007',
            location,
            'object schema does not set additionalProperties: false',
            'Add `additionalProperties: false` to every object schema so an undeclared field is rejected.'
          )
        );
      });
    }
  }
  return out;
}

const SECRET_PROPERTY =
  /^(password|passwd|secret|clientsecret|client_secret|apikey|api_key|privatekey|private_key|cardnumber|card_number|cvv|ssn|socialsecuritynumber)$/i;

export function ruleNoSecrets(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const reported = new Set<string>();
  for (const op of collectOperations(doc)) {
    for (const root of responseSchemaRoots(op, doc)) {
      walkSchemaTree(root, doc, (node, pointer) => {
        const properties = propertiesOf(node);
        if (!properties) return;
        for (const key of Object.keys(properties)) {
          if (!SECRET_PROPERTY.test(key)) continue;
          const location = `${op.location} (${pointer}.properties.${key})`;
          if (reported.has(location)) continue;
          reported.add(location);
          out.push(
            violation(
              'API011',
              location,
              `response schema declares secret-like field \`${key}\``,
              'Remove secret and credential fields from response schemas; return a reference or a one-time secret out of band.'
            )
          );
        }
      });
    }
  }
  return out;
}

const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/;

function isTimestampName(name: string): boolean {
  return (
    /(?:At|_at|Time|_time|Timestamp|_timestamp)$/.test(name) || /^(timestamp|time)$/i.test(name)
  );
}

function schemaExamples(node: Record<string, unknown>): unknown[] {
  const examples: unknown[] = [];
  if (node['example'] !== undefined) examples.push(node['example']);
  const declared = node['examples'];
  if (Array.isArray(declared)) {
    for (const example of declared as unknown[]) examples.push(example);
  }
  if (node['default'] !== undefined) examples.push(node['default']);
  return examples;
}

function timestampProblems(propSchema: unknown, doc: Record<string, unknown>): string[] {
  const node = resolveSchema(propSchema, doc);
  if (!isRecord(node)) return [];
  const type = node['type'];
  const isString = type === 'string' || (Array.isArray(type) && type.includes('string'));
  const problems: string[] = [];
  if (!isString) {
    problems.push(`type is ${JSON.stringify(type)}, not "string"`);
  } else if (node['format'] !== 'date-time') {
    problems.push('missing `format: date-time`');
  }
  for (const example of schemaExamples(node)) {
    if (typeof example === 'string' && !ISO_8601_UTC.test(example)) {
      problems.push(`example ${previewExample(example)} is not ISO 8601 UTC`);
    }
  }
  return problems;
}

export function ruleTimestamps(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const reported = new Set<string>();
  for (const op of collectOperations(doc)) {
    for (const root of requestAndResponseRoots(op, doc)) {
      walkSchemaTree(root, doc, (node, pointer) => {
        const properties = propertiesOf(node);
        if (!properties) return;
        for (const [key, propSchema] of Object.entries(properties)) {
          if (!isTimestampName(key)) continue;
          const problems = timestampProblems(propSchema, doc);
          if (problems.length === 0) continue;
          const location = `${op.location} (${pointer}.properties.${key})`;
          if (reported.has(location)) continue;
          reported.add(location);
          out.push(
            violation(
              'API012',
              location,
              `timestamp field \`${key}\` is not ISO 8601 UTC: ${problems.join('; ')}`,
              'Declare timestamps as `{type: string, format: date-time}` with UTC examples ending in `Z`.'
            )
          );
        }
      });
    }
  }
  return out;
}

const MONEY_NAME = /(amount|price|cost|fee|balance|total)(_?cents?)?$/i;

export function ruleMoney(doc: Record<string, unknown>): ApiCheckViolation[] {
  const out: ApiCheckViolation[] = [];
  const reported = new Set<string>();
  for (const op of collectOperations(doc)) {
    for (const root of requestAndResponseRoots(op, doc)) {
      walkSchemaTree(root, doc, (node, pointer) => {
        const properties = propertiesOf(node);
        if (!properties) return;
        for (const [key, propSchema] of Object.entries(properties)) {
          if (!MONEY_NAME.test(key)) continue;
          const schema = resolveSchema(propSchema, doc);
          const type = isRecord(schema) ? schema['type'] : undefined;
          const isInteger = type === 'integer' || (Array.isArray(type) && type.includes('integer'));
          if (isInteger) continue;
          const location = `${op.location} (${pointer}.properties.${key})`;
          if (reported.has(location)) continue;
          reported.add(location);
          out.push(
            violation(
              'API013',
              location,
              `money field \`${key}\` is not an integer minor unit (got ${JSON.stringify(type)})`,
              'Store money as an integer count of the minor unit (`type: integer`), never as a float.'
            )
          );
        }
      });
    }
  }
  return out;
}
