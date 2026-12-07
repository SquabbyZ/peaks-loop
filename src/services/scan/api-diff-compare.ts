// src/services/scan/api-diff-compare.ts
//
// The field- and endpoint-level diff for `peaks scan api-diff`, plus the note
// that explains an unpaired document. Split out of `api-diff-service.ts`, which
// re-exports nothing of this module — these helpers are internal to the diff.

import { normalizeType } from './api-diff-openapi.js';
import { normalizeEndpointPath } from './api-diff-recorded.js';
import {
  ABSENT,
  type DocOperation,
  type EndpointEntry,
  type FieldEntry,
  type RecordedEndpoint,
  type RecordedInterface
} from './api-diff-types.js';

const MAX_LISTED = 20;

/** Bounded comma list for a note. Notes are read by humans, so they must not be unbounded. */
export function summarizeList(items: readonly string[]): string {
  if (items.length === 0) return '(none)';
  if (items.length <= MAX_LISTED) return items.join(', ');
  return `${items.slice(0, MAX_LISTED).join(', ')}, +${items.length - MAX_LISTED} more`;
}

/** `GET /api/users/{id} response.200`, the unit a note has to be able to name. */
export function locationLabel(operation: DocOperation, location: string): string {
  return `${operation.method.toUpperCase()} ${operation.path} ${location}`;
}

// The state one document location's comparison threads through its three
// passes. Grouped so each pass stays a small function with one argument.
type CompareContext = {
  operation: DocOperation;
  location: string;
  docFields: Map<string, string>;
  recordedNormalized: Map<string, string>;
  out: FieldEntry[];
  docOnly: string[];
  recordedOnly: string[];
  consumedDoc: Set<string>;
  consumedRecorded: Set<string>;
};

// Pass 1 — same name on both sides; collect the one-sided document fields.
function emitChangedTypes(ctx: CompareContext): void {
  for (const [name, type] of ctx.docFields) {
    const before = ctx.recordedNormalized.get(name);
    if (before === undefined) {
      ctx.docOnly.push(name);
      continue;
    }
    ctx.consumedDoc.add(name);
    ctx.consumedRecorded.add(name);
    const after = normalizeType(type);
    if (before !== after) {
      ctx.out.push({
        confidence: 'exact',
        kind: 'changed',
        via: 'type-changed',
        method: ctx.operation.method,
        path: ctx.operation.path,
        location: ctx.location,
        before: { field: name, type: before },
        after: { field: name, type: after }
      });
    }
  }
}

// Pass 2 — rename pairing for the leftovers, and ONLY when the type is
// identical and each side offers exactly one such candidate. Ambiguity is
// left alone: a guessed pairing is invisible, an unpaired field is not.
function emitRenamedFields(ctx: CompareContext): void {
  for (const docName of ctx.docOnly) {
    const docType = normalizeType(ctx.docFields.get(docName) ?? '');
    const docCandidates = ctx.docOnly.filter(
      (other) => normalizeType(ctx.docFields.get(other) ?? '') === docType
    );
    const recordedCandidates = ctx.recordedOnly.filter(
      (other) => ctx.recordedNormalized.get(other) === docType
    );
    if (docCandidates.length !== 1 || recordedCandidates.length !== 1) continue;
    const recordedName = recordedCandidates[0] ?? '';
    ctx.consumedDoc.add(docName);
    ctx.consumedRecorded.add(recordedName);
    ctx.out.push({
      confidence: 'exact',
      kind: 'changed',
      via: 'renamed',
      method: ctx.operation.method,
      path: ctx.operation.path,
      location: ctx.location,
      before: { field: recordedName, type: docType },
      after: { field: docName, type: docType }
    });
  }
}

// Pass 3 — genuine one-sided fields are change sites, not silence.
function emitOneSidedFields(ctx: CompareContext): void {
  for (const docName of ctx.docOnly) {
    if (ctx.consumedDoc.has(docName)) continue;
    ctx.consumedDoc.add(docName);
    ctx.out.push({
      confidence: 'exact',
      kind: 'changed',
      via: 'added-in-document',
      method: ctx.operation.method,
      path: ctx.operation.path,
      location: ctx.location,
      before: { field: docName, type: ABSENT },
      after: { field: docName, type: normalizeType(ctx.docFields.get(docName) ?? '') }
    });
  }
  for (const recordedName of ctx.recordedOnly) {
    if (ctx.consumedRecorded.has(recordedName)) continue;
    ctx.consumedRecorded.add(recordedName);
    ctx.out.push({
      confidence: 'exact',
      kind: 'changed',
      via: 'removed-from-document',
      method: ctx.operation.method,
      path: ctx.operation.path,
      location: ctx.location,
      before: { field: recordedName, type: ctx.recordedNormalized.get(recordedName) ?? '' },
      after: { field: recordedName, type: ABSENT }
    });
  }
}

