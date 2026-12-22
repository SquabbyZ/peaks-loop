/**
 * Change-id extraction for `peaks workspace migrate`.
 *
 * Split out of `migrate-service.ts`. The 4-tier heuristic is: filename
 * regex → content H1 → body frontmatter → per-session fallback to the most
 * recent `rd/requests/` entry. Tier functions run in order and the first
 * non-null result wins.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathExists } from 'peaks-loop-shared/fs';

import type { MigrateFilePlan } from './migrate-types.js';

/**
 * Tier 1 — filename regex: REQUIRES a 1-3 digit number prefix.
 * 4-digit year prefixes (e.g. `2026-...`) are part of the change-id,
 * NOT a sequence number, so they don't trigger tier 1.
 *
 * `tech-doc.md`                                →  null  (no number prefix; fall through)
 */
const FILENAME_CHANGE_ID_RE = /^\d{1,3}-([A-Za-z0-9][A-Za-z0-9._-]*)\.md$/;

/** Tier 2 — content H1: `# Tech Doc: <change-id>`, `# Code Review <change-id>`,
 * `# QA Security Findings: <change-id>`, `# Project Scan: <name>`, etc.
 * The exact prefix varies by file role and the slice's life stage, so
 * we match "H1 ends with `: <something>`" OR "H1 starts with a known
 * role prefix and ends with an identifier".
 */
