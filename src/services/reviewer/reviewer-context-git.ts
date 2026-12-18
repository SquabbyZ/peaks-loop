/**
 * reviewer-context-git.ts — the bounded git reads the third-party reviewer's
 * prompt context is assembled from.
 *
 * The working tree is read two ways: `git status --porcelain` names the
 * changed files (including untracked ones), and `git diff` carries the tracked
 * change bodies. A missing repository, a locked index or a hung git process is
 * reported as an absent source, never as a failed review run: the caller turns
 * the reason into context metadata.
 *
 * The diff is scoped to what a review can use. Paperwork and generated trees
 * (`.peaks/**`, lockfiles, `dist/**`, `.stryker-tmp/**`, `.playwright-mcp/**`)
 * and binary blocks are partitioned out before the 2048-byte budget is spent,
 * so a dirty `.peaks/PROJECT.md` cannot crowd out the source hunks. What was
 * excluded or bounded is reported in the slice, not dropped silently.
 */
import { spawnSync } from 'node:child_process';

import type { ReviewerContextDiffMeta } from './reviewer-types.js';

/** Bytes of diff text the context may carry; the assembler uses the same cap. */
export const GIT_DIFF_MAX_BYTES = 2048;

/** Room reserved for the note that names the bound inside the diff body. */
const DIFF_BOUND_NOTE_RESERVE_BYTES = 96;

const DIFF_BOUND_NOTE = '\n[diff bounded: omitted bytes/files are listed in the context metadata]';

/**
 * Paths a review does not need. `.peaks/**` is reviewer paperwork, the
 * lockfiles and build/run trees are generated, and none of them can carry a
 * defect the reviewer should judge.
 */
const EXCLUDED_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /^\.peaks\//,
  /(?:^|\/)(?:\.stryker-tmp|\.playwright-mcp|dist)\//,
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|bun\.lockb?|npm-shrinkwrap\.json)$/,
  /(?:^|\/)[^/]+\.lock$/,
  /(?:^|\/)go\.sum$/
];

export type GitDiffOmission = {
  /** Paths whose diff blocks were not carried into the prompt. */
  files: string[];
  /** UTF-8 bytes those blocks held. */
  bytes: number;
};

export type GitSlice = {
  changedFiles: string | null;
  changedFilesReason: string | null;
  diff: string | null;
  diffReason: string | null;
  /** `scoped-empty` when the tree is dirty but no reviewable path changed. */
  diffState?: 'ok' | 'scoped-empty';
  /** Paths the review scope excluded, with the bytes their diffs held. */
  diffExcluded?: GitDiffOmission;
  /** Paths the deterministic diff budget left out, with the omitted bytes. */
  diffOmitted?: GitDiffOmission;
};

export type ScopedDiff = {
  diff: string;
  state: 'ok' | 'scoped-empty';
  excluded: GitDiffOmission;
  omitted: GitDiffOmission;
};

/** The explicit body for a dirty tree whose reviewable diff scoped away. */
export const SCOPED_EMPTY_DIFF_BODY =
  '(scoped diff is empty: the working tree is dirty, but no reviewable path changed; ' +
  'the excluded paths and bytes are listed in the context metadata)';

/** The prompt body for a git slice, naming an empty scoped diff explicitly. */
export function gitDiffBody(git: GitSlice): string | null {
  if (git.diff === null) return null;
  if (git.diff.length > 0) return git.diff;
  return git.diffState === 'scoped-empty' ? SCOPED_EMPTY_DIFF_BODY : '(no tracked-file diff)';
}

/** Surface the scope's exclusions and omissions, rather than dropping them. */
export function gitDiffMeta(git: GitSlice): ReviewerContextDiffMeta | undefined {
  if (git.diff === null) return undefined;
  return {
    state: git.diffState ?? 'ok',
    excluded: git.diffExcluded?.files ?? [],
    excludedBytes: git.diffExcluded?.bytes ?? 0,
    omitted: git.diffOmitted?.files ?? [],
    omittedBytes: git.diffOmitted?.bytes ?? 0
  };
}

const GIT_MAX_BUFFER_MEGABYTES = 8;
const BYTES_PER_KILOBYTE = 1024;
const GIT_MAX_BUFFER_BYTES = GIT_MAX_BUFFER_MEGABYTES * BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE;
const GIT_TIMEOUT_MS = 10_000;
const UNPARSED_BLOCK = '(unparsed diff header)';

