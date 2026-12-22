/**
 * Markdown-table parsing/rewriting for the audit-template inventories.
 *
 * The on-disk shape is an append-only 5-column table under an H2 heading,
 * fronted by a YAML frontmatter that is preserved verbatim. The first append
 * replaces the bootstrap `| (empty) |` placeholder row; later appends go after
 * the last table line.
 */
import type { AuditPatternRow } from './project-scan-sediment-types.js';
import { escapeCell } from './project-scan-sediment-markdown.js';

/** Header row + separator row + at least one data row. */
const MIN_TABLE_LINES = 3;

/** `# | value | sourceRid | source | status`. */
const AUDIT_TABLE_COLUMNS = 5;

export interface ParsedAuditInventoryTable {
  readonly rows: readonly AuditPatternRow[];
  readonly hasPlaceholder: boolean;
}

export interface SplitFrontmatter {
  readonly openMarker: string;
  readonly yaml: string;
  readonly closeMarker: string;
  readonly body: string;
}

export function splitFrontmatterBlock(content: string): SplitFrontmatter {
  // The audit templates all start with `---\n...\n---\n` followed by
  // body. We re-emit the frontmatter verbatim (no YAML reparse) so we
  // never lose comments or formatting.
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(content);
  if (!match) {
    throw new Error('project-scan sediment: frontmatter block missing or malformed');
  }
  return {
    openMarker: '---',
    yaml: match[1] ?? '',
    closeMarker: '---',
    body: match[2] ?? ''
  };
}

function isTableLine(line: string): boolean {
  return /^\s*\|/.test(line);
}

function isPlaceholderRow(value: string): boolean {
  return value === '(empty)' || value === '—';
}

function findHeadingLine(lines: readonly string[], tableHeading: string): number {
  return lines.findIndex((line) => line.trim() === `## ${tableHeading}`);
}

function collectTableLines(lines: readonly string[], headingLineIdx: number): string[] {
  const tableLines: string[] = [];
  let inTable = false;
  for (let i = headingLineIdx + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (isTableLine(line)) {
      tableLines.push(line);
      inTable = true;
      continue;
    }
    if (inTable) {
      // First non-`|` line after the table starts → table is done.
      break;
    }
    // Otherwise keep scanning past blockquote / blank lines.
  }
  return tableLines;
}

export function splitTableRow(row: string): string[] {
  return row
    .split('|')
    .map((cell) => cell.trim())
    .filter(
      (cell, idx, arr) => !(idx === 0 && cell === '') && !(idx === arr.length - 1 && cell === '')
    );
}

function parseDataRows(dataRows: readonly string[]): ParsedAuditInventoryTable {
  const rows: AuditPatternRow[] = [];
  let hasPlaceholder = false;
  for (const row of dataRows) {
    const cells = splitTableRow(row);
    if (cells.length < AUDIT_TABLE_COLUMNS) continue;
    const [indexCell, value, sourceRid, source, status] = cells;
    if (!indexCell || !value || !sourceRid || !source || !status) continue;
    if (isPlaceholderRow(value)) {
      hasPlaceholder = true;
      continue;
    }
    rows.push({ value, sourceRid, source, status });
  }
  return { rows, hasPlaceholder };
}

/**
 * Locate the inventory table under the given heading and return its
 * data rows. Returns `null` when the heading is missing (caller should
 * throw). Recognises the bootstrap `| (empty) |` placeholder row but
 * does NOT include it in the returned `rows` array.
 */
export function parseAuditInventoryTable(
  body: string,
  tableHeading: string
): ParsedAuditInventoryTable | null {
  const lines = body.split(/\r?\n/);
  const headingLineIdx = findHeadingLine(lines, tableHeading);
  if (headingLineIdx === -1) {
    return null;
  }
  const tableLines = collectTableLines(lines, headingLineIdx);
  if (tableLines.length < MIN_TABLE_LINES) {
    return null;
  }
  // First row = header, second row = separator. Skip both.
  return parseDataRows(tableLines.slice(2));
}

export function replacePlaceholderRow(
  body: string,
  tableHeading: string,
  args: { index: number; row: AuditPatternRow }
): string {
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  let headingSeen = false;
  let tableRowIndex = 0;
  let replaced = false;
  const newRow = `| ${args.index} | ${escapeCell(args.row.value)} | ${escapeCell(args.row.sourceRid)} | ${escapeCell(args.row.source)} | ${escapeCell(args.row.status)} |`;
  for (const line of lines) {
    if (!headingSeen && line.trim() === `## ${tableHeading}`) {
      headingSeen = true;
      out.push(line);
      continue;
    }
    if (headingSeen && isTableLine(line)) {
      tableRowIndex += 1;
      // Keep the header row and separator row verbatim.
      if (tableRowIndex <= 2) {
        out.push(line);
        continue;
      }
      const cells = splitTableRow(line);
      if (!replaced && isPlaceholderRow(cells[1] ?? '')) {
        out.push(newRow);
        replaced = true;
      } else {
        out.push(line);
      }
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

export function appendRowAfterTable(
  body: string,
  args: { index: number; row: AuditPatternRow }
): string {
  // Find the last `|`-prefixed line and insert the new row right after it.
  const lines = body.split(/\r?\n/);
  let lastTableLine = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isTableLine(lines[i] ?? '')) lastTableLine = i;
  }
  if (lastTableLine === -1) {
    // No table found in body — append the row at the end as a new table
    // tail. (Defensive: parseAuditInventoryTable already guarded this.)
    return (
      body.replace(/\n*$/, '\n') +
      `| ${args.index} | ${escapeCell(args.row.value)} | ${escapeCell(args.row.sourceRid)} | ${escapeCell(args.row.source)} | ${escapeCell(args.row.status)} |\n`
    );
  }
  const newRow = `| ${args.index} | ${escapeCell(args.row.value)} | ${escapeCell(args.row.sourceRid)} | ${escapeCell(args.row.source)} | ${escapeCell(args.row.status)} |`;
  const before = lines.slice(0, lastTableLine + 1);
  const after = lines.slice(lastTableLine + 1);
  return [...before, newRow, ...after].join('\n');
}
