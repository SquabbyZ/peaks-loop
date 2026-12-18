/**
 * P4 deterministic review-unit manifest builder.
 *
 * Reads the working-tree change list, excludes generated/paperwork paths,
 * groups cohesive files into bounded review units and assigns a file-feature
 * template. It builds the manifest only; no model is called.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { isUnsafePathInput } from '../../shared/path-safety.js';
import { normalizePath } from '../../shared/path-utils.js';
import { REQUEST_ID_PATTERN } from '../artifacts/request-artifact-service.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { isExcludedReviewPath, type GitSlice } from './reviewer-context-git.js';

export const REVIEWER_DEFAULT_MAX_FILES = 8;
export const REVIEWER_DEFAULT_MAX_LINES = 400;

export interface ReviewUnit {
  readonly id: string;
  readonly files: readonly string[];
  readonly templates: readonly string[];
  readonly changedLines: number;
  readonly overCap: boolean;
}

export interface ReviewerManifest {
  readonly schemaVersion: 1;
  readonly rid: string;
  readonly generatedAt: string;
  readonly reviewableCount: number;
  readonly excluded: readonly { readonly path: string; readonly reason: string }[];
  readonly units: readonly ReviewUnit[];
}

export interface ReviewerUnitsOutcome {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly manifest: ReviewerManifest | null;
}

const MIN_STATUS_LINE_LENGTH = 4;
const STATUS_PATH_OFFSET = 3;
const RENAME_ARROW = ' -> ';
const NUMSTAT_FIELDS = 3;
const GROUP_DEPTH = 3;
const SHORT_GROUP_DEPTH = 2;

type ChangedFile = { readonly path: string; readonly excluded: boolean; readonly reason?: string };

function parseStatusLine(line: string): string | null {
  if (line.length < MIN_STATUS_LINE_LENGTH) return null;
  const raw = line.slice(STATUS_PATH_OFFSET).trim();
  if (raw.length === 0) return null;
  const arrow = raw.indexOf(RENAME_ARROW);
  const target = arrow >= 0 ? raw.slice(arrow + RENAME_ARROW.length) : raw;
  const unquoted = target.startsWith('"') && target.endsWith('"') ? target.slice(1, -1) : target;
  return normalizePath(unquoted.replace(/\\/g, '/'));
}

function parseChangedFiles(statusText: string): ChangedFile[] {
  const parsed: ChangedFile[] = [];
  for (const line of statusText.split(/\r?\n/)) {
    const path = parseStatusLine(line);
    if (path === null) continue;
    if (path.endsWith('/')) {
      parsed.push({ path, excluded: true, reason: 'directory' });
      continue;
    }
    const excluded = isExcludedReviewPath(path);
    parsed.push(
      excluded ? { path, excluded: true, reason: 'excluded-path' } : { path, excluded: false }
    );
  }
  return parsed;
}

function lineCountsFromNumstat(projectRoot: string): Map<string, number> {
  const counts = new Map<string, number>();
  const result = spawnSync('git', ['diff', '--numstat'], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true
  });
  if (result.status !== 0 || typeof result.stdout !== 'string') return counts;
  for (const line of result.stdout.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < NUMSTAT_FIELDS) continue;
    const added = Number(parts[0]);
    const deleted = Number(parts[1]);
    const path = normalizePath((parts[2] ?? '').trim());
    if (Number.isFinite(added) && Number.isFinite(deleted) && path.length > 0) {
      counts.set(path, added + deleted);
    }
  }
  return counts;
}

function lineCountForFile(projectRoot: string, path: string): number {
  try {
    const full = join(projectRoot, ...path.split('/'));
    if (!existsSync(full)) return 0;
    return readFileSync(full, 'utf8').split(/\r?\n/).length;
  } catch {
    return 0;
  }
}

function measureLines(projectRoot: string, paths: readonly string[]): Map<string, number> {
  const numstat = lineCountsFromNumstat(projectRoot);
  const result = new Map<string, number>();
  for (const path of paths) {
    result.set(path, numstat.get(path) ?? lineCountForFile(projectRoot, path));
  }
  return result;
}

function templateFor(path: string): string {
  const lower = path.toLowerCase();
  if (/(^|\/)(tests?|__tests__)\//.test(lower) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(lower)) {
    return 'test-file';
  }
  if (/(^|\/)cli\/commands\//.test(lower) || /-command\.[cm]?[jt]s$/.test(lower)) {
    return 'cli-command';
  }
  if (/^skills\//.test(lower) || /\.(md|mdx|json|ya?ml)$/.test(lower)) return 'docs-skill';
  if (/(schema|migration|migrations|config|\.sql$)/.test(lower)) return 'config-schema';
  if (/(auth|security|secret|payment|filesystem)/.test(lower)) return 'security-sensitive';
  if (/(queue|worker|stream|socket|pool|concurren|cache)/.test(lower)) return 'concurrency-io';
  return 'typescript-logic';
}

function groupKey(path: string): string {
  const segments = path.split('/');
  if (segments[0] === 'tests' && segments.length > 2) return `tests/${segments[1]}`;
  if (segments.length >= GROUP_DEPTH) return `${segments[0]}/${segments[1]}`;
  return segments.length >= SHORT_GROUP_DEPTH ? (segments[0] ?? '.') : '.';
}

function splitUnits(input: {
  readonly paths: readonly string[];
  readonly lineCounts: ReadonlyMap<string, number>;
  readonly maxFiles: number;
  readonly maxLines: number;
}): ReviewUnit[] {
  const { paths, lineCounts, maxFiles, maxLines } = input;
  const groups = new Map<string, string[]>();
  for (const path of [...paths].sort()) {
    const key = groupKey(path);
    const list = groups.get(key) ?? [];
    list.push(path);
    groups.set(key, list);
  }
  const units: ReviewUnit[] = [];
  for (const files of groups.values()) {
    let current: { files: string[]; templates: Set<string>; changedLines: number } | null = null;
    const flush = (): void => {
      if (current === null) return;
      const overCap = current.changedLines > maxLines;
      units.push({
        id: `unit-${String(units.length + 1)}`,
        files: current.files,
        templates: [...current.templates].sort(),
        changedLines: current.changedLines,
        overCap
      });
      current = null;
    };
    for (const path of files) {
      const lines = lineCounts.get(path) ?? 0;
      const fits =
        current !== null &&
        current.files.length < maxFiles &&
        current.changedLines + lines <= maxLines;
      if (!fits) {
        flush();
        current = { files: [], templates: new Set<string>(), changedLines: 0 };
      }
      if (current !== null) {
        current.files.push(path);
        current.templates.add(templateFor(path));
        current.changedLines += lines;
      }
    }
    flush();
  }
  return units;
}

function excludedReason(entry: ChangedFile): string {
  return entry.reason ?? 'excluded-path';
}

function readChangedStatus(projectRoot: string): {
  readonly text: string | null;
  readonly reason: string | null;
} {
  const result = spawnSync('git', ['status', '--porcelain', '-uall'], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true
  });
  if (result.error !== undefined) return { text: null, reason: result.error.message };
  if (result.status !== 0) {
    const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
    return { text: null, reason: stderr || `git exited ${String(result.status)}` };
  }
  return { text: typeof result.stdout === 'string' ? result.stdout : '', reason: null };
}

interface ManifestDeps {
  readonly gitReader?: (projectRoot: string) => GitSlice;
  readonly lineCounter?: (projectRoot: string, paths: readonly string[]) => Map<string, number>;
}

interface StatusText {
  readonly text: string | null;
  readonly reason: string | null;
}

function resolveStatus(projectRoot: string, deps: ManifestDeps): StatusText {
  if (deps.gitReader === undefined) return readChangedStatus(projectRoot);
  const git = deps.gitReader(projectRoot);
  return { text: git.changedFiles, reason: git.changedFilesReason };
}

export function buildReviewerManifest(
  input: {
    readonly projectRoot: string;
    readonly rid: string;
    readonly maxFiles?: number;
    readonly maxLines?: number;
  },
  deps: ManifestDeps = {}
): ReviewerUnitsOutcome {
  const { projectRoot, rid } = input;
  if (!REQUEST_ID_PATTERN.test(rid)) {
    return { ok: false, errors: [`invalid rid: ${rid}`], manifest: null };
  }
  const status = resolveStatus(projectRoot, deps);
  if (status.text === null) {
    return {
      ok: false,
      errors: [`working tree could not be read: ${status.reason ?? 'unknown'}`],
      manifest: null
    };
  }
  const entries = parseChangedFiles(status.text);
  const reviewable = entries.filter((entry) => !entry.excluded).map((entry) => entry.path);
  const lineCounts = (deps.lineCounter ?? measureLines)(projectRoot, reviewable);
  const units = splitUnits({
    paths: reviewable,
    lineCounts,
    maxFiles: input.maxFiles ?? REVIEWER_DEFAULT_MAX_FILES,
    maxLines: input.maxLines ?? REVIEWER_DEFAULT_MAX_LINES
  });
  return {
    ok: true,
    errors: [],
    manifest: {
      schemaVersion: 1,
      rid,
      generatedAt: new Date().toISOString(),
      reviewableCount: reviewable.length,
      excluded: entries
        .filter((entry) => entry.excluded)
        .map((entry) => ({ path: entry.path, reason: excludedReason(entry) })),
      units
    }
  };
}

export function writeReviewerManifest(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly rid: string;
  readonly manifest: ReviewerManifest;
}): string {
  if (
    isUnsafePathInput(input.sessionId) ||
    input.sessionId.includes('/') ||
    input.sessionId.includes('\\')
  ) {
    throw new Error(`Invalid session id: ${input.sessionId} (must be a single path segment)`);
  }
  if (!REQUEST_ID_PATTERN.test(input.rid)) throw new Error(`Invalid request id: ${input.rid}`);
  const dir = join(getSessionDir(input.projectRoot, input.sessionId), 'rd');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `reviewer-manifest-${input.rid}.json`);
  writeFileSync(path, `${JSON.stringify(input.manifest, null, 2)}\n`, 'utf8');
  return path;
}
