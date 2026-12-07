/**
 * Generic 5-column audit-inventory appender shared by the three sediment
 * operations (security risks, perf baselines, audit-schema variants).
 *
 * The frontmatter and the surrounding prose are preserved verbatim. Cell
 * escaping mirrors the `business-knowledge` policy (pipe → `\|`, newline →
 * space). Idempotent on the `(value, sourceRid)` tuple.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { AuditPatternAppendResult, AuditPatternRow } from './project-scan-sediment-types.js';
import { escapeCell } from './project-scan-sediment-markdown.js';
import {
  appendRowAfterTable,
  parseAuditInventoryTable,
  replacePlaceholderRow,
  splitFrontmatterBlock
} from './project-scan-sediment-table.js';

export interface AppendAuditPatternArgs {
  readonly projectRoot: string;
  readonly relativePath: string;
  /**
   * The `templateKind` value to emit in the frontmatter on fresh-file
   * create. Must match the on-disk bootstrap shape (the audit
   * templates are git-tracked and use `security-audit` / `perf-audit`
   * as the `templateKind` value, NOT `security-template` /
   * `perf-template`).
   */
  readonly templateKind: 'security-audit' | 'perf-audit' | 'audit-output-schema';
  readonly tableHeading: string;
  readonly columnHeader: string;
  readonly row: AuditPatternRow;
}

export function renderFreshAuditPatternBody(args: AppendAuditPatternArgs): string {
  const titleByKind: Record<AppendAuditPatternArgs['templateKind'], string> = {
    'security-audit': 'Security Audit Template (peaks-loop v2.12.0)',
    'perf-audit': 'Performance Audit Template (peaks-loop v2.12.0)',
    'audit-output-schema': 'Audit Output Schema (peaks-loop v2.12.0)'
  };
  const appliesToByKind: Record<AppendAuditPatternArgs['templateKind'], string> = {
    'security-audit': 'peaks-security-audit skill',
    'perf-audit': 'peaks-perf-audit skill',
    'audit-output-schema': 'peaks-security-audit + peaks-perf-audit'
  };
  return [
    '---',
    'schemaVersion: 1',
    `templateKind: ${args.templateKind}`,
    `capturedAt: 2026-06-27T00:00:00.000Z`,
    `appliesTo: ${appliesToByKind[args.templateKind]}`,
    '---',
    '',
    `# ${titleByKind[args.templateKind]}`,
    '',
    `> **Bootstrap template** for the ${args.tableHeading} table. Appended by \`peaks-txt\` sediment step (v2.12.0 Group C Tier 6).`,
    '',
    `## ${args.tableHeading}`,
    '',
    '> This section is **append-only**. Re-running with the same `(value, sourceRid)` tuple does not duplicate.',
    '',
    `| # | ${args.columnHeader} | First introduced (rid) | Source | Status |`,
    '|---|---|---|---|---|',
    `| 1 | ${escapeCell(args.row.value)} | ${escapeCell(args.row.sourceRid)} | ${escapeCell(args.row.source)} | ${escapeCell(args.row.status)} |`,
    ''
  ].join('\n');
}

export async function appendAuditPatternInventory(
  args: AppendAuditPatternArgs
): Promise<AuditPatternAppendResult> {
  const absolutePath = join(args.projectRoot, args.relativePath);
  const existing = await readOptionalFile(absolutePath);

  if (existing === null) {
    const freshBody = renderFreshAuditPatternBody(args);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, freshBody, 'utf8');
    return { written: true, created: true, assignedIndex: 1, totalRows: 1 };
  }

  const { openMarker, yaml, closeMarker, body } = splitFrontmatterBlock(existing);
  const parsed = parseAuditInventoryTable(body, args.tableHeading);
  if (parsed === null) {
    // Bootstrap table shape not found — the file was hand-edited or is
    // from a pre-2.12.0 source. We do NOT silently corrupt; the caller
    // (peaks-txt sediment step) is expected to surface this.
    throw new Error(
      `project-scan sediment: ${args.relativePath} is missing the "${args.tableHeading}" table; cannot append`
    );
  }

  // Idempotency check: same (value, sourceRid) tuple already present.
  const duplicateIndex = parsed.rows.findIndex(
    (r) => r.value === args.row.value && r.sourceRid === args.row.sourceRid
  );
  if (duplicateIndex >= 0) {
    return {
      written: false,
      created: false,
      assignedIndex: duplicateIndex + 1,
      totalRows: parsed.rows.length
    };
  }

  const newIndex = parsed.rows.length + 1;
  const newRow: AuditPatternRow = args.row;
  const updatedBody = parsed.hasPlaceholder
    ? replacePlaceholderRow(body, args.tableHeading, {
        index: newIndex,
        row: newRow
      })
    : appendRowAfterTable(body, {
        index: newIndex,
        row: newRow
      });

  const next = `${openMarker}\n${yaml}\n${closeMarker}\n${updatedBody}`;
  await writeFile(absolutePath, next, 'utf8');
  return {
    written: true,
    created: false,
    assignedIndex: newIndex,
    totalRows: parsed.rows.length + 1
  };
}

async function readOptionalFile(absolutePath: string): Promise<string | null> {
  try {
    return await readFile(absolutePath, 'utf8');
  } catch (error: unknown) {
    if (isEnoent(error)) return null;
    throw error;
  }
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
