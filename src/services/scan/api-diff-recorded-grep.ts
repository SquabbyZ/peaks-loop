// src/services/scan/api-diff-recorded-grep.ts
//
// The candidate name-grep for `peaks scan api-diff`: every changed field name
// is searched across the consumer's source and non-TS assets. Split out of
// `api-diff-recorded.ts`, which re-exports this module's public surface.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { toDisplayPath, type CandidateMention } from './api-diff-types.js';

export const MAX_CANDIDATE_NAMES = 100;
const MAX_HITS_PER_NAME = 5;
const BYTES_PER_KB = 1024;
const MAX_SCAN_FILE_BYTES = 2 * BYTES_PER_KB * BYTES_PER_KB;
const MAX_SCAN_DEPTH = 12;
const SCAN_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.json', '.html'];
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.output',
  '.peaks',
  '.turbo',
  '.cache',
  '__pycache__'
]);

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readTextOr(file: string, fallback: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
}

function collectScanFiles(root: string, out: string[], depth: number): void {
  if (depth > MAX_SCAN_DEPTH) return;
  for (const entry of (() => {
    try {
      return readdirSync(root, { withFileTypes: true });
    } catch {
      return [];
    }
  })()) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collectScanFiles(join(root, entry.name), out, depth + 1);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SCAN_EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) continue;
    const file = join(root, entry.name);
    let size = Number.MAX_SAFE_INTEGER;
    try {
      size = statSync(file).size;
    } catch (error: unknown) {
      void error; // Unreadable files are skipped by the size guard below, not by throwing.
    }
    if (size <= MAX_SCAN_FILE_BYTES) out.push(file);
  }
}

// The scan state one file's line-by-line collection shares.
type LineHits = {
  pattern: RegExp;
  display: string;
  hits: Map<string, { file: string; line: number }[]>;
};

// Collect the hits of one already-read line, returning true when a bucket
// overflowed. Split out so the scan loop stays a small function.
function collectLineHits(line: string, lineNumber: number, ctx: LineHits): boolean {
  let truncated = false;
  ctx.pattern.lastIndex = 0;
  let match = ctx.pattern.exec(line);
  while (match !== null) {
    const name = match[1] ?? '';
    const bucket = ctx.hits.get(name) ?? [];
    const already = bucket.some((hit) => hit.file === ctx.display && hit.line === lineNumber);
    if (!already) {
      if (bucket.length < MAX_HITS_PER_NAME) {
        bucket.push({ file: ctx.display, line: lineNumber });
        ctx.hits.set(name, bucket);
      } else {
        // A truncated list must say so, or it reads as the complete set.
        truncated = true;
      }
    }
    match = ctx.pattern.exec(line);
  }
  return truncated;
}

/**
 * Greps every candidate name across the consumer's source and non-TS assets.
 * Over-reports (test fixtures, unrelated identifiers) and under-reports (i18n
 * keys, AntD `columns` arrays, monorepo barrels) — the report says so.
 *
 * `exclude` carries the OpenAPI document itself: it is the input, not a change
 * site, and every field name would otherwise match on its own definition line.
 */
export function grepCandidateMentions(
  projectRoot: string,
  names: readonly string[],
  exclude: readonly string[] = []
): { mentions: CandidateMention[]; truncated: boolean; hitsTruncated: boolean } {
  const ordered = [...new Set(names)].sort((a, b) => b.length - a.length);
  const truncated = ordered.length > MAX_CANDIDATE_NAMES;
  const capped = ordered.slice(0, MAX_CANDIDATE_NAMES);
  let hitsTruncated = false;
  if (capped.length === 0) return { mentions: [], truncated: false, hitsTruncated: false };

  const skip = new Set(exclude.map((file) => resolve(file)));
  const hits = new Map<string, { file: string; line: number }[]>();
  const pattern = new RegExp(`\\b(${capped.map(escapeRegex).join('|')})\\b`, 'g');
  const files: string[] = [];
  collectScanFiles(projectRoot, files, 0);

  for (const file of files) {
    if (skip.has(resolve(file))) continue;
    const text = readTextOr(file, '');
    if (text === '') continue;
    const display = toDisplayPath(projectRoot, file);
    const lines = text.split(/\r?\n/);
    const lineHits = { pattern, display, hits };
    for (let index = 0; index < lines.length; index += 1) {
      if (collectLineHits(lines[index] ?? '', index + 1, lineHits)) {
        hitsTruncated = true;
      }
    }
  }

  const mentions = capped
    .filter((name) => hits.has(name))
    .map((name) => ({ confidence: 'candidate' as const, name, hits: hits.get(name) ?? [] }));
  return { mentions, truncated, hitsTruncated };
}
