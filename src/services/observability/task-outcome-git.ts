/**
 * Git-derived task-outcome fields for `peaks observability task record`.
 *
 * A commit already carries the facts most likely to be mis-typed by hand:
 * full hash, changed file count, insertions, deletions, whether tests changed
 * and the directory patterns touched. This module reads those from one commit
 * so the CLI can fill them when the caller did not pass explicit values.
 */

import { execFileSync } from 'node:child_process';

import type { TaskOutcomeDetail } from './task-outcome.js';

export interface CommitTaskOutcomeSummary {
  readonly commit: string;
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly testChanged: boolean;
  readonly pathPatterns: readonly string[];
}

interface ParsedNumstat {
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly files: readonly string[];
}

const MAX_PATTERN_DEPTH = 3;
const SHORT_COMMIT_LENGTH = 7;

const TEST_PATH_PATTERNS = [
  /(^|\/)(__tests__|tests?)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.py$/
];

function runGit(projectRoot: string, args: readonly string[]): string {
  try {
    return execFileSync('git', ['-C', projectRoot, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`git ${args.join(' ')} failed: ${message}`);
  }
}

function parseNumstat(raw: string): ParsedNumstat {
  let insertions = 0;
  let deletions = 0;
  const files: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (match === null) continue;
    const [, added = '0', removed = '0', file = ''] = match;
    if (added !== '-') insertions += Number(added);
    if (removed !== '-') deletions += Number(removed);
    files.push(file.replace(/^"|"$/g, ''));
  }
  return { filesChanged: files.length, insertions, deletions, files };
}

function changedTests(files: readonly string[]): boolean {
  return files.some((file) => TEST_PATH_PATTERNS.some((pattern) => pattern.test(file)));
}

function directoryPattern(file: string): string {
  const normalized = file.replace(/\\/g, '/');
  const parts = normalized.split('/').filter((part) => part.length > 0);
  if (parts.length <= 1) return normalized;
  const directory = parts.slice(0, -1);
  return directory.slice(0, Math.min(MAX_PATTERN_DEPTH, directory.length)).join('/');
}

export function derivePathPatterns(files: readonly string[]): string[] {
  const patterns = new Set<string>();
  for (const file of files) patterns.add(directoryPattern(file));
  return [...patterns].sort();
}

export function deriveTaskOutcomeFromCommit(
  projectRoot: string,
  revision: string
): CommitTaskOutcomeSummary {
  const rev = revision.trim();
  if (rev.length === 0 || rev.startsWith('-') || /\s/.test(rev)) {
    throw new Error(`--from-commit must be one non-option git revision (received "${revision}")`);
  }
  const commit = runGit(projectRoot, ['rev-parse', '--verify', `${rev}^{commit}`]);
  const raw = runGit(projectRoot, [
    'show',
    '--numstat',
    '--format=',
    '--no-renames',
    '--root',
    commit,
    '--'
  ]);
  const parsed = parseNumstat(raw);
  return {
    commit,
    filesChanged: parsed.filesChanged,
    insertions: parsed.insertions,
    deletions: parsed.deletions,
    testChanged: changedTests(parsed.files),
    pathPatterns: derivePathPatterns(parsed.files)
  };
}

type DerivationCurrent = {
  readonly taskId?: string;
  readonly commit?: string;
  readonly filesChanged?: number;
  readonly insertions?: number;
  readonly deletions?: number;
  readonly testChanged?: boolean;
  readonly pathPatterns?: readonly string[];
};

type MutableDetailPatch = {
  -readonly [K in keyof TaskOutcomeDetail]?: TaskOutcomeDetail[K];
};

function derivedNumberPatch(
  current: DerivationCurrent,
  summary: CommitTaskOutcomeSummary
): MutableDetailPatch {
  const patch: MutableDetailPatch = {};
  for (const key of ['filesChanged', 'insertions', 'deletions'] as const) {
    if (current[key] === undefined) patch[key] = summary[key];
  }
  return patch;
}

export function commitDerivationPatch(
  summary: CommitTaskOutcomeSummary,
  current: DerivationCurrent
): Partial<TaskOutcomeDetail> {
  const patch: MutableDetailPatch = {};
  if (current.commit === undefined) patch.commit = summary.commit;
  if (current.taskId === undefined) patch.taskId = summary.commit.slice(0, SHORT_COMMIT_LENGTH);
  if (current.pathPatterns === undefined && summary.pathPatterns.length > 0) {
    patch.pathPatterns = summary.pathPatterns;
  }
  if (current.testChanged !== true && summary.testChanged) patch.testChanged = true;
  return { ...patch, ...derivedNumberPatch(current, summary) };
}
