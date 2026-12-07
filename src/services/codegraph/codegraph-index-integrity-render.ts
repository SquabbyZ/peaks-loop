// src/services/codegraph/codegraph-index-integrity-render.ts
//
// The human-readable detail lines for a gapped index-integrity report. They left
// `codegraph-index-integrity.ts` so the entry point stays under the raw-line
// cap; the tag, finding list and remediation sentence are unchanged.
import type { CodegraphIndexIntegrityReport } from './codegraph-index-integrity-types.js';
import {
  CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE,
  CODEGRAPH_INDEX_STRICT_ENV_VAR,
  CODEGRAPH_REPAIR_INDEX_COMMAND
} from './codegraph-index-integrity-verdict.js';

/** How many offending paths we name per axis on the human path. */
const MAX_REPORTED_PATHS = 10;

/**
 * Human-readable detail lines for a gapped report, grouped by axis so an
 * operator can tell which defect they have (and whether they have both).
 *
 * Returns an empty array for a clean report — the caller decides whether
 * "clean" is worth printing at all.
 *
 * `blocking` is the user's option C switch, and it changes the TAG, not
 * the finding: advisory (the default) prints `[WARN]` and the command
 * exits 0; strict prints `[FAIL]` and the command exits 75. The verdict
 * word is chosen here rather than by the caller so the two channels
 * cannot disagree about the same report.
 *
 * The remediation sentence NAMES the real command (`peaks codegraph
 * repair-index`). Slice-001 deliberately named none, because naming a
 * command that does not exist yet reproduces the exact failure this gate
 * exists to prevent (an operator following a hint into "command not
 * found"). Slice-002 shipped that command, so the obligation recorded in
 * slice-001's design decision 4 is discharged here — and the name is
 * exported as a constant so the renderer, the doctor message and the
 * error envelope cannot drift from the command that is actually
 * registered.
 */
// The headline's finding list. It names only what was MEASURED, so it can never
// present a count no input could have produced — at least one entry is always
// present, because `gap` is the disjunction of these two.
function describeFindings(report: CodegraphIndexIntegrityReport): string {
  const findings: string[] = [];
  if (report.includeGap.length > 0) {
    findings.push(
      `${report.includeGap.length} supported tracked file(s) are not admitted by the config's include globs`
    );
  }
  if (report.deadRows.length > 0) {
    findings.push(`${report.deadRows.length} index row(s) point at files that no longer exist`);
  }

  return findings.join('; ');
}

// The include axis' own note, or `null` when there is nothing honest to say.
//
// Under `include-whitelist` the axis has a count and the headline carries it;
// under `force-include` the axis can never fire, so this note EXISTS to explain
// the silence rather than leave it looking like a measured zero. It is its own
// indented line, not part of the finding list, so it cannot be read as a reason
// the index does not cover the repository.
function includeAxisNoteLines(report: CodegraphIndexIntegrityReport): readonly string[] {
  if (report.admissionModel !== 'force-include') {
    return [];
  }

  return [
    "  include axis: not applicable — this upstream's `include` list can only add files to " +
      'the index, never withhold one'
  ];
}

export function renderCodegraphIndexIntegrityLines(
  report: CodegraphIndexIntegrityReport,
  blocking: boolean
): readonly string[] {
  if (!report.gap) {
    return [];
  }

  const lines: string[] = [
    `${blocking ? '[FAIL]' : '[WARN]'} codegraph index does not cover the repository: ${describeFindings(report)}.`
  ];

  lines.push(...includeAxisNoteLines(report));

  if (report.includeGap.length > 0) {
    lines.push(
      `  include gap: ${report.admittedTrackedCount} of ${report.trackedSourceCount} extractor-supported tracked file(s) are admitted by include`
    );
    for (const filePath of report.includeGap.slice(0, MAX_REPORTED_PATHS)) {
      lines.push(`  not admitted: ${filePath}`);
    }
    if (report.includeGap.length > MAX_REPORTED_PATHS) {
      lines.push(
        `  … and ${report.includeGap.length - MAX_REPORTED_PATHS} more not-admitted file(s)`
      );
    }
  }

  if (report.deadRows.length > 0) {
    lines.push(
      `  stale rows: ${report.deadRows.length} of ${report.indexedFileCount} indexed file(s) are gone from disk`
    );
    for (const filePath of report.deadRows.slice(0, MAX_REPORTED_PATHS)) {
      lines.push(`  stale: ${filePath}`);
    }
    if (report.deadRows.length > MAX_REPORTED_PATHS) {
      lines.push(`  … and ${report.deadRows.length - MAX_REPORTED_PATHS} more stale row(s)`);
    }
  }

  if (!blocking) {
    lines.push(
      `  advisory: this does not fail the command. Set ${CODEGRAPH_INDEX_STRICT_ENV_VAR}=1 to make it block (exit ${CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE}).`
    );
  }

  lines.push(
    `  fix: run \`${CODEGRAPH_REPAIR_INDEX_COMMAND}\` — it drops the config's exclude rules that block tracked source files and rebuilds the index from scratch (that rebuild is what drops the stale rows).`
  );

  return lines;
}
