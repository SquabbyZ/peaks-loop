/**
 * Read-only helpers over a parsed OpenAPI document.
 *
 * Everything here answers "which schemas does this rule have to look at?" and
 * nothing here decides a rule. Keeping the traversal in one place is what stops
 * two rules from disagreeing about, say, whether a `$ref` counts as a schema.
 */

import { HTTP_METHODS, isRecord } from '../scan/api-diff-types.js';
import { deref, jsonContent, schemaOf } from '../scan/api-diff-openapi-schema-read.js';
import { ApiCheckInputError } from './api-check-types.js';

/**
 * Hard cap on schema nesting. A deeper document is refused as unevaluable
 * (exit 2) instead of being walked: deep recursion costs stack, and a hostile
 * or generated document must never take the process down before it can refuse.
 */
export const MAX_SCHEMA_DEPTH = 200;

export type ApiOperation = {
  method: string;
  path: string;
  /** `"METHOD path"` — the human/JSON document location every rule reports. */
  location: string;
  operation: Record<string, unknown>;
  pathItem: Record<string, unknown>;
};

export type NamedResponse = { status: string; response: Record<string, unknown> };

export type SchemaRoot = { label: string; schema: unknown };

export function collectOperations(doc: Record<string, unknown>): ApiOperation[] {
  const paths = doc['paths'];
  if (!isRecord(paths)) return [];
  const operations: ApiOperation[] = [];
  for (const [path, rawItem] of Object.entries(paths)) {
    const pathItem = deref(rawItem, doc, 0);
    if (!pathItem) continue;
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!isRecord(operation)) continue;
      operations.push({
        method,
        path,
        location: `${method.toUpperCase()} ${path}`,
        operation,
        pathItem
      });
    }
  }
  return operations;
}

export function responsesOf(op: ApiOperation): NamedResponse[] {
  const responses = op.operation['responses'];
  if (!isRecord(responses)) return [];
  const out: NamedResponse[] = [];
  for (const [status, response] of Object.entries(responses)) {
    if (isRecord(response)) out.push({ status, response });
  }
  return out;
}

export function isHttpStatus(status: string): boolean {
  return /^[1-5]\d{2}$/.test(status);
}

export function isSuccessStatus(status: string): boolean {
  return /^2\d{2}$/.test(status);
}

export function isErrorStatus(status: string): boolean {
  return /^[45]\d{2}$/.test(status);
}

/** Resolves a `$ref` chain at the document root; null when the node is not readable. */
export function resolveSchema(schema: unknown, doc: Record<string, unknown>): unknown {
  if (schema === undefined) return undefined;
  return deref(schema, doc, 0);
}

/** The JSON body schema of a response object, `$ref` resolved, or undefined. */
export function responseSchema(
  response: Record<string, unknown>,
  doc: Record<string, unknown>
): unknown {
  return resolveSchema(schemaOf(jsonContent(response['content'])), doc);
}

/** The JSON request-body schema of an operation, `$ref` resolved, or undefined. */
export function requestSchema(op: ApiOperation, doc: Record<string, unknown>): unknown {
  const body = op.operation['requestBody'];
  if (!isRecord(body)) return undefined;
  return resolveSchema(schemaOf(jsonContent(body['content'])), doc);
}

export function hasJsonBody(response: Record<string, unknown>): boolean {
  const content = response['content'];
  return isRecord(content) && Object.keys(content).length > 0;
}

function responseHeaders(response: Record<string, unknown>): Record<string, unknown> | null {
  const headers = response['headers'];
  return isRecord(headers) ? headers : null;
}

/** Header names are case-insensitive per HTTP; compare lower-cased. */
export function hasHeader(response: Record<string, unknown>, name: string): boolean {
  const headers = responseHeaders(response);
  if (!headers) return false;
  const wanted = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted);
}

export type QueryParameter = { name: string; schema: unknown };