type GitRead = { ok: true; text: string } | { ok: false; reason: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** Decode the longest valid UTF-8 prefix of `bytes` (no replacement char). */
function utf8Prefix(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return text;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let end = maxBytes;
  while (end > 0) {
    try {
      return decoder.decode(bytes.subarray(0, end));
    } catch {
      end -= 1;
    }
  }
  return '';
}

function unquoteGitPath(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"')) return raw;
  return raw
    .slice(1, -1)
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\(["\\])/g, '$1');
}

/** Split `git diff` output into one block per changed file. */
function splitDiffBlocks(diff: string): string[] {
  return diff.split(/^(?=diff --git )/m).filter((block) => block.length > 0);
}

function targetPath(raw: string | undefined, prefix: string): string | null {
  if (raw === undefined) return null;
  const target = unquoteGitPath(raw);
  if (target === '/dev/null' || !target.startsWith(prefix)) return null;
  return target.slice(prefix.length);
}

/** The file a diff block belongs to, or null when the header is unparseable. */
function blockPath(block: string): string | null {
  const plus = /^\+\+\+ (.*)$/m.exec(block);
  const minus = /^--- (.*)$/m.exec(block);
  const header = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/m.exec(block);
  const candidates = [
    targetPath(plus?.[1], 'b/'),
    targetPath(minus?.[1], 'a/'),
    header?.[2] ?? header?.[1] ?? null
  ];
  return candidates.find((candidate) => candidate !== null) ?? null;
}

function isBinaryBlock(block: string): boolean {
  return /^Binary files .* differ$/m.test(block) || /^GIT binary patch$/m.test(block);
}

export function isExcludedReviewPath(path: string): boolean {
  return EXCLUDED_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

function isScopeExcluded(path: string): boolean {
  return isExcludedReviewPath(path);
}

function emptyOmission(): GitDiffOmission {
  return { files: [], bytes: 0 };
}

function partitionDiffBlocks(rawDiff: string): { kept: string[]; excluded: GitDiffOmission } {
  const excluded = emptyOmission();
  const kept: string[] = [];
  for (const block of splitDiffBlocks(rawDiff)) {
    const path = blockPath(block);
    if (path !== null && !isScopeExcluded(path) && !isBinaryBlock(block)) {
      kept.push(block);
      continue;
    }
    excluded.files.push(path ?? UNPARSED_BLOCK);
    excluded.bytes += byteLength(block);
  }
  return { kept, excluded };
}

/** Carry whole blocks in path order; name the block that straddles the cap. */
function boundBlocks(kept: string[]): { diff: string; omitted: GitDiffOmission } {
  const omitted = emptyOmission();
  const bodyBudget = GIT_DIFF_MAX_BYTES - DIFF_BOUND_NOTE_RESERVE_BYTES;
  let body = '';
  for (let index = 0; index < kept.length; index += 1) {
    const block = kept[index] ?? '';
    const room = bodyBudget - byteLength(body);
    if (byteLength(block) <= room) {
      body += block;
      continue;
    }
    if (room > 0) {
      const prefix = utf8Prefix(block, room);
      body += prefix;
      omitted.files.push(blockPath(block) ?? UNPARSED_BLOCK);
      omitted.bytes += byteLength(block) - byteLength(prefix);
    }
    for (const rest of kept.slice(room > 0 ? index + 1 : index)) {
      omitted.files.push(blockPath(rest) ?? UNPARSED_BLOCK);
      omitted.bytes += byteLength(rest);
    }
    break;
  }
  const bounded = `${body}${DIFF_BOUND_NOTE}`;
  return {
    diff:
      byteLength(bounded) <= GIT_DIFF_MAX_BYTES ? bounded : utf8Prefix(bounded, GIT_DIFF_MAX_BYTES),
    omitted
  };
}

/**
 * Partition a raw `git diff` into reviewable blocks, then bound the kept
 * blocks to `GIT_DIFF_MAX_BYTES` in git's deterministic path order. `dirty`
 * is the status read: when the tree has changes but every block was excluded,
 * the empty result is named `scoped-empty` instead of reading as "no diff".
 */
export function scopeWorkingTreeDiff(rawDiff: string, dirty: boolean): ScopedDiff {
  const { kept, excluded } = partitionDiffBlocks(rawDiff);
  const keptBytes = kept.reduce((total, block) => total + byteLength(block), 0);
  if (keptBytes <= GIT_DIFF_MAX_BYTES) {
    return {
      diff: kept.join(''),
      state: kept.length === 0 && dirty ? 'scoped-empty' : 'ok',
      excluded,
      omitted: emptyOmission()
    };
  }
  return { ...boundBlocks(kept), state: 'ok', excluded };
}

function runGit(projectRoot: string, args: string[]): GitRead {
  const result = spawnSync('git', args, {
    cwd: projectRoot,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER_BYTES,
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true
  });
  if (result.error !== undefined) return { ok: false, reason: messageOf(result.error) };
  if (result.status !== 0) {
    const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
    return {
      ok: false,
      reason: stderr.length > 0 ? stderr : `git exited ${String(result.status)}`
    };
  }
  return { ok: true, text: typeof result.stdout === 'string' ? result.stdout : '' };
}

/** Read the working tree, naming each half that could not be read. */
export function readGitSlice(projectRoot: string): GitSlice {
  const status = runGit(projectRoot, ['status', '--porcelain']);
  if (!status.ok) {
    return {
      changedFiles: null,
      changedFilesReason: status.reason,
      diff: null,
      diffReason: status.reason
    };
  }
  const diff = runGit(projectRoot, ['diff', '--no-color', '--no-ext-diff']);
  if (!diff.ok) {
    return {
      changedFiles: status.text,
      changedFilesReason: null,
      diff: null,
      diffReason: diff.reason
    };
  }
  const dirty = status.text.trim().length > 0;
  const scoped = scopeWorkingTreeDiff(diff.text, dirty);
  return {
    changedFiles: status.text,
    changedFilesReason: null,
    diff: scoped.diff,
    diffReason: null,
    diffState: scoped.state,
    diffExcluded: scoped.excluded,
    diffOmitted: scoped.omitted
  };
}
