/**
 * reviewer-context.ts — assemble the real slice context the third-party
 * reviewer's prompt is built from.
 *
 * The prompt window is 8192 bytes (`reviewer-service.ts` slices at that
 * limit). This module fills it deterministically: the RD request artifact,
 * the PRD handoff, the changed-file list and the working-tree diff, each with
 * its own cap, cut at a UTF-8 boundary, and annotated when a section had to
 * be omitted. A missing source is recorded as an absence, never as a failed
 * run.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listDirectories } from 'peaks-loop-shared/fs';

import { runtimeRoot } from '../../shared/runtime-root.js';
import { REQUEST_ID_PATTERN, showRequestArtifact } from '../artifacts/request-artifact-service.js';
import { resolveHandoffPath } from '../prd/handoff-service.js';
import { getSessionDir, isSinglePathSegment } from '../session/getSessionDir.js';
import { deriveModelFamily } from './model-family.js';
import { readGitSlice, gitDiffBody, gitDiffMeta, type GitSlice } from './reviewer-context-git.js';
import type { ReviewerContextMeta, ReviewerContextTruncation } from './reviewer-types.js';

/** The service caps the context at 8192 bytes; stay inside the same window. */
export const REVIEWER_CONTEXT_LIMIT_BYTES = 8192;
const MIN_SECTION_BYTES = 80;
const TRUNCATION_NOTE_RESERVE = 80;

type SourceKey = 'rd-request' | 'prd-handoff' | 'changed-files' | 'git-diff';

type RawSource = {
  key: SourceKey;
  title: string;
  cap: number;
  path: string | null;
  body: string | null;
  reason: string | null;
};

type FileRead = { text: string | null; reason: string | null };

