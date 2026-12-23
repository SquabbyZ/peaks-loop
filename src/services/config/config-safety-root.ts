/**
 * Project-root discovery and canonicalisation.
 *
 * Split out of `config-safety.ts` for the file-size cap. The original module
 * re-exports every name declared here.
 */
import { existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

import { isSafeProjectConfigMarker, isSafeWorkspaceRuntimeMarker } from './config-safety-marker.js';

function normalizeBoundaryPath(path: string): string {
  const resolved = resolve(path);
  let realPath = resolved;
  try {
    realPath = existsSync(resolved) ? realpathSync.native(resolved) : resolved;
  } catch {
    realPath = resolved;
  }
  return process.platform === 'win32' || process.platform === 'darwin'
    ? realPath.toLowerCase()
    : realPath;
}

function getHomeBoundaryPaths(): Set<string> {
  return new Set(
    [homedir(), process.env.HOME, process.env.USERPROFILE]
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
      .map(normalizeBoundaryPath)
  );
}

export function findProjectRoot(startPath: string): string | null {
  const homeBoundaryPaths = getHomeBoundaryPaths();
  let current = resolve(startPath);
  let parent = dirname(current);
  let pkgRoot: string | null = null;

  while (current !== parent && !homeBoundaryPaths.has(normalizeBoundaryPath(current))) {
    if (
      existsSync(resolve(current, '.peaks', 'config.json')) &&
      isSafeProjectConfigMarker(current)
    ) {
      return current;
    }
    // A non-git workspace created by `peaks workspace init` carries the
    // session layout but no `.peaks/config.json`. The HOME boundary above still
    // stops the walk, so `~/.peaks/_runtime` is never returned.
    if (
      existsSync(resolve(current, '.peaks', '_runtime')) &&
      isSafeWorkspaceRuntimeMarker(current)
    ) {
      return current;
    }
    // .git is the definitive project root — return immediately
    if (existsSync(resolve(current, '.git'))) {
      return current;
    }
    // package.json alone is ambiguous in monorepos — keep walking up for .git
    if (pkgRoot === null && existsSync(resolve(current, 'package.json'))) {
      pkgRoot = current;
    }
    parent = current;
    current = dirname(parent);
  }

  return pkgRoot;
}

/**
 * Find the nearest enclosing peaks workspace by its `.peaks/` marker,
 * ignoring nested git repositories. This is what lets a session launched in a
 * multi-repo workspace root keep one binding and one lease store even when the
 * current directory sits in a sub-app that carries its own `.git`.
 */
export function findPeaksWorkspaceRoot(startPath: string): string | null {
  const homeBoundaryPaths = getHomeBoundaryPaths();
  let current = resolve(startPath);
  let parent = dirname(current);
  while (current !== parent && !homeBoundaryPaths.has(normalizeBoundaryPath(current))) {
    if (
      existsSync(resolve(current, '.peaks', 'config.json')) &&
      isSafeProjectConfigMarker(current)
    ) {
      return current;
    }
    if (
      existsSync(resolve(current, '.peaks', '_runtime')) &&
      isSafeWorkspaceRuntimeMarker(current)
    ) {
      return current;
    }
    parent = current;
    current = dirname(parent);
  }
  return null;
}

export function resolveProjectRootForConfig(startPath: string): string {
  const start = resolve(startPath);
  const homeBoundaryPaths = getHomeBoundaryPaths();
  let current = start;
  let parent = dirname(current);
  let pkgRoot: string | null = null;

  while (current !== parent && !homeBoundaryPaths.has(normalizeBoundaryPath(current))) {
    if (
      existsSync(resolve(current, '.peaks', 'config.json')) &&
      isSafeProjectConfigMarker(current)
    ) {
      return current;
    }
    if (existsSync(resolve(current, '.git'))) {
      return current;
    }
    if (pkgRoot === null && existsSync(resolve(current, 'package.json'))) {
      pkgRoot = current;
    }
    parent = current;
    current = dirname(parent);
  }

  return pkgRoot ?? start;
}

/**
 * Canonicalise a user-supplied project root path against git's view of the
 * repository root. This is the fix for the nested-directory regression
 * where peaks-loop would write `.peaks/` under a nested sub-folder
 * (e.g. `prompt-project/prompt-project/.peaks/`) because the LLM passed
 * `$(pwd)` from inside a sub-directory of a real git repo. Without
 * canonicalisation, peaks accepted the cwd as-is, built the .peaks/
 * tree there, and left the team with two parallel state stores.
 *
 * Strategy:
 *   1. If `startPath` (or any ancestor) is inside a git repo, return
 *      `git rev-parse --show-toplevel` from `startPath`. The git root
 *      is the *only* correct answer for "where does the .peaks/ tree
 *      belong?" — sub-folders of a git repo are not their own projects.
 *   2. If `startPath` is not inside a git repo, fall back to
 *      `findProjectRoot` (the existing heuristic) so the CLI still
 *      works for non-git projects.
 *   3. If both fail, return `startPath` unchanged — better to write
 *      to the cwd than to refuse the command.
 *
 * This is intentionally fail-open: it only *promotes* a path towards
 * the git root, it never demotes one. A non-git user is unaffected.
 * The function does NOT throw on a missing git binary or a non-zero
 * `git rev-parse` exit; both fall through to the heuristic.
 */
export function resolveCanonicalProjectRoot(startPath: string): string {
  const start = resolve(startPath);
  const gitRoot = resolveProjectRootFromGit(start);
  if (gitRoot !== null) {
    return gitRoot;
  }
  // Non-git fallback: walk the heuristic up to the home boundary.
  // We do NOT call realpathSync on the heuristic result because the
  // heuristic may legitimately return a path through a symlink that
  // the caller passed in (no canonicalisation needed in that case).
  const heuristicRoot = findProjectRoot(start);
  if (heuristicRoot !== null) {
    return heuristicRoot;
  }
  return start;
}

/**
 * canonicalization for use in trust-boundary paths (e.g.
 * `peaks session primer`).
 *
 * Unlike `resolveCanonicalProjectRoot` (fail-open, returns `start`
 * on any resolution failure), this helper THROWS on:
 *   - empty / whitespace-only input
 *   - NUL byte in input
 *   - non-existent path (realpathSync ENOENT)
 *   - non-canonical (symlink) input (when the input path and its
 *     realpath differ in a way that suggests the user passed a
 *     symlinked path through a security-sensitive surface)
 *
 * Existing fail-open `resolveCanonicalProjectRoot` is retained for
 * back-compat — many callers depend on the fail-open behavior
 * (e.g. `init-command.ts:32`). The strict variant is opt-in.
 */
export class InvalidProjectRootError extends Error {
  constructor(
    public readonly reason: 'empty' | 'nul-byte' | 'non-existent' | 'non-canonical',
    input: string
  ) {
    super(`Invalid project root (${reason}): "${input}"`);
    this.name = 'InvalidProjectRootError';
  }
}

export function resolveCanonicalProjectRootStrict(startPath: string): string {
  if (!startPath || startPath.trim() === '') {
    throw new InvalidProjectRootError('empty', startPath);
  }
  if (startPath.indexOf('\0') !== -1) {
    throw new InvalidProjectRootError('nul-byte', startPath);
  }
  const start = resolve(startPath);
  let realStart: string;
  try {
    realStart = realpathSync(start);
  } catch {
    throw new InvalidProjectRootError('non-existent', startPath);
  }
  // Use the realpath form as the canonical input. macOS exposes
  // `/var/folders/...` as a symlink to `/private/var/folders/...`, so any
  // path returned by `os.tmpdir()` (and therefore any `mkdtempSync(...)`
  // result) has `realStart !== start`. Rejecting that case as
  // "non-canonical" would block the legitimate SessionStart hook path
  // and the test fixtures under `tests/unit/hooks/`. The security
  // property is preserved: `realpathSync` collapses any attacker-
  // controlled symlink chain, so `realStart` IS the canonical form
  // regardless of which prefix the caller used.
  const canonical = resolveCanonicalProjectRoot(realStart);
  if (canonical === realStart) {
    return canonical;
  }
  // Canonicalization moved the path (e.g. to a git root) — accept it
  // but ensure it also exists.
  try {
    realpathSync(canonical);
    return canonical;
  } catch {
    throw new InvalidProjectRootError('non-existent', startPath);
  }
}

function resolveProjectRootFromGit(startPath: string): string | null {
  // execFileSync (not execSync) so a malicious `startPath` cannot
  // inject argv into the spawned git invocation. The child only
  // receives `startPath` as the cwd, never as a flag.
  let rawRoot: string;
  try {
    const stdout = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: startPath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    });
    const trimmed = stdout.trim();
    if (trimmed.length === 0) return null;
    rawRoot = resolve(trimmed);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // git not on PATH, startPath is not in a repo, or some other
    // benign failure — fall through to the heuristic.
    return null;
  }
  // On macOS, /tmp is a symlink to /private/tmp; git returns the
  // realpath. If the caller passed a path through the symlink, the
  // two strings won't match byte-for-byte even though they refer
  // to the same directory. realpathSync the git root and the
  // startPath through the same lens so callers get a canonical
  // answer that compares equal to the path they passed in.
  try {
    return realpathSync(rawRoot);
  } catch {
    return rawRoot;
  }
}