/**
 * Diffs ONE document location against ONE recorded interface.
 *
 * No state is shared between calls: an interface is only ever compared against
 * locations of its own role, so a member consumed at a response location can no
 * longer hide a request field (or vice versa).
 */
export function compareLocation(
  operation: DocOperation,
  location: string,
  members: Map<string, string>,
  out: FieldEntry[]
): void {
  const recordedNormalized = new Map<string, string>();
  for (const [name, type] of members) recordedNormalized.set(name, normalizeType(type));

  const ctx: CompareContext = {
    operation,
    location,
    // The caller iterates the operation's own locations, so the entry exists;
    // the fallback only keeps the lookup total.
    docFields: operation.locations.get(location) ?? new Map<string, string>(),
    recordedNormalized,
    out,
    docOnly: [],
    recordedOnly: [],
    consumedDoc: new Set<string>(),
    consumedRecorded: new Set<string>()
  };

  emitChangedTypes(ctx);
  for (const name of recordedNormalized.keys()) {
    if (!ctx.docFields.has(name)) ctx.recordedOnly.push(name);
  }
  emitRenamedFields(ctx);
  emitOneSidedFields(ctx);
}

/** Endpoint-level diff. Both sides parsed; `{id}` and `:id` are normalised to one spelling first. */
export function diffEndpoints(
  operations: readonly DocOperation[],
  recorded: readonly RecordedEndpoint[]
): EndpointEntry[] {
  const endpoints: EndpointEntry[] = [];
  if (recorded.length === 0) return endpoints;
  const key = (method: string, path: string): string => `${method} ${normalizeEndpointPath(path)}`;
  const recordedKeys = new Set(recorded.map((entry) => key(entry.method, entry.path)));
  const documentKeys = new Set<string>();
  for (const operation of operations) {
    const current = key(operation.method, operation.path);
    documentKeys.add(current);
    if (!recordedKeys.has(current)) {
      endpoints.push({
        confidence: 'exact',
        kind: 'added',
        method: operation.method,
        path: operation.path
      });
    }
  }
  for (const entry of recorded) {
    if (!documentKeys.has(key(entry.method, entry.path))) {
      endpoints.push({
        confidence: 'exact',
        kind: 'removed',
        method: entry.method,
        path: entry.path
      });
    }
  }
  return endpoints;
}

/**
 * Why nothing paired, what the convention actually is, and which link is
 * missing — said with THIS document's own names so the fix is mechanical.
 * Deliberately no path-based or fuzzy fallback: a confident wrong pairing is
 * worse than an honest non-pairing, and the Exact label rests on that.
 */
export function unpairedNote(
  operations: readonly DocOperation[],
  interfaces: readonly RecordedInterface[]
): string {
  const operationIds = [
    ...new Set(
      operations
        .map((operation) => operation.operationId)
        .filter((id): id is string => id !== undefined)
    )
  ];
  const exampleId = operationIds[0];
  const convention =
    exampleId === undefined
      ? 'this document declares no `operationId`, so the pairing key falls back to `<method><path>`'
      : `operationId \`${exampleId}\` would pair with an interface named \`${exampleId.charAt(0).toUpperCase()}${exampleId.slice(1)}Response\``;
  return (
    `0 of ${interfaces.length} recorded interface(s) paired with a document operation, so no field-level exact diff was produced. ` +
    `Pairing is name-only — lowercased, punctuation stripped, one trailing Response/Request/Dto/Payload/Body removed — so ${convention}. ` +
    `Document operationIds: ${summarizeList(operationIds)}. ` +
    `Unpaired interfaces: ${summarizeList(interfaces.map((iface) => iface.name))}. ` +
    'Rename one side so the two names match; this command will not guess a pairing.'
  );
}
