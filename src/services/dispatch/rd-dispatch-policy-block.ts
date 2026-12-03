// The rd dispatch policy block: the tracked handoff contract plus a measured
// feedback line read from the latest frozen benchmark. The block is fail-soft:
// a missing policy file yields no block, and any benchmark read or parse
// problem only drops the measured line. Dispatch is never blocked.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Tracked policy file, relative to the project root. */
export const RD_DISPATCH_POLICY_RELATIVE_PATH = '.peaks/policy/rd-dispatch.md';

/** Directory holding the frozen benchmark artifacts. */
export const RD_DISPATCH_BENCHMARK_RELATIVE_DIR = '.peaks/observability/benchmarks';

/** Upper bound of the assembled block, in bytes. */
export const RD_DISPATCH_POLICY_MAX_BYTES = 2048;

const MAX_TOP_BLOCKED_ARTIFACTS = 3;
const PERCENT_SCALE = 100;
const FEEDBACK_SEPARATOR = '\n\n';
const JSON_EXTENSION = '.json';

export type RdDispatchPolicyLoad = {
  readonly block: string;
  /** sha256 of the policy file contents. */
  readonly policyVersion: string;
  /** sha256 of the assembled block. */
  readonly blockHash: string;
};

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Truncate on a UTF-8 code-point boundary so the result never exceeds the budget. */
function truncateUtf8(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let kept = '';
  for (const character of value) {
    if (Buffer.byteLength(kept + character, 'utf8') > maxBytes) break;
    kept += character;
  }
  return kept;
}

function policyPath(projectRoot: string): string {
  return join(projectRoot, RD_DISPATCH_POLICY_RELATIVE_PATH);
}

/** The full policy file, or null when it is missing, unreadable, or empty. */
function readPolicyText(projectRoot: string): string | null {
  let raw = '';
  try {
    raw = readFileSync(policyPath(projectRoot), 'utf8');
  } catch {
    raw = '';
  }
  return raw.trim().length > 0 ? raw : null;
}

function benchmarkDirectory(projectRoot: string): string {
  return join(projectRoot, RD_DISPATCH_BENCHMARK_RELATIVE_DIR);
}

/**
 * The benchmark artifact with the greatest filename in code-unit order, or null
 * when the directory has none. Name order — not mtime — is the selection rule,
 * so a fresh clone and a long-lived checkout pick the same artifact.
 */
export function selectedBenchmarkPath(directory: string): string | null {
  let names: string[] = [];
  try {
    names = readdirSync(directory);
  } catch {
    names = [];
  }
  const candidates = names
    .filter((name) => name.endsWith(JSON_EXTENSION))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const chosen = candidates[candidates.length - 1];
  return chosen === undefined ? null : join(directory, chosen);
}

function selectBenchmarkPath(projectRoot: string): string | null {
  return selectedBenchmarkPath(benchmarkDirectory(projectRoot));
}

function roleRowsOf(artifact: JsonRecord): readonly unknown[] {
  const direct = artifact['roles'];
  if (Array.isArray(direct)) return direct;
  const baseline = artifact['baseline'];
  if (isRecord(baseline) && Array.isArray(baseline['roles'])) return baseline['roles'];
  return [];
}

/** The rd row: top-level `roles` on a first-pass artifact, `baseline.roles` on a benchmark. */
function findRdRoleRow(artifact: JsonRecord): JsonRecord | null {
  for (const row of roleRowsOf(artifact)) {
    if (isRecord(row) && row['role'] === 'rd') return row;
  }
  return null;
}

function readBenchmarkRow(projectRoot: string): JsonRecord | null {
  const path = selectBenchmarkPath(projectRoot);
  if (path === null) return null;
  let raw = '';
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    raw = '';
  }
  if (raw.length === 0) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    parsed = null;
  }
  return isRecord(parsed) ? findRdRoleRow(parsed) : null;
}

