/**
 * S1 / rid=api-diff-report — OpenAPI 3.x parsing for `peaks scan api-diff`.
 *
 * `.json` via `JSON.parse`; `.yaml` / `.yml` via the `yaml` runtime dependency.
 * A document that is not OpenAPI 3.x, or that declares no operations, raises
 * `ApiDiffInputError` — the command must never print an empty-but-successful
 * diff.
 *
 * THE SAME INVERTED COMPLETENESS RULE THE RECORDED SIDE GETS APPLIES HERE
 * (QA final gate): `collectFields` returns a *partial* field set just as easily
 * as a complete one, and the two are indistinguishable downstream. Any schema
 * construct this reader cannot fully account for marks its LOCATION as
 * incomplete, which suppresses every exact line for that location. Partial is
 * never presented as complete.
 */

import {
  ApiDiffInputError,
  HTTP_METHODS,
  isRecord,
  type DocOperation,
  type Method,
  type ParsedDocument
} from './api-diff-types.js';
import {
  collectParameters,
  COMPOSITION_KEYS,
  deref,
  jsonContent,
  loadApiDocument,
  NO_PROPERTIES,
  parametersOf,
  refName,
  SCALAR_TYPES,
  type SchemaRead,
  schemaOf,
  unreadableConstruct,
  UNRESOLVED_REF
} from './api-diff-openapi-schema-read.js';

export { loadApiDocument };

/**
 * Renders an OpenAPI schema as a TypeScript-ish type text. Arrays render as
 * `Array<X>` (not `X[]`) on purpose: `normalizeType` rewrites both sides
 * identically, so a recorded `X[]` and a document `Array<X>` still compare equal.
 *
 * A `$ref` is answered with its referenced NAME and never dereferenced. Checking
 * after `deref()` made `refName` unreachable for every ref inside
 * `MAX_REF_DEPTH`, so a nested `owner: {$ref: User}` was reported as `object`
 * against a recorded `owner: User` — an exact line for a field that did not
 * change. The name is the faithful reading, and it is what a recorded interface
 * writes.
 */
function enumTypeText(values: unknown[]): string {
  return values
    .map((value) => (typeof value === 'string' ? JSON.stringify(value) : String(value)))
    .join(' | ');
}

function compositionTypeText(
  node: Record<string, unknown>,
  doc: Record<string, unknown>,
  depth: number
): string | null {
  const hasComposition = COMPOSITION_KEYS.some(
    (key) => Array.isArray(node[key]) && (node[key] as unknown[]).length > 0
  );
  if (!hasComposition) return null;
  const key = COMPOSITION_KEYS.find((candidate) => Array.isArray(node[candidate]));
  if (key === undefined) return null;
  const variants = node[key] as unknown[];
  const glue = key === 'allOf' ? ' & ' : ' | ';
  return variants.map((variant) => schemaToTypeString(variant, doc, depth + 1)).join(glue);
}

function arrayTypeText(entries: unknown[]): string {
  // OpenAPI 3.1 spells nullability as `type: ['string', 'null']`. The same
  // SCALAR_TYPES mapping must apply here — joining with bare `String(entry)`
  // leaked an unmapped `integer`, which this file's own comment records as a
  // source of false `number -> integer` exact lines.
  return entries
    .map((entry) =>
      typeof entry === 'string' && SCALAR_TYPES[entry] !== undefined
        ? SCALAR_TYPES[entry]
        : String(entry)
    )
    .join(' | ');
}

function scalarTypeText(
  node: Record<string, unknown>,
  doc: Record<string, unknown>,
  depth: number
): string {
  const type = node['type'];
  if (type === 'array') {
    const items = node['items'];
    return `Array<${items === undefined ? 'unknown' : schemaToTypeString(items, doc, depth + 1)}>`;
  }
  if (type === 'object') return 'object';
  if (typeof type === 'string' && SCALAR_TYPES[type] !== undefined) {
    return SCALAR_TYPES[type];
  }
  return 'unknown';
}

function nonEnumBaseType(
  node: Record<string, unknown>,
  doc: Record<string, unknown>,
  depth: number
): string {
  const composition = compositionTypeText(node, doc, depth);
  if (composition !== null) return composition;
  if (Array.isArray(node['type'])) return arrayTypeText(node['type'] as unknown[]);
  return scalarTypeText(node, doc, depth);
}

function schemaToTypeString(schema: unknown, doc: Record<string, unknown>, depth: number): string {
  if (isRecord(schema) && typeof schema['$ref'] === 'string') {
    const named = refName(schema['$ref']);
    return schema['nullable'] === true ? `${named} | null` : named;
  }
  const node = deref(schema, doc, depth);
  if (!node) return 'unknown';

  const nullable = node['nullable'] === true;
  const enumValues = node['enum'];
  const base =
    Array.isArray(enumValues) && enumValues.length > 0
      ? enumTypeText(enumValues)
      : nonEnumBaseType(node, doc, depth);

  return nullable ? `${base} | null` : base;
}

export { schemaToTypeString };

function unwrapArrayTarget(
  node: Record<string, unknown>,
  doc: Record<string, unknown>
): { ok: true; target: Record<string, unknown> } | { ok: false; reason: string } {
  if (node['type'] !== 'array' && node['items'] === undefined) return { ok: true, target: node };
  const items = deref(node['items'], doc, 0);
  if (!items) return { ok: false, reason: 'its array items schema could not be read' };
  if (typeof items['$ref'] === 'string') return { ok: false, reason: UNRESOLVED_REF };
  const itemsIssue = unreadableConstruct(items);
  if (itemsIssue !== null) return { ok: false, reason: itemsIssue };
  return { ok: true, target: items };
}

