/**
 * `peaks api check --diff <base> <head>` — the compatibility gate (P6).
 *
 * Compares two evaluated OpenAPI 3.x documents and classifies every difference:
 * a BREAKING one fails the command (exit 1) with a stable `DIFF001`–`DIFF009`
 * code, a purely additive one is reported as a compatible change (exit 0). The
 * field-level classification lives in `api-check-diff-fields.ts`.
 *
 * TWO PROPERTIES THIS MODULE GUARANTEES:
 *  1. It never reads a partially parsed document as a complete one. Any
 *     location either side could not fully account for makes the pair
 *     UNEVALUABLE (the CLI exits 2 with `API_CHECK_UNEVALUABLE`) rather than
 *     producing a "no breaking change" verdict from half a field set.
 *  2. It never decides the exit code. The CLI shim owns `process.exitCode`, so
 *     these functions are reusable from tests without a process side effect.
 */

import { toDisplayPath, type DocOperation, type ParsedDocument } from '../scan/api-diff-types.js';
import {
  assertFullyReadable,
  loadCheckedDocument,
  resolveApiCheckDocument
} from './api-check-document.js';
import {
  addedField,
  breaking,
  compatible,
  diffFields,
  pushChange,
  removedField,
  type DiffCollector
} from './api-check-diff-fields.js';
import {
  API_DIFF_RULE_IDS,
  type ApiCheckDocumentInfo,
  type ApiDiffReport
} from './api-check-types.js';

function key(operation: DocOperation): string {
  return `${operation.method.toUpperCase()} ${operation.path}`;
}

function isResponseLocation(location: string): boolean {
  return location.startsWith('response.');
}

function statusOf(location: string): string | null {
  const match = /^response\.([^.]+)$/.exec(location);
  return match?.[1] ?? null;
}

/** A location the head document no longer declares: a removed status is its own
 *  code; a removed request location means each of its fields is removed. */
function removedLocation(
  locationKey: string,
  location: string,
  baseFields: ReadonlyMap<string, string>,
  out: DiffCollector
): void {
  const display = `${locationKey} (${location})`;
  const status = isResponseLocation(location) ? statusOf(location) : null;
  if (status !== null) {
    out.breaking.push(
      breaking('DIFF006', display, null, `status code ${status} was removed from the head document`)
    );
    return;
  }
  for (const field of baseFields.keys()) {
    out.breaking.push(removedField(display, field, false));
  }
}

/** A location only the head document declares: a new status is an additive
 *  error code; a new request location adds fields. */
function addedLocation(
  locationKey: string,
  location: string,
  headFields: ReadonlyMap<string, string>,
  out: DiffCollector
): void {
  const display = `${locationKey} (${location})`;
  if (isResponseLocation(location)) {
    out.compatible.push(
      compatible('new-error-code', display, `new response status ${statusOf(location) ?? location}`)
    );
    return;
  }
  for (const [field, headType] of headFields) {
    pushChange(out, addedField({ location: display, field, headType, isResponse: false }));
  }
}

/** Walks every location of one operation pair. */
function diffLocations(
  locationKey: string,
  base: DocOperation,
  head: DocOperation,
  out: DiffCollector
): void {
  for (const [location, baseFields] of base.locations) {
    const headFields = head.locations.get(location);
    if (headFields === undefined) {
      removedLocation(locationKey, location, baseFields, out);
      continue;
    }
    diffFields({
      location: `${locationKey} (${location})`,
      baseFields,
      headFields,
      isResponse: isResponseLocation(location),
      out
    });
  }
  for (const [location, headFields] of head.locations) {
    if (!base.locations.has(location)) addedLocation(locationKey, location, headFields, out);
  }
}

function diffOperations(
  base: ReadonlyMap<string, DocOperation>,
  head: ReadonlyMap<string, DocOperation>
): DiffCollector {
  const out: DiffCollector = { breaking: [], compatible: [] };
  for (const [locationKey, baseOp] of base) {
    const headOp = head.get(locationKey);
    if (headOp === undefined) {
      out.breaking.push(breaking('DIFF001', locationKey, null, 'endpoint was removed'));
      continue;
    }
    diffLocations(locationKey, baseOp, headOp, out);
  }
  for (const locationKey of head.keys()) {
    if (base.has(locationKey)) continue;
    out.compatible.push(compatible('new-endpoint', locationKey, 'new endpoint'));
  }
  return out;
}

function indexOperations(parsed: ParsedDocument): ReadonlyMap<string, DocOperation> {
  const index = new Map<string, DocOperation>();
  for (const operation of parsed.operations) index.set(key(operation), operation);
  return index;
}

function documentInfo(
  projectRoot: string,
  file: string,
  parsed: ParsedDocument
): ApiCheckDocumentInfo {
  return {
    file: toDisplayPath(projectRoot, file),
    openapi: parsed.openapi,
    title: parsed.title ?? null,
    operationCount: parsed.operations.length
  };
}

export type ApiDiffOptions = {
  projectRoot: string;
  basePath: string;
  headPath: string;
};

export function checkApiDiff(options: ApiDiffOptions): ApiDiffReport {
  // Both documents are resolved and parsed BEFORE any comparison, so one
  // unreadable side can never produce a partial diff.
  const baseFile = resolveApiCheckDocument({
    projectRoot: options.projectRoot,
    docPath: options.basePath
  });
  const baseLoaded = loadCheckedDocument(baseFile);
  const headFile = resolveApiCheckDocument({
    projectRoot: options.projectRoot,
    docPath: options.headPath
  });
  const headLoaded = loadCheckedDocument(headFile);
  assertFullyReadable(baseLoaded.parsed, baseFile, 'compared');
  assertFullyReadable(headLoaded.parsed, headFile, 'compared');
  const diff = diffOperations(
    indexOperations(baseLoaded.parsed),
    indexOperations(headLoaded.parsed)
  );
  return {
    base: documentInfo(options.projectRoot, baseFile, baseLoaded.parsed),
    head: documentInfo(options.projectRoot, headFile, headLoaded.parsed),
    breaking: diff.breaking,
    compatible: diff.compatible,
    rulesEvaluated: [...API_DIFF_RULE_IDS]
  };
}

export function formatApiDiffReport(report: ApiDiffReport): string {
  const lines: string[] = [];
  lines.push(
    `API diff — ${report.base.file} (${report.base.operationCount} op(s)) -> ` +
      `${report.head.file} (${report.head.operationCount} op(s))`
  );
  lines.push(`Rules evaluated: ${report.rulesEvaluated.join(', ')}`);
  lines.push('');
  if (report.breaking.length === 0) {
    lines.push('No breaking changes.');
  } else {
    lines.push(`${report.breaking.length} breaking change(s):`);
    for (const entry of report.breaking) {
      lines.push(`${entry.code}  ${entry.location}`);
      lines.push(`  ${entry.message}`);
      lines.push(`  fix: ${entry.suggestion}`);
    }
    lines.push('');
  }
  if (report.compatible.length > 0) {
    lines.push(`${report.compatible.length} 兼容变更 (compatible change):`);
    for (const entry of report.compatible) {
      lines.push(`  ${entry.location} — ${entry.message}`);
    }
  }
  return lines.join('\n');
}
