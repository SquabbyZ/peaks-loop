/**
 * Document resolution and loading for `peaks api check`.
 *
 * Reuses the `peaks scan api-diff` parser: `readApiDocumentObject` is the same
 * read/parse path the diff command uses, and `parseOpenApiDocument` is the same
 * validator that refuses a non-OpenAPI-3.x shape or an empty `paths`. Every read
 * failure becomes `API_CHECK_UNEVALUABLE` — it never becomes a clean report.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ApiDiffInputError, toDisplayPath, type ParsedDocument } from '../scan/api-diff-types.js';
import { parseOpenApiDocument } from '../scan/api-diff-openapi.js';
import { readApiDocumentObject } from '../scan/api-diff-openapi-schema-read.js';
import { ApiCheckInputError } from './api-check-types.js';

/**
 * 10 MiB: the largest OpenAPI document `peaks api check` will load. The cap is
 * applied HERE, not in the shared scanner reader, so `scan api-diff` keeps its
 * preserved uncapped behaviour.
 */
// eslint-disable-next-line no-magic-numbers -- a byte cap, not a policy number
export const MAX_API_DOCUMENT_BYTES = 10 * 1024 * 1024;

const DOCUMENT_BASENAMES = ['openapi', 'swagger'] as const;
const DOCUMENT_EXTENSIONS = ['json', 'yaml', 'yml'] as const;
/**
 * The documented discovery order. Prefixes are tried in this order; a match in
 * any of them is a candidate, so a root document plus a documentation copy
 * under a docs directory is ambiguous (exit 2) rather than "first one wins".
 */
const DISCOVERY_PREFIXES = [
  '',
  'docs',
  'api',
  'openapi',
  'spec',
  'docs/api',
  // A common monorepo layout: the published contract lives in the contracts
  // package rather than at the root. It is a prefix, so a root document plus
  // this one stays ambiguous (exit 2) — discovery never silently picks one.
  'packages/contracts'
] as const;
const WALK_MAX_DEPTH = 4;
/**
 * Directories whose OpenAPI-looking filenames are NOT contracts. A database
 * or data migration folder can legitimately contain an `openapi*.yaml` copy
 * (fixtures, snapshots), and treating it as a discoverable contract made the
 * real document ambiguous. The walk does not descend into these directories.
 */
const WALK_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  'build',
  '.next',
  'migrations'
]);

function isDocumentName(name: string): boolean {
  const lower = name.toLowerCase();
  return /^openapi[^/]*\.(json|yaml|yml)$/.test(lower) || /\.openapi\.(json|yaml|yml)$/.test(lower);
}

function addCandidate(found: string[], seen: Set<string>, candidate: string): void {
  if (!existsSync(candidate) || !statSync(candidate).isFile()) return;
  const absolute = resolve(candidate);
  if (seen.has(absolute)) return;
  seen.add(absolute);
  found.push(absolute);
}

function walkForDocuments(
  current: string,
  depth: number,
  found: string[],
  seen: Set<string>
): void {
  if (depth > WALK_MAX_DEPTH) return;
  let entries;
  try {
    entries = readdirSync(current, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (WALK_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walkForDocuments(join(current, entry.name), depth + 1, found, seen);
      continue;
    }
    if (entry.isFile() && isDocumentName(entry.name)) {
      addCandidate(found, seen, join(current, entry.name));
    }
  }
}

/** All discoverable OpenAPI documents, in the documented order. */
export function discoverApiDocuments(projectRoot: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const prefix of DISCOVERY_PREFIXES) {
    for (const base of DOCUMENT_BASENAMES) {
      for (const extension of DOCUMENT_EXTENSIONS) {
        addCandidate(found, seen, join(projectRoot, prefix, `${base}.${extension}`));
      }
    }
  }
  if (found.length === 0) walkForDocuments(projectRoot, 0, found, seen);
  return found;
}

/**
 * The path the check should read: the explicit argument wins, otherwise the one
 * discoverable document. A missing or ambiguous set is unevaluable, not empty.
 */
export function resolveApiCheckDocument(options: {
  projectRoot: string;
  docPath?: string | undefined;
}): string {
  const explicit = options.docPath?.trim();
  if (explicit !== undefined && explicit !== '') {
    const absolute = resolve(explicit);
    if (!existsSync(absolute)) {
      throw new ApiCheckInputError(
        'DOCUMENT_NOT_FOUND',
        `OpenAPI document not found: ${explicit}`,
        []
      );
    }
    return absolute;
  }
  const candidates = discoverApiDocuments(options.projectRoot);
  if (candidates.length === 0) {
    throw new ApiCheckInputError(
      'NO_DOCUMENT_FOUND',
      `no OpenAPI document found under ${options.projectRoot}`,
      []
    );
  }
  if (candidates.length > 1) {
    const display = candidates.map((candidate) => toDisplayPath(options.projectRoot, candidate));
    throw new ApiCheckInputError(
      'AMBIGUOUS_DOCUMENTS',
      `found ${candidates.length} OpenAPI documents; name one explicitly: ${display.join(', ')}`,
      display
    );
  }
  const [only] = candidates;
  if (only === undefined) {
    throw new ApiCheckInputError(
      'NO_DOCUMENT_FOUND',
      `no OpenAPI document found under ${options.projectRoot}`,
      []
    );
  }
  return only;
}

export type LoadedApiDocument = {
  doc: Record<string, unknown>;
  parsed: ParsedDocument;
};

export function loadCheckedDocument(file: string): LoadedApiDocument {
  try {
    const doc = readApiDocumentObject(file, { maxBytes: MAX_API_DOCUMENT_BYTES });
    const parsed = parseOpenApiDocument(file, doc);
    return { doc, parsed };
  } catch (error) {
    if (error instanceof ApiDiffInputError) {
      throw new ApiCheckInputError(error.code, error.message);
    }
    throw error;
  }
}

/**
 * Refuses a document whose parse left any location partially read. A checker
 * must never report a clean verdict from half a field set: the parser already
 * computed "unreadable", so discarding it would turn composition (`allOf`,
 * `oneOf`, `anyOf`) into a silent pass.
 *
 * Shared with the `--diff` path; `action` keeps each caller's message honest
 * ("cannot be checked" vs "cannot be compared").
 */
export function assertFullyReadable(parsed: ParsedDocument, file: string, action: string): void {
  for (const operation of parsed.operations) {
    for (const [location, why] of operation.locationIssues) {
      throw new ApiCheckInputError(
        'INCOMPLETE_SCHEMA_READ',
        `${file} cannot be ${action}: ${operation.method.toUpperCase()} ${operation.path} ${location} — ${why}`
      );
    }
  }
}