const H1_CHANGE_ID_PATTERNS: Array<{
  test: (h1: string) => boolean;
  extract: (h1: string) => string | null;
}> = [
  // "# Tech Doc: <change-id>" / "# Tech Doc — RD <change-id>"
  {
    test: (h) => /^#\s*Tech\s*Doc[\s:—–-]+(?:RD\s+)?(.+)$/i.test(h),
    extract: (h) => /^#\s*Tech\s*Doc[\s:—–-]+(?:RD\s+)?(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# Code Review <change-id>"
  {
    test: (h) => /^#\s*Code\s+Review\s+(.+)$/i.test(h),
    extract: (h) => /^#\s*Code\s+Review\s+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# Security Review <change-id>" / "# Security Review: <change-id>"
  {
    test: (h) => /^#\s*Security\s+Review[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*Security\s+Review[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# Bug Analysis: <change-id>" / "# Bug Analysis — <change-id>"
  {
    test: (h) => /^#\s*Bug\s+Analysis[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*Bug\s+Analysis[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# Performance Baseline" / "# Perf Baseline" / "# Perf Baseline: <slice>"
  { test: (h) => /^#\s*(?:Performance|Perf)\s+Baseline(?:\s*:.*)?$/i.test(h), extract: () => null },
  // "# Project Scan: <name>" → cross-cutting, returns the name but caller treats as cross-cutting
  { test: (h) => /^#\s*Project\s+Scan(?:\s*:.*)?$/i.test(h), extract: () => null },
  // "# Handoff: <slice>" / "# Handoff — RD <slice>"
  {
    test: (h) => /^#\s*Handoff[\s:—–-]+(?:RD\s+)?(.+)$/i.test(h),
    extract: (h) => /^#\s*Handoff[\s:—–-]+(?:RD\s+)?(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# Test Cases: <slice>" / "# Test Report: <slice>" / "# Security Findings: <slice>"
  {
    test: (h) => /^#\s*(?:Test\s+Cases|Test\s+Report|Security\s+Findings)[\s:—–-]+(.+)$/i.test(h),
    extract: (h) =>
      /^#\s*(?:Test\s+Cases|Test\s+Report|Security\s+Findings)[\s:—–-]+(.+)$/i
        .exec(h)?.[1]
        ?.trim() ?? null
  },
  // "# PRD Request <change-id>" / "# PRD Request: <change-id>" (legacy request artifact H1)
  {
    test: (h) => /^#\s*PRD\s+Request[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*PRD\s+Request[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# RD Request <change-id>" / "# RD Request: <change-id>" (legacy RD request artifact H1)
  {
    test: (h) => /^#\s*RD\s+Request[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*RD\s+Request[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# QA Request <change-id>" / "# QA Request: <change-id>"
  {
    test: (h) => /^#\s*QA\s+Request[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*QA\s+Request[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  },
  // "# UI Request <change-id>" / "# SC Request <change-id>"
  {
    test: (h) => /^#\s*(?:UI|SC)\s+Request[\s:—–-]+(.+)$/i.test(h),
    extract: (h) => /^#\s*(?:UI|SC)\s+Request[\s:—–-]+(.+)$/i.exec(h)?.[1]?.trim() ?? null
  }
];

/** Tier 3 — body frontmatter: `- rid: <change-id>` OR `- linked-rd: .peaks/_runtime/<sid>/<role>/<num>-<change-id>.md`
 * The legacy request artifact template writes `- rid:` and the linked-* lines.
 */
const FRONTMATTER_RID_RE = /^-\s*rid\s*:\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*$/m;
const FRONTMATTER_LINKED_RE =
  /-\s*linked-(?:prd|rd|qa|sc|ui)\s*:\s*\.peaks\/(?:[^/]+\/){2,}\d+[-/]([A-Za-z0-9][A-Za-z0-9._-]*)\.md/m;

export interface ExtractedChangeId {
  sessionId: string;
  source: Exclude<MigrateFilePlan['source'], 'cross-cutting' | null>;
}

/** Try the 4 tiers in order and return the first non-null result. */
export function extractChangeId(
  fileName: string,
  content: string | null,
  fallbackChangeId: string | null
): ExtractedChangeId | null {
  return (
    fromFilename(fileName) ??
    fromContentH1(content) ??
    fromFrontmatter(content) ??
    fromFallback(fallbackChangeId)
  );
}

/** Tier 1: the filename's numeric prefix. */
function fromFilename(fileName: string): ExtractedChangeId | null {
  const m = FILENAME_CHANGE_ID_RE.exec(fileName);
  return m && m[1] && m[1].length > 0 ? { sessionId: m[1], source: 'filename-regex' } : null;
}

/** Tier 2: the first H1 line matched against the known role prefixes. */
function fromContentH1(content: string | null): ExtractedChangeId | null {
  if (content === null) return null;
  const h1Match = content.split(/\r?\n/, 1)[0] ?? '';
  for (const { test, extract } of H1_CHANGE_ID_PATTERNS) {
    if (test(h1Match)) {
      const cid = extract(h1Match);
      if (cid !== null) {
        return { sessionId: cid, source: 'content-h1' };
      }
    }
  }
  return null;
}

/** Tier 3: `- rid:` first, then a `- linked-*:` line. */
function fromFrontmatter(content: string | null): ExtractedChangeId | null {
  if (content === null) return null;
  const ridMatch = FRONTMATTER_RID_RE.exec(content);
  if (ridMatch && ridMatch[1]) {
    return { sessionId: ridMatch[1], source: 'content-frontmatter' };
  }
  const linkedMatch = FRONTMATTER_LINKED_RE.exec(content);
  if (linkedMatch && linkedMatch[1]) {
    return { sessionId: linkedMatch[1], source: 'content-frontmatter' };
  }
  return null;
}

/** Tier 4: the per-session fallback change-id. */
function fromFallback(fallbackChangeId: string | null): ExtractedChangeId | null {
  return fallbackChangeId !== null
    ? { sessionId: fallbackChangeId, source: 'session-fallback' }
    : null;
}

/** Per-session fallback: read every file under `<session>/rd/requests/` and
 * pick the most-recent (by filename lexicographic order, which puts newer
 * 3-digit prefixes later) and extract its change-id. If the session has
 * no rd/requests/ at all, returns null. */
export async function deriveFallbackChangeId(sessionPath: string): Promise<string | null> {
  const requestsPath = join(sessionPath, 'rd', 'requests');
  if (!(await pathExists(requestsPath))) return null;
  const files = await readdir(requestsPath, { withFileTypes: true });
  const requestFiles = files
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort()
    .reverse(); // most-recent first
  for (const fileName of requestFiles) {
    const content = await readFile(join(requestsPath, fileName), 'utf8').catch(() => null);
    const extracted = extractChangeId(fileName, content, null);
    if (extracted !== null) return extracted.sessionId;
  }
  return null;
}
