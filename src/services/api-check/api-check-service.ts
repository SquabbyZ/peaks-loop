/**
 * `peaks api check` service: resolve one OpenAPI 3.x document, run API001–
 * API013, and return a report. This module never decides an exit code — the CLI
 * shim owns the process side-effect, so the checker is reusable from tests.
 */

import { toDisplayPath } from '../scan/api-diff-types.js';
import {
  assertFullyReadable,
  loadCheckedDocument,
  resolveApiCheckDocument
} from './api-check-document.js';
import { runApiCheckRules } from './api-check-rules.js';
import { API_CHECK_RULE_IDS, type ApiCheckReport } from './api-check-types.js';

export type ApiCheckOptions = {
  projectRoot: string;
  /** Positional `<doc>` or `--doc`; when absent the document is discovered. */
  docPath?: string | undefined;
};

export function checkApiDocument(options: ApiCheckOptions): ApiCheckReport {
  const file = resolveApiCheckDocument(options);
  const { doc, parsed } = loadCheckedDocument(file);
  assertFullyReadable(parsed, file, 'checked');
  return {
    document: {
      file: toDisplayPath(options.projectRoot, file),
      openapi: parsed.openapi,
      title: parsed.title ?? null,
      operationCount: parsed.operations.length
    },
    violations: runApiCheckRules(doc),
    rulesEvaluated: [...API_CHECK_RULE_IDS]
  };
}

export function formatApiCheckReport(report: ApiCheckReport): string {
  const lines: string[] = [];
  lines.push(
    `API check — ${report.document.file} (OpenAPI ${report.document.openapi}, ${report.document.operationCount} operation(s))`
  );
  lines.push(`Rules evaluated: ${report.rulesEvaluated.join(', ')}`);
  lines.push('');
  if (report.violations.length === 0) {
    lines.push('No violations found.');
    return lines.join('\n');
  }
  lines.push(`${report.violations.length} violation(s):`);
  for (const entry of report.violations) {
    lines.push(`${entry.ruleId}  ${entry.location}`);
    lines.push(`  ${entry.message}`);
    lines.push(`  fix: ${entry.suggestion}`);
  }
  return lines.join('\n');
}