function countOf(row: JsonRecord): number {
  const count = row['count'];
  return typeof count === 'number' && Number.isFinite(count) ? count : 0;
}

function describeBlockedArtifact(row: JsonRecord): string {
  const path = String(row['path']);
  const owner =
    typeof row['ownerSkill'] === 'string' && row['ownerSkill'].length > 0
      ? ` (${row['ownerSkill']})`
      : '';
  const count = countOf(row) > 0 ? ` ×${countOf(row)}` : '';
  return `\`${path}\`${owner}${count}`;
}

/** The most frequent blocked artifacts, when the artifact carries them. */
function topBlockedArtifacts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const rows: JsonRecord[] = [];
  for (const item of value) {
    if (isRecord(item) && typeof item['path'] === 'string' && item['path'].length > 0) {
      rows.push(item);
    }
  }
  rows.sort((left, right) => {
    const byCount = countOf(right) - countOf(left);
    const leftPath = String(left['path']);
    const rightPath = String(right['path']);
    const byPath = leftPath < rightPath ? -1 : leftPath > rightPath ? 1 : 0;
    return byCount !== 0 ? byCount : byPath;
  });
  return rows.slice(0, MAX_TOP_BLOCKED_ARTIFACTS).map(describeBlockedArtifact);
}

/** The rate is a 0..1 ratio; anything else is malformed and not printed. */
function formatRate(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) return null;
  return `${(value * PERCENT_SCALE).toFixed(1)}%`;
}

/** `null` when absent, `'invalid'` when present but not a non-negative integer. */
function readBlockedCount(row: JsonRecord): number | null | 'invalid' {
  const value = row['blocked'];
  if (value === undefined || value === null) return null;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 'invalid';
}

function buildFeedbackLine(row: JsonRecord): string {
  const rate = formatRate(row['firstPassRate']);
  if (rate === null) return '';
  const blocked = readBlockedCount(row);
  if (blocked === 'invalid') return '';
  const parts = [`first-pass ${rate}`];
  if (blocked !== null) parts.push(`${blocked} blocked`);
  const top = topBlockedArtifacts(row['blockedArtifacts']);
  const topLine = top.length > 0 ? `\nTop blocked artifacts: ${top.join('; ')}.` : '';
  return `## Measured feedback (frozen benchmark)\nrd ${parts.join('; ')}.${topLine}`;
}

function feedbackFor(projectRoot: string): string {
  const row = readBenchmarkRow(projectRoot);
  return row === null ? '' : buildFeedbackLine(row);
}

/**
 * Load the policy block with its version metadata. Missing or empty policy file
 * returns null; a missing or malformed benchmark only omits the feedback line.
 */
export function loadRdDispatchPolicy(projectRoot: string): RdDispatchPolicyLoad | null {
  const policyText = readPolicyText(projectRoot);
  if (policyText === null) return null;
  const feedback = feedbackFor(projectRoot);
  const suffix = feedback.length > 0 ? `${FEEDBACK_SEPARATOR}${feedback}` : '';
  const bodyBudget = Math.max(0, RD_DISPATCH_POLICY_MAX_BYTES - Buffer.byteLength(suffix, 'utf8'));
  const body = truncateUtf8(policyText, bodyBudget).replace(/\s+$/, '');
  // The cap bounds the whole assembled block, so an oversized suffix cannot
  // push it past the declared budget.
  const block = truncateUtf8(`${body}${suffix}`, RD_DISPATCH_POLICY_MAX_BYTES);
  return { block, policyVersion: sha256(policyText), blockHash: sha256(block) };
}

/**
 * The policy load for the dispatch role: `rd` gets the block, every other role
 * gets null so its prompt stays byte-identical.
 */
export function loadRdDispatchPolicyForRole(
  projectRoot: string,
  role: string
): RdDispatchPolicyLoad | null {
  return role === 'rd' ? loadRdDispatchPolicy(projectRoot) : null;
}