function requiredKeySet(raw: unknown): Set<string> {
  // Per OpenAPI, OMITTING `required` means every property is optional — which is
  // how `openapi-typescript` renders it (`id?: T`). Treating an absent
  // `required` as "everything is required" produced false
  // `string | undefined -> string` lines against generated recordings.
  return Array.isArray(raw)
    ? new Set(raw.filter((entry): entry is string => typeof entry === 'string'))
    : new Set<string>();
}

function collectFields(schema: unknown, doc: Record<string, unknown>): SchemaRead {
  const fields = new Map<string, string>();
  const node = deref(schema, doc, 0);
  if (!node) return { fields, incompleteReason: 'its schema could not be read' };
  if (typeof node['$ref'] === 'string') return { fields, incompleteReason: UNRESOLVED_REF };

  const rootIssue = unreadableConstruct(node);
  if (rootIssue !== null) return { fields, incompleteReason: rootIssue };

  const unwrapped = unwrapArrayTarget(node, doc);
  if (!unwrapped.ok) return { fields, incompleteReason: unwrapped.reason };
  const target = unwrapped.target;

  const properties = target['properties'];
  // An ABSENT `properties` is not an empty field set: it is a schema this reader
  // cannot produce a field set from at all. Returning `{fields: {}, null}` here
  // dropped the whole location, which is the "empty result treated as a
  // successful one" failure the inverted rule exists to prevent — and dropping
  // a readable `200` also let a `*Response` interface be compared against a
  // surviving `404`, defeating the multi-status guard.
  if (!isRecord(properties)) return { fields, incompleteReason: NO_PROPERTIES };

  const required = requiredKeySet(target['required']);
  for (const [key, propSchema] of Object.entries(properties)) {
    const type = schemaToTypeString(propSchema, doc, 1);
    fields.set(key, required.has(key) ? type : `${type} | undefined`);
  }
  return { fields, incompleteReason: null };
}

export function parseOpenApiDocument(file: string, doc: Record<string, unknown>): ParsedDocument {
  const { version, paths } = validateOpenApiDocument(file, doc);
  const operations = collectOperations(file, version, paths, doc);

  const info = doc['info'];
  const title = isRecord(info) && typeof info['title'] === 'string' ? info['title'] : undefined;
  return title === undefined
    ? { openapi: version, operations }
    : { openapi: version, title, operations };
}

function validateOpenApiDocument(
  file: string,
  doc: Record<string, unknown>
): { version: string; paths: Record<string, unknown> } {
  const version = doc['openapi'];
  if (typeof version !== 'string' || !/^3\.\d+/.test(version.trim())) {
    throw new ApiDiffInputError(
      'NOT_OPENAPI_3',
      `${file} is not an OpenAPI 3.x document (expected a top-level \`openapi: 3.x\` string, found ${
        version === undefined ? 'nothing' : JSON.stringify(version)
      })`
    );
  }
  const paths = doc['paths'];
  if (!isRecord(paths)) {
    throw new ApiDiffInputError(
      'NO_PATHS',
      `${file} declares openapi ${version} but has no \`paths\` object — nothing to diff`
    );
  }
  return { version, paths };
}

function collectOperations(
  file: string,
  version: string,
  paths: Record<string, unknown>,
  doc: Record<string, unknown>
): DocOperation[] {
  const operations: DocOperation[] = [];
  for (const [path, pathItemRaw] of Object.entries(paths)) {
    const pathItem = deref(pathItemRaw, doc, 0);
    if (!pathItem) continue;
    for (const method of HTTP_METHODS) {
      const opRaw = pathItem[method];
      if (!isRecord(opRaw)) continue;
      operations.push(buildOperation(path, method, opRaw, { pathItem, doc }));
    }
  }

  if (operations.length === 0) {
    throw new ApiDiffInputError(
      'NO_OPERATIONS',
      `${file} is an OpenAPI ${version} document but declares no operations — refusing to print an empty diff`
    );
  }
  return operations;
}

function buildOperation(
  path: string,
  method: Method,
  opRaw: Record<string, unknown>,
  { pathItem, doc }: { pathItem: Record<string, unknown>; doc: Record<string, unknown> }
): DocOperation {
  const locations = new Map<string, Map<string, string>>();
  const locationIssues = new Map<string, string>();
  const record = (location: string, read: SchemaRead): void => {
    if (read.fields.size === 0 && read.incompleteReason === null) return;
    locations.set(location, read.fields);
    if (read.incompleteReason !== null) locationIssues.set(location, read.incompleteReason);
  };

  const shared = parametersOf(pathItem);
  const own = parametersOf(opRaw);
  collectParameters([...shared, ...own], locations);

  const requestBody = opRaw['requestBody'];
  const bodySchema = schemaOf(
    jsonContent(isRecord(requestBody) ? requestBody['content'] : undefined)
  );
  if (bodySchema !== undefined) record('request', collectFields(bodySchema, doc));

  const responses = opRaw['responses'];
  if (isRecord(responses)) {
    for (const [status, responseRaw] of Object.entries(responses)) {
      if (!isRecord(responseRaw)) continue;
      const responseSchema = schemaOf(jsonContent(responseRaw['content']));
      if (responseSchema === undefined) continue;
      record(`response.${status}`, collectFields(responseSchema, doc));
    }
  }

  const operationId = typeof opRaw['operationId'] === 'string' ? opRaw['operationId'] : undefined;
  return operationId === undefined
    ? { method, path, locations, locationIssues }
    : { method, path, operationId, locations, locationIssues };
}

export { normalizeType } from './api-diff-openapi-normalize.js';