export type ReviewerContextAssembly = {
  text: string;
  meta: ReviewerContextMeta;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** Decode the longest valid UTF-8 prefix of `bytes` (no replacement char). */
function decodeUtf8Prefix(bytes: Buffer): string {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let end = bytes.length;
  while (end > 0) {
    try {
      return decoder.decode(bytes.subarray(0, end));
    } catch {
      end -= 1;
    }
  }
  return '';
}

/** Cut to `maxBytes` at a UTF-8 boundary and say how much was dropped. */
export function truncateUtf8(
  text: string,
  maxBytes: number
): { text: string; totalBytes: number; includedBytes: number; truncated: boolean } {
  const totalBytes = byteLength(text);
  if (totalBytes <= maxBytes) {
    return { text, totalBytes, includedBytes: totalBytes, truncated: false };
  }
  const bodyBudget = Math.max(0, maxBytes - TRUNCATION_NOTE_RESERVE);
  const sliced = decodeUtf8Prefix(Buffer.from(text, 'utf8').subarray(0, bodyBudget));
  const includedBytes = byteLength(sliced);
  const note = `\n[truncated: showed ${String(includedBytes)} of ${String(totalBytes)} bytes]`;
  return { text: `${sliced}${note}`, totalBytes, includedBytes, truncated: true };
}

function readTextFile(path: string): FileRead {
  if (!existsSync(path)) return { text: null, reason: 'not found' };
  try {
    return { text: readFileSync(path, 'utf8'), reason: null };
  } catch (error) {
    return { text: null, reason: `unreadable (${messageOf(error)})` };
  }
}

async function sessionIds(projectRoot: string, sessionId: string | undefined): Promise<string[]> {
  if (sessionId !== undefined) return [sessionId];
  const root = runtimeRoot(projectRoot).dir();
  if (!existsSync(root)) return [];
  try {
    return (await listDirectories(root)).filter(isSinglePathSegment);
  } catch {
    return [];
  }
}

async function readRequestSource(
  projectRoot: string,
  rid: string,
  sessionId: string | undefined
): Promise<RawSource> {
  const base = { key: 'rd-request' as const, title: 'RD request artifact', cap: 3072 };
  try {
    const found = await showRequestArtifact({
      projectRoot,
      role: 'rd',
      requestId: rid,
      ...(sessionId !== undefined ? { sessionId } : {})
    });
    if (found === null) return { ...base, path: null, body: null, reason: 'not found' };
    return { ...base, path: found.path, body: found.content, reason: null };
  } catch (error) {
    return { ...base, path: null, body: null, reason: `not readable (${messageOf(error)})` };
  }
}

function readHandoffSource(
  projectRoot: string,
  rid: string,
  sessionIdsToScan: string[]
): RawSource {
  const base = { key: 'prd-handoff' as const, title: 'PRD handoff', cap: 2048 };
  for (const sid of sessionIdsToScan) {
    let path: string | null = null;
    try {
      path = resolveHandoffPath({ projectRoot, sessionId: sid, requestId: rid });
    } catch {
      continue;
    }
    if (path === null) continue;
    const read = readTextFile(path);
    if (read.text !== null) return { ...base, path, body: read.text, reason: null };
  }
  return { ...base, path: null, body: null, reason: 'not found' };
}

function findKarpathyReview(
  projectRoot: string,
  rid: string,
  sessionIdsToScan: string[]
): { path: string; body: string } | null {
  if (!REQUEST_ID_PATTERN.test(rid)) return null;
  const names = [`karpathy-review-${rid}.json`, `karpathy-review-${rid}.md`, 'karpathy-review.md'];
  for (const sid of sessionIdsToScan) {
    let dir: string;
    try {
      dir = join(getSessionDir(projectRoot, sid), 'rd');
    } catch {
      continue;
    }
    for (const name of names) {
      const path = join(dir, name);
      if (!existsSync(path)) continue;
      const read = readTextFile(path);
      if (read.text !== null) return { path, body: read.text };
    }
  }
  return null;
}

/**
 * Parse the family the karpathy review declares, from either the JSON sibling
 * or the markdown's `- modelFamily:` line. Unknown derivations are reported as
 * `null` (not comparable) rather than as a distinct family.
 */
export function parseKarpathyFamily(content: string): string | null {
  const match = /\bmodelFamily\b["']?\s*[:=]\s*["']?([^\n"',]+)/i.exec(content);
  if (match === null) return null;
  const raw = match[1]?.trim() ?? '';
  const token = raw.split(/[\s(]/)[0] ?? '';
  if (token.length === 0) return null;
  const derived = deriveModelFamily(token).modelFamily;
  return derived.startsWith('unknown-') ? null : derived;
}

function gitSources(git: GitSlice): RawSource[] {
  const changed = git.changedFiles;
  const changedBody =
    changed === null ? null : changed.trim().length === 0 ? '(no changed files)' : changed.trim();
  return [
    {
      key: 'changed-files',
      title: 'Changed files (git status --porcelain)',
      cap: 1024,
      path: null,
      body: changedBody,
      reason: git.changedFilesReason
    },
    {
      key: 'git-diff',
      title: 'Working-tree diff (git diff)',
      cap: 2048,
      path: null,
      body: gitDiffBody(git),
      reason: git.diffReason
    }
  ];
}

function renderContext(
  header: string,
  sources: RawSource[],
  truncated: ReviewerContextTruncation[]
): string {
  let remaining = REVIEWER_CONTEXT_LIMIT_BYTES - byteLength(header);
  const parts: string[] = [header];
  for (const source of sources) {
    if (source.body === null) continue;
    const prefix = `\n## ${source.title}\n`;
    const budget = Math.min(source.cap, remaining - byteLength(prefix));
    if (budget < MIN_SECTION_BYTES) {
      truncated.push({ source: source.key, totalBytes: byteLength(source.body), includedBytes: 0 });
      continue;
    }
    const cut = truncateUtf8(source.body, budget);
    const section = `${prefix}${cut.text}\n`;
    parts.push(section);
    remaining -= byteLength(section);
    if (cut.truncated) {
      truncated.push({
        source: source.key,
        totalBytes: cut.totalBytes,
        includedBytes: cut.includedBytes
      });
    }
  }
  const joined = parts.join('');
  return byteLength(joined) <= REVIEWER_CONTEXT_LIMIT_BYTES
    ? joined
    : truncateUtf8(joined, REVIEWER_CONTEXT_LIMIT_BYTES).text;
}

function absentLabel(source: RawSource): string {
  return `${source.key} (${source.reason ?? 'not found'})`;
}

/**
 * Read every source, then render the bounded prompt context. The git reader
 * is injectable so unit tests do not need a real repository.
 */
export async function assembleReviewerContext(
  input: { projectRoot: string; rid: string; sessionId?: string },
  deps: { gitReader?: (projectRoot: string) => GitSlice } = {}
): Promise<ReviewerContextAssembly> {
  const scan = await sessionIds(input.projectRoot, input.sessionId);
  const request = await readRequestSource(input.projectRoot, input.rid, input.sessionId);
  const handoff = readHandoffSource(input.projectRoot, input.rid, scan);
  const karpathy = findKarpathyReview(input.projectRoot, input.rid, scan);
  const karpathyFamily = karpathy === null ? null : parseKarpathyFamily(karpathy.body);
  const git = (deps.gitReader ?? readGitSlice)(input.projectRoot);
  const sources = [request, handoff, ...gitSources(git)];
  const present = sources.filter((s) => s.body !== null).map((s) => s.key);
  const absent = sources.filter((s) => s.body === null).map(absentLabel);
  const truncated: ReviewerContextTruncation[] = [];
  const diff = gitDiffMeta(git);
  const header = [
    '# Slice context',
    '',
    `rid: ${input.rid}`,
    `sessionId: ${input.sessionId ?? 'unresolved'}`,
    `karpathyFamily: ${karpathyFamily ?? 'unknown'}`,
    `absent sources: ${absent.length === 0 ? 'none' : absent.join('; ')}`,
    ''
  ].join('\n');
  return {
    text: renderContext(header, sources, truncated),
    meta: {
      present,
      absent,
      truncated,
      karpathyFamily,
      ...(diff !== undefined ? { diff } : {})
    }
  };
}