/** Path-item and operation parameters, `$ref` resolved, filtered to `in: query`. */
export function queryParameters(op: ApiOperation, doc: Record<string, unknown>): QueryParameter[] {
  const out: QueryParameter[] = [];
  for (const source of [op.pathItem['parameters'], op.operation['parameters']]) {
    if (!Array.isArray(source)) continue;
    for (const raw of source) {
      const parameter = deref(raw, doc, 0);
      if (!parameter || parameter['in'] !== 'query') continue;
      if (typeof parameter['name'] !== 'string') continue;
      out.push({ name: parameter['name'], schema: parameter['schema'] });
    }
  }
  return out;
}

export function hasHeaderParameter(
  op: ApiOperation,
  doc: Record<string, unknown>,
  name: string
): boolean {
  const wanted = name.toLowerCase();
  for (const source of [op.pathItem['parameters'], op.operation['parameters']]) {
    if (!Array.isArray(source)) continue;
    for (const raw of source) {
      const parameter = deref(raw, doc, 0);
      if (!parameter || parameter['in'] !== 'header') continue;
      if (typeof parameter['name'] === 'string' && parameter['name'].toLowerCase() === wanted) {
        return true;
      }
    }
  }
  return false;
}

export function propertiesOf(node: unknown): Record<string, unknown> | null {
  if (!isRecord(node)) return null;
  const properties = node['properties'];
  return isRecord(properties) ? properties : null;
}

export function isObjectWithProperties(node: unknown): node is Record<string, unknown> {
  return propertiesOf(node) !== null;
}

/** Every response body schema of an operation, paired with a pointer label. */
export function responseSchemaRoots(op: ApiOperation, doc: Record<string, unknown>): SchemaRoot[] {
  const roots: SchemaRoot[] = [];
  for (const { status, response } of responsesOf(op)) {
    const schema = responseSchema(response, doc);
    if (schema !== undefined) roots.push({ label: `response.${status}`, schema });
  }
  return roots;
}

/** Every schema a rule may scan: request bodies, response bodies, and parameter schemas. */
export function requestAndResponseRoots(
  op: ApiOperation,
  doc: Record<string, unknown>
): SchemaRoot[] {
  const roots = responseSchemaRoots(op, doc);
  const body = requestSchema(op, doc);
  if (body !== undefined) roots.push({ label: 'request', schema: body });
  for (const source of [op.pathItem['parameters'], op.operation['parameters']]) {
    if (!Array.isArray(source)) continue;
    for (const raw of source) {
      const parameter = deref(raw, doc, 0);
      if (!isRecord(parameter) || parameter['schema'] === undefined) continue;
      const name = parameter['name'];
      const label = typeof name === 'string' ? name : '?';
      roots.push({ label: `parameter.${label}`, schema: parameter['schema'] });
    }
  }
  return roots;
}

/**
 * Depth-first walk of a schema tree, `$ref`-resolved, with a visited set so a
 * recursive component cannot loop forever. `visit` runs once per unique node.
 */
export function walkSchemaTree(
  root: SchemaRoot,
  doc: Record<string, unknown>,
  visit: (node: Record<string, unknown>, pointer: string) => void
): void {
  const seen = new Set<unknown>();
  const walk = (schema: unknown, pointer: string, depth: number): void => {
    if (depth > MAX_SCHEMA_DEPTH) {
      throw new ApiCheckInputError(
        'SCHEMA_TOO_DEEP',
        `schema nesting exceeds the ${MAX_SCHEMA_DEPTH}-level depth cap at ${pointer}`
      );
    }
    const node = resolveSchema(schema, doc);
    if (!isRecord(node) || seen.has(node)) return;
    seen.add(node);
    visit(node, pointer);

    const properties = propertiesOf(node);
    if (properties) {
      for (const [key, child] of Object.entries(properties)) {
        walk(child, `${pointer}.properties.${key}`, depth + 1);
      }
    }
    if (node['items'] !== undefined) walk(node['items'], `${pointer}.items`, depth + 1);
    if (node['additionalProperties'] !== undefined) {
      walk(node['additionalProperties'], `${pointer}.additionalProperties`, depth + 1);
    }
    for (const key of ['allOf', 'oneOf', 'anyOf'] as const) {
      const variants = node[key];
      if (!Array.isArray(variants)) continue;
      variants.forEach((child, index) => walk(child, `${pointer}.${key}[${index}]`, depth + 1));
    }
  };
  walk(root.schema, root.label, 0);
}
