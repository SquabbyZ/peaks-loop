/**
 * The style allowlist.
 *
 * An exception must name one file, the selector (or the component `style`
 * selector), the hit value, an owner, a reason, an approval time and an expiry
 * no more than seven days after approval. A whole-file wildcard, a missing
 * selector, an expired entry or a missing field fails and is itself reported —
 * an invalid exception must not silently allow a hit.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { styleFinding } from './quality-style-rules.js';
import { QualityInputError, type QualityFinding } from './quality-types.js';

/* eslint-disable-next-line no-magic-numbers -- milliseconds per day is a protocol constant */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/* eslint-disable-next-line no-magic-numbers -- seven days is the policy limit */
const MAX_WAIVER_DAYS = 7;

export type StyleAllowlistEntry = {
  readonly file: string;
  readonly selector: string | null;
  readonly property: string | null;
  readonly value: string;
  readonly owner: string;
  readonly reason: string;
  readonly approvedAt: string;
  readonly expiresAt: string;
};

export type InvalidAllowlistEntry = {
  readonly entry: StyleAllowlistEntry;
  readonly reason: string;
};

export type LoadedAllowlist = {
  readonly file: string;
  readonly entries: readonly StyleAllowlistEntry[];
};

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseEntry(raw: unknown): StyleAllowlistEntry {
  const entry = (raw ?? {}) as Record<string, unknown>;
  return {
    file: stringField(entry['file']),
    selector: stringField(entry['selector']) || null,
    property: stringField(entry['property']) || null,
    value: stringField(entry['value']),
    owner: stringField(entry['owner']),
    reason: stringField(entry['reason']),
    approvedAt: stringField(entry['approvedAt']),
    expiresAt: stringField(entry['expiresAt'])
  };
}

/** Load the allowlist; a missing file means no exceptions, not a refusal. */
export function loadStyleAllowlist(projectRoot: string, relativePath: string): LoadedAllowlist {
  const file = join(projectRoot, relativePath);
  if (!existsSync(file)) return { file: relativePath, entries: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_STYLE_ALLOWLIST_CORRUPT',
      `${relativePath} is not valid JSON: ${(error as Error).message}`
    );
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as Record<string, unknown> | null)?.['entries'];
  if (!Array.isArray(list)) {
    throw new QualityInputError(
      'QUALITY_STYLE_ALLOWLIST_CORRUPT',
      `${relativePath} must carry an entries array`
    );
  }
  return { file: relativePath, entries: list.map(parseEntry) };
}

function isWildcardFile(file: string): boolean {
  return file.length === 0 || /[*?[\]]/.test(file) || file.endsWith('/');
}

function entryProblem(entry: StyleAllowlistEntry, now: Date): string | null {
  if (isWildcardFile(entry.file)) {
    return 'file must name one file; a wildcard or directory is not a valid exception';
  }
  if (entry.selector === null) {
    return 'selector is required (a CSS selector, or "style" for a component); file + value alone is not a valid exception';
  }
  if (entry.value.length === 0) return 'value is required';
  const missing = [entry.owner, entry.reason, entry.approvedAt, entry.expiresAt].some(
    (field) => field.length === 0
  );
  if (missing) return 'owner, reason, approvedAt and expiresAt are required';
  const approved = Date.parse(entry.approvedAt);
  const expires = Date.parse(entry.expiresAt);
  if (!Number.isFinite(approved) || !Number.isFinite(expires)) {
    return 'approvedAt/expiresAt must be readable dates';
  }
  if (expires <= now.getTime()) return '例外已过期，请续期或修复。';
  if (expires - approved > MAX_WAIVER_DAYS * MS_PER_DAY) {
    return `expiry must be within ${MAX_WAIVER_DAYS} days of approval`;
  }
  return null;
}

/** Every invalid entry, with the reason it cannot allow anything. */
export function invalidAllowlistEntries(
  entries: readonly StyleAllowlistEntry[],
  now: Date
): InvalidAllowlistEntry[] {
  const invalid: InvalidAllowlistEntry[] = [];
  for (const entry of entries) {
    const reason = entryProblem(entry, now);
    if (reason !== null) invalid.push({ entry, reason });
  }
  return invalid;
}

export function styleFindingsForInvalidEntries(
  allowlist: LoadedAllowlist,
  invalid: readonly InvalidAllowlistEntry[]
): QualityFinding[] {
  return invalid.map(({ entry, reason }) =>
    styleFinding({
      ruleId: 'STYLE_ALLOWLIST_INVALID',
      file: allowlist.file,
      line: 1,
      column: 1,
      property: entry.property,
      value: entry.value,
      selector: entry.file,
      message: `${entry.file}: ${reason}`,
      suggestion: 'Fix or remove the allowlist entry; an exception must be exact and time-limited.'
    })
  );
}

function entryMatches(
  entry: StyleAllowlistEntry,
  hit: { file: string; selector: string; property: string; value: string }
): boolean {
  if (normalizePath(entry.file) !== normalizePath(hit.file)) return false;
  if (entry.property !== null && entry.property.toLowerCase() !== hit.property.toLowerCase()) {
    return false;
  }
  if (entry.selector !== hit.selector) return false;
  return entry.value === hit.value;
}

/** True when a valid entry covers this hit; invalid entries never cover a hit. */
export function isAllowed(
  entries: readonly StyleAllowlistEntry[],
  invalid: readonly InvalidAllowlistEntry[],
  hit: { file: string; selector: string; property: string; value: string }
): boolean {
  const invalidSet = new Set(invalid.map(({ entry }) => entry));
  return entries.some((entry) => !invalidSet.has(entry) && entryMatches(entry, hit));
}
