// src/services/scan/api-diff-render.ts
//
// The text rendering for `peaks scan api-diff`. Split out of
// `api-diff-service.ts`, which re-exports `formatApiDiffText` so existing
// import sites keep resolving unchanged.

import type { ApiDiffReport, FieldEntry } from './api-diff-types.js';

/** Width of the kind column so ADDED / CHANGED / REMOVED line up. */
const KIND_COLUMN_WIDTH = 9;

function renderFieldLine(entry: FieldEntry): string {
  const beforeRef =
    entry.before.field === entry.after.field
      ? `${entry.location}.${entry.before.field}`
      : `${entry.location}.${entry.before.field} -> ${entry.location}.${entry.after.field}`;
  return `  ${'CHANGED'.padEnd(KIND_COLUMN_WIDTH)} ${entry.method.toUpperCase()} ${entry.path}   ${beforeRef}   ${entry.before.type} -> ${entry.after.type}`;
}

export function formatApiDiffText(report: ApiDiffReport): string {
  const lines: string[] = [];
  // The header names the two parsed sides; the parenthetical fixes the direction
  // of every `before -> after` line, which is otherwise ambiguous.
  lines.push(
    'Exact — document parsed vs recorded interfaces parsed (CHANGED reads recorded -> document)'
  );
  if (report.exact.endpoints.length === 0 && report.exact.fields.length === 0) {
    lines.push('  (no exact differences)');
  }
  for (const entry of report.exact.endpoints) {
    lines.push(
      `  ${(entry.kind === 'added' ? 'ADDED' : 'REMOVED').padEnd(KIND_COLUMN_WIDTH)} ${entry.method.toUpperCase()} ${entry.path}`
    );
  }
  for (const entry of report.exact.fields) lines.push(renderFieldLine(entry));
  for (const note of report.notes) lines.push(`  note: ${note}`);

  lines.push('');
  lines.push('Candidate mentions — name-grep, may OVER- and UNDER-report');
  if (report.candidates.length === 0) {
    lines.push('  (none)');
  }
  for (const mention of report.candidates) {
    const where = mention.hits.map((hit) => `${hit.file}:${hit.line}`).join('   ');
    lines.push(`  ${mention.name}   ${where}`);
  }

  lines.push('');
  lines.push('Not detectable by this command');
  for (const item of report.notDetectable) lines.push(`  - ${item}`);
  return lines.join('\n');
}
