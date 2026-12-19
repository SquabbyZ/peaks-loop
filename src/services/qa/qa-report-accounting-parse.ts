/**
 * Markdown parsers for deterministic QA report accounting
 * (`peaks qa report-audit`). Pure functions: no I/O, no LLM, no network.
 */

export const QA_COUNT_KEYS = ['total', 'pass', 'fail', 'blocked', 'skipped', 'pending'] as const;
export type QaCountKey = (typeof QA_COUNT_KEYS)[number];

export const QA_CASE_STATUSES = ['pass', 'fail', 'blocked', 'skipped', 'pending'] as const;
export type QaCaseStatus = (typeof QA_CASE_STATUSES)[number];

export type QaAccountingCounts = Record<QaCountKey, number>;
export type QaDeclaredCounts = Record<QaCountKey, number | null>;

export interface ParsedTestCase {
  readonly id: string;
  readonly status: QaCaseStatus | null;
  readonly evidence: string;
}

export interface ParseTestCasesResult {
  readonly cases: readonly ParsedTestCase[];
  readonly gateFailures: readonly string[];
}

interface CaseDraft {
  id: string;
  status: QaCaseStatus | null;
  statusSeen: boolean;
  evidence: string;
}

const CASE_HEADING = /^##\s+Test Case\b\s*:?\s*(.*)$/i;
const BLOCK_END = /^#{1,2}\s+/;
const STATUS_LINE = /^\s*[-*]\s*status\s*:\s*(.*)$/i;
const EVIDENCE_LINE = /^\s*[-*]\s*evidence\s*:\s*(.*)$/i;
const ACCOUNTING_HEADING = /^##\s+QA accounting\s*$/i;
const RESIDUAL_HEADING = /^##\s+Residual risks\s*$/i;
const ACCOUNTING_LINE = /^\s*[-*]\s*(total|pass|fail|blocked|skipped|pending)\s*:\s*(.*)$/i;
const CASE_ID = /^(TC-[A-Za-z0-9_-]+)/i;
const FENCE_LINE = /^\s*(?:```+|~~~+)/;
const MAX_ECHO = 80;
const CONTROL_LIMIT = 32;
const DEL_CODE = 127;
const ELLIPSIS_LEN = 3;

function normalizeBold(line: string): string {
  return line.replace(/\*\*/g, '');
}

function sanitizeEcho(raw: string): string {
  let out = '';
  for (const ch of raw.trim().replace(/\s+/g, ' ')) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < CONTROL_LIMIT || code === DEL_CODE ? ' ' : ch;
  }
  return out.length > MAX_ECHO ? `${out.slice(0, MAX_ECHO - ELLIPSIS_LEN)}...` : out;
}

function parseStatus(raw: string): QaCaseStatus | null {
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/[.。]$/, '');
  return (QA_CASE_STATUSES as readonly string[]).includes(value) ? (value as QaCaseStatus) : null;
}

function emptyDeclared(): QaDeclaredCounts {
  return { total: null, pass: null, fail: null, blocked: null, skipped: null, pending: null };
}

function startCase(line: string, index: number, gateFailures: string[]): CaseDraft | null {
  const heading = line.match(CASE_HEADING);
  if (heading === null) return null;
  const rest = heading[1]?.trim() ?? '';
  const idMatch = rest.match(CASE_ID);
  const id = idMatch?.[1] ?? `TC-?${index}`;
  if (!idMatch) gateFailures.push(`missing-case-id:${id}`);
  return { id, status: null, statusSeen: false, evidence: '' };
}

function applyStatusLine(current: CaseDraft, line: string, gateFailures: string[]): boolean {
  const match = line.match(STATUS_LINE);
  if (match === null) return false;
  if (current.statusSeen) {
    gateFailures.push(`duplicate-status:${current.id}`);
    return true;
  }
  current.statusSeen = true;
  const raw = (match[1] ?? '').trim();
  if (raw.length === 0) {
    gateFailures.push(`missing-status:${current.id}`);
    return true;
  }
  const status = parseStatus(raw);
  if (status === null) gateFailures.push(`invalid-status:${current.id}:${sanitizeEcho(raw)}`);
  else current.status = status;
  return true;
}

function applyEvidenceLine(current: CaseDraft, line: string): void {
  if (current.evidence.length > 0) return;
  const match = line.match(EVIDENCE_LINE);
  if (match !== null) current.evidence = (match[1] ?? '').trim();
}

/** Parse `## Test Case: TC-xx` blocks in the test-cases markdown. */
export function parseTestCases(markdown: string): ParseTestCasesResult {
  const lines = markdown.split(/\r?\n/);
  const cases: ParsedTestCase[] = [];
  const gateFailures: string[] = [];
  let current: CaseDraft | null = null;
  let blockNumber = 0;
  let inFence = false;

  const flush = (): void => {
    if (current === null) return;
    cases.push({ id: current.id, status: current.status, evidence: current.evidence });
    if (!current.statusSeen) gateFailures.push(`missing-status:${current.id}`);
    current = null;
  };

  for (const line of lines) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const next = startCase(line, blockNumber + 1, gateFailures);
    if (next !== null) {
      blockNumber += 1;
      flush();
      current = next;
      continue;
    }
    if (current === null) continue;
    if (BLOCK_END.test(line)) {
      flush();
      continue;
    }
    const normalized = normalizeBold(line);
    if (applyStatusLine(current, normalized, gateFailures)) continue;
    applyEvidenceLine(current, normalized);
  }
  flush();
  return { cases, gateFailures };
}

