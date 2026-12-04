/**
 * reviewer-context-git.ts — the bounded git reads the third-party reviewer's
 * prompt context is assembled from.
 *
 * The working tree is read two ways: `git status --porcelain` names the
 * changed files (including untracked ones), and `git diff` carries the tracked
 * change bodies. A missing repository, a locked index or a hung git process is
 * reported as an absent source, never as a failed review run: the caller turns
 * the reason into context metadata.
 */
import { spawnSync } from 'node:child_process';

export type GitSlice = {
  changedFiles: string | null;
  changedFilesReason: string | null;
  diff: string | null;
  diffReason: string | null;
};

const GIT_MAX_BUFFER_MEGABYTES = 8;
const BYTES_PER_KILOBYTE = 1024;
const GIT_MAX_BUFFER_BYTES = GIT_MAX_BUFFER_MEGABYTES * BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE;
const GIT_TIMEOUT_MS = 10_000;

type GitRead = { ok: true; text: string } | { ok: false; reason: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  return {
    changedFiles: status.text,
    changedFilesReason: null,
    diff: diff.ok ? diff.text : null,
    diffReason: diff.ok ? null : diff.reason
  };
}
