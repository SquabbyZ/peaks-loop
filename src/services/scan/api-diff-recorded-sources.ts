// src/services/scan/api-diff-recorded-sources.ts
//
// Source discovery for `peaks scan api-diff`: the most recent
// `mock-plan.md`, the recorded `*-api.types.ts` files, and the TXT handoff's
// `## API Migration` endpoint list. Split out of `api-diff-recorded.ts`, which
// re-exports this module's public surface.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import type { Method, RecordedEndpoint } from './api-diff-types.js';

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function listFiles(dir: string, suffix: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

function mtimeOf(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return -1;
  }
}

function readTextOr(file: string, fallback: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

function newest(files: readonly string[]): string | null {
  let best: string | null = null;
  let bestMtime = -1;
  for (const file of files) {
    const mtime = mtimeOf(file);
    if (mtime > bestMtime) {
      bestMtime = mtime;
      best = file;
    }
  }
  return best;
}

/** Source 1: the most recent `.peaks/_runtime/<sid>/rd/mock-plan.md`. */
export function findMockPlan(projectRoot: string): string | null {
  const runtime = defaultStateRoot(projectRoot);
  const candidates = listDirs(runtime)
    .map((sid) => join(runtime, sid, 'rd', 'mock-plan.md'))
    .filter((file) => mtimeOf(file) >= 0);
  return newest(candidates);
}

/** Pulls the file paths a mock plan records (backticked or whitespace-delimited). */
export function extractMockPlanPaths(source: string): string[] {
  const paths = new Set<string>();
  const pattern = /`([^`\s]+\.(?:ts|tsx|js|jsx))`|(?:^|[\s(])([\w./@-]+\.(?:ts|tsx|js|jsx))/gm;
  for (const match of source.matchAll(pattern)) {
    const value = match[1] ?? match[2];
    if (value !== undefined) paths.add(value);
  }
  return [...paths];
}

/** Source 2: recorded interface files — mock-plan-named plus the prescribed `src/services/types/*-api.types.ts` layout. */
export function findRecordedInterfaceFiles(projectRoot: string, mockPlan: string | null): string[] {
  const files = new Set<string>();
  if (mockPlan !== null) {
    for (const raw of extractMockPlanPaths(readTextOr(mockPlan, ''))) {
      if (!raw.endsWith('-api.types.ts')) continue;
      const absolute = resolve(projectRoot, raw);
      if (mtimeOf(absolute) >= 0) files.add(absolute);
    }
  }
  for (const file of listFiles(join(projectRoot, 'src', 'services', 'types'), '-api.types.ts'))
    files.add(file);
  return [...files].sort();
}

/** Source 3: the newest TXT handoff that actually carries an `## API Migration` section. */
export function findHandoffWithApiMigration(projectRoot: string): string | null {
  const runtime = defaultStateRoot(projectRoot);
  const candidates: string[] = [];
  for (const sid of listDirs(runtime))
    candidates.push(...listFiles(join(runtime, sid, 'txt'), '.md'));
  const withSection = candidates.filter((file) =>
    /^##\s+API Migration\s*$/m.test(readTextOr(file, ''))
  );
  return newest(withSection);
}

/** Parses the `## API Migration` body for `<METHOD> <path>` pairs. */
export function parseHandoffEndpoints(source: string): RecordedEndpoint[] {
  const heading = /^##\s+API Migration\s*$/m.exec(source);
  if (!heading) return [];
  const rest = source.slice(heading.index + heading[0].length);
  const nextHeading = /^##\s+/m.exec(rest);
  const body = nextHeading ? rest.slice(0, nextHeading.index) : rest;
  const seen = new Set<string>();
  const endpoints: RecordedEndpoint[] = [];
  const pattern = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s`)\]|,;]*)/gi;
  for (const match of body.matchAll(pattern)) {
    const method = (match[1] ?? '').toLowerCase() as Method;
    const path = (match[2] ?? '').replace(/[.,;:]+$/, '').replace(/\/+$/, '') || '/';
    const key = `${method} ${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    endpoints.push({ method, path });
  }
  return endpoints;
}
