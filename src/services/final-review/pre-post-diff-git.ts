import { execFileSync } from 'node:child_process';

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const MAX_BUFFER_MB = 32;
const MAX_BUFFER_BYTES = MAX_BUFFER_MB * BYTES_PER_MB;
const GIT_NOT_FOUND_EXIT = 1;

export interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly detail: string;
}

/**
 * Run git read-only. Exit code 1 is `grep`-found-nothing and `merge-base`-no-
 * common-ancestor, which are answers rather than failures — every caller
 * therefore checks the CONTENT it needs (`ok` alone is never enough for a ref).
 */
export function runGit(cwd: string, args: readonly string[]): GitRun {
  try {
    const stdout = execFileSync('git', [...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_BUFFER_BYTES,
      windowsHide: true
    });
    return { ok: true, stdout, detail: '' };
  } catch (error) {
    const failure = error as {
      status?: number;
      stdout?: Buffer | string;
      stderr?: Buffer | string;
      message?: string;
    };
    const stdout = failure.stdout === undefined ? '' : String(failure.stdout);
    const stderr = failure.stderr === undefined ? '' : String(failure.stderr);
    if (failure.status === GIT_NOT_FOUND_EXIT) return { ok: true, stdout, detail: stderr.trim() };
    return { ok: false, stdout: '', detail: (stderr || failure.message || '').trim() };
  }
}

export function lines(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Sum of the `N` in `git grep -c`'s `<rev>:<path>:N` / `<path>:N` lines. */
export function sumGrepCounts(stdout: string): number {
  let total = 0;
  for (const line of lines(stdout)) {
    const count = Number.parseInt(line.slice(line.lastIndexOf(':') + 1), 10);
    if (Number.isInteger(count)) total += count;
  }
  return total;
}

export interface BaseResolution {
  readonly ok: boolean;
  readonly ref: string;
  readonly label: string;
  readonly reason: string;
}

/**
 * The baseline. An explicit `--base` wins; otherwise the merge-base with the
 * upstream default branch (the point the current work forked from), and
 * `HEAD~1` only as a last resort for a repo with no upstream.
 *
 * `origin/main` alone was not enough: a repository whose default branch is
 * `master`, or a `clone --depth 1` that never writes `origin/HEAD`, resolved
 * NOTHING — and with the availability gate in place that means the dimension
 * can never pass for reasons that have nothing to do with the work under
 * review. `origin/master` is therefore tried too, and when every candidate
 * fails the reason names the way out instead of leaving the operator with a
 * silent dead end.
 */
export function resolveBaseRef(repoRoot: string, explicit?: string): BaseResolution {
  if (explicit !== undefined && explicit.trim() !== '') {
    const requested = explicit.trim();
    const resolved = runGit(repoRoot, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${requested}^{commit}`
    ]);
    if (resolved.stdout.trim() !== '') {
      return { ok: true, ref: resolved.stdout.trim(), label: requested, reason: '' };
    }
    return {
      ok: false,
      ref: '',
      label: requested,
      reason: `the requested --base ref "${requested}" does not resolve to a commit in this repository`
    };
  }

  const tried: string[] = [];
  for (const upstream of ['origin/HEAD', 'origin/main', 'origin/master']) {
    tried.push(`${upstream} (merge-base)`);
    const mergeBase = runGit(repoRoot, ['merge-base', 'HEAD', upstream]);
    if (mergeBase.stdout.trim() !== '') {
      return { ok: true, ref: mergeBase.stdout.trim(), label: upstream, reason: '' };
    }
  }

  tried.push('HEAD~1');
  const previous = runGit(repoRoot, ['rev-parse', '--verify', '--quiet', 'HEAD~1^{commit}']);
  if (previous.stdout.trim() !== '') {
    return { ok: true, ref: previous.stdout.trim(), label: 'HEAD~1', reason: '' };
  }

  return {
    ok: false,
    ref: '',
    label: '',
    reason:
      `no usable base ref: none of ${tried.join(', ')} resolved against HEAD. ` +
      'Pass an explicit base with --base <ref> (a branch, a tag, or a commit sha) ' +
      'to compare against the point this work started from'
  };
}