function maskFencedLines(lines: readonly string[]): string[] {
  const masked: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      masked.push('');
      continue;
    }
    masked.push(inFence ? '' : line);
  }
  return masked;
}

function parseAccountingLines(
  lines: readonly string[],
  start: number,
  declared: QaDeclaredCounts,
  gateFailures: string[]
): Set<QaCountKey> {
  const seen = new Set<QaCountKey>();
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^#{1,3}\s+/.test(line)) break;
    const match = line.match(ACCOUNTING_LINE);
    if (match === null) continue;
    const key = (match[1] ?? '').toLowerCase() as QaCountKey;
    const raw = (match[2] ?? '').trim();
    if (seen.has(key)) {
      gateFailures.push(`accounting-line-duplicate:${key}`);
      declared[key] = null;
      continue;
    }
    seen.add(key);
    if (!/^\d+$/.test(raw)) {
      gateFailures.push(`accounting-number-invalid:${key}:${sanitizeEcho(raw)}`);
      continue;
    }
    declared[key] = Number(raw);
  }
  return seen;
}

function findAccountingHeadings(lines: readonly string[]): number[] {
  const positions: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (ACCOUNTING_HEADING.test(lines[i] ?? '')) positions.push(i);
  }
  return positions;
}

/** Parse the `## QA accounting` block in the test report. */
export function parseAccountingBlock(markdown: string): {
  declared: QaDeclaredCounts;
  gateFailures: string[];
} {
  const declared = emptyDeclared();
  const gateFailures: string[] = [];
  const lines = maskFencedLines(markdown.split(/\r?\n/));
  const headings = findAccountingHeadings(lines);
  if (headings.length === 0) {
    return { declared, gateFailures: ['accounting-missing'] };
  }
  if (headings.length > 1) gateFailures.push('accounting-heading-duplicate');
  const seen = parseAccountingLines(lines, headings[0] ?? -1, declared, gateFailures);
  for (const key of QA_COUNT_KEYS) {
    if (!seen.has(key)) gateFailures.push(`accounting-line-missing:${key}`);
  }
  return { declared, gateFailures };
}

function findHeadingLine(lines: readonly string[], pattern: RegExp): number {
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && pattern.test(line)) return i;
  }
  return -1;
}

/** True when the report has a non-empty `## Residual risks` section. */
export function hasResidualRisksSection(markdown: string): boolean {
  const lines = markdown.split(/\r?\n/);
  const start = findHeadingLine(lines, RESIDUAL_HEADING);
  if (start === -1) return false;
  let inFence = false;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      if (line.trim().length > 0) return true;
      continue;
    }
    if (BLOCK_END.test(line)) break;
    if (line.trim().length > 0) return true;
  }
  return false;
}
