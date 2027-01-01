/**
 * retrospective-index — load `.peaks/retrospective/index.json`, parse to
 * `RetrospectiveEntry[]`, return the index envelope.
 *
 * the index, no MD-tree fallback. The migration script (G9) is the only
 * writer; this loader is read-only.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type RetrospectiveType = 'refactor' | 'feature' | 'bugfix' | 'config' | 'docs' | 'chore';
export type RetrospectiveOutcome = 'shipped' | 'blocked' | 'in-flight' | 'cancelled';

export interface RetrospectiveEntry {
  id: string;
  sessionId: string;
  sliceId?: string;
  type: RetrospectiveType;
  title: string;
  summary: string;
  outcome: RetrospectiveOutcome;
  keyDecisions: string[];
  lessonsLearned: number;
  artifactPaths: string[];
  updatedAt: string;
}

export interface RetrospectiveIndex {
  version: 1;
  updatedAt: string;
  entries: RetrospectiveEntry[];
}

export interface RetrospectiveIndexResult {
  projectRoot: string;
  indexPath: string;
  entries: RetrospectiveEntry[];
  totalCount: number;
  source: 'index.json' | null;
  warning: string | null;
}

const VALID_TYPES = new Set<RetrospectiveType>([
  'refactor',
  'feature',
  'bugfix',
  'config',
  'docs',
  'chore'
]);
const VALID_OUTCOMES = new Set<RetrospectiveOutcome>([
  'shipped',
  'blocked',
  'in-flight',
  'cancelled'
]);

export function loadRetrospectiveIndex(projectRoot: string): RetrospectiveIndexResult {
  const resolvedRoot = resolve(projectRoot);
  const indexPath = join(resolvedRoot, '.peaks', 'retrospective', 'index.json');
  if (!existsSync(indexPath)) {
    return emptyIndexResult(
      resolvedRoot,
      indexPath,
      'no retrospective index; run `peaks retrospective migrate --apply` to build one from legacy MDs'
    );
  }

  let raw: string;
  try {
    raw = readFileSync(indexPath, 'utf8');
  } catch {
    return emptyIndexResult(
      resolvedRoot,
      indexPath,
      `failed to read retrospective index at ${indexPath}`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyIndexResult(
      resolvedRoot,
      indexPath,
      `retrospective index at ${indexPath} is not valid JSON`
    );
  }

  const entries = extractEntries(parsed);
  const sorted = [...entries].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  return {
    projectRoot: resolvedRoot,
    indexPath,
    entries: sorted,
    totalCount: sorted.length,
    source: 'index.json',
    warning: null
  };
}

function emptyIndexResult(
  projectRoot: string,
  indexPath: string,
  warning: string
): RetrospectiveIndexResult {
  return {
    projectRoot,
    indexPath,
    entries: [],
    totalCount: 0,
    source: null,
    warning
  };
}

function extractEntries(parsed: unknown): RetrospectiveEntry[] {
  if (parsed === null || typeof parsed !== 'object') return [];
  const obj = parsed as { entries?: unknown; version?: unknown };
  if (!Array.isArray(obj.entries)) return [];
  const result: RetrospectiveEntry[] = [];
  for (const candidate of obj.entries) {
    if (!isRetrospectiveEntry(candidate)) continue;
    result.push(candidate);
  }
  return result;
}

const REQUIRED_STRING_FIELDS = ['sessionId', 'title', 'summary', 'updatedAt'];

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNonNegativeInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidType(value: unknown): boolean {
  return typeof value === 'string' && VALID_TYPES.has(value as RetrospectiveType);
}

function isValidOutcome(value: unknown): boolean {
  return typeof value === 'string' && VALID_OUTCOMES.has(value as RetrospectiveOutcome);
}

function hasRequiredStringFields(v: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(v.id) && REQUIRED_STRING_FIELDS.every((field) => typeof v[field] === 'string')
  );
}

function hasStringArrayFields(v: Record<string, unknown>): boolean {
  return isStringArray(v.keyDecisions) && isStringArray(v.artifactPaths);
}

function hasValidSliceId(v: Record<string, unknown>): boolean {
  return v.sliceId === undefined || typeof v.sliceId === 'string';
}

function isRetrospectiveEntry(value: unknown): value is RetrospectiveEntry {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (!hasRequiredStringFields(v)) return false;
  if (!isValidType(v.type)) return false;
  if (!isValidOutcome(v.outcome)) return false;
  if (!hasStringArrayFields(v)) return false;
  if (!isNonNegativeInteger(v.lessonsLearned)) return false;
  if (!hasValidSliceId(v)) return false;
  return true;
}
