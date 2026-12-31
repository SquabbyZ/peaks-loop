// src/services/exec/exec-project-root.ts
//
// Default project-root resolution for `peaks exec` (no `--project`). The plain
// nearest-`.peaks` walk can bind to a nested project's stale session when the
// caller's active outer session belongs to an ancestor project root (for
// example an umbrella repo with per-app `.peaks` directories, and the shell has
// drifted into one sub-app). The SessionStart hook writes the live IDE session
// id plus `capturedAt` to `.peaks/_runtime/.outer-session-cache.json` for the
// project the IDE was opened in, so the candidate whose cache is newest is the
// strongest "which project am I in" signal the CLI can read.
//
// Light by design: only node built-ins, the `state-root` subpath and the marker
// predicates, so both the CLI action and the thin fast path share one rule
// without pulling in the session/services module graph.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';

import { defaultStateRoot } from 'peaks-loop-workspace-runtime/state-root';

import {
  isSafeProjectConfigMarker,
  isSafeWorkspaceRuntimeMarker
} from '../config/config-safety-marker.js';

const OUTER_SESSION_CACHE_FILE = '.outer-session-cache.json';

type OuterCacheRead =
  | { readonly status: 'missing' }
  | { readonly status: 'malformed' }
  | { readonly status: 'valid'; readonly capturedAtMs: number };

/**
 * Native realpath expands Windows 8.3 short names (`RUNNER~1` -> `runneradmin`)
 * while the portable `realpathSync` keeps them verbatim. Both the home keys and
 * every walked directory go through it so a short-name spelling still meets the
 * home boundary.
 */
function resolveRealPath(path: string): string {
  const resolved = resolve(path);
  if (!existsSync(resolved)) return resolved;
  try {
    const reader = typeof realpathSync.native === 'function' ? realpathSync.native : null;
    return reader === null ? realpathSync(resolved) : reader(resolved);
  } catch {
    try {
      return realpathSync(resolved);
    } catch {
      // Unreadable or vanished path: the resolved spelling is the best boundary key.
      return resolved;
    }
  }
}

function boundaryKey(path: string): string {
  const realPath = resolveRealPath(path);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? realPath.toLowerCase()
    : realPath;
}

function homeBoundaryKeys(): ReadonlySet<string> {
  return new Set(
    [homedir(), process.env.HOME, process.env.USERPROFILE]
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
      .map(boundaryKey)
  );
}

/** Home itself and every directory above it can never be a project-root candidate. */
function isHomeBoundary(key: string, homes: ReadonlySet<string>): boolean {
  if (homes.has(key)) return true;
  const prefix = key.endsWith(sep) ? key : `${key}${sep}`;
  for (const home of homes) {
    if (home.startsWith(prefix)) return true;
  }
  return false;
}

function isPeaksRoot(dir: string): boolean {
  if (existsSync(join(dir, '.peaks', 'config.json')) && isSafeProjectConfigMarker(dir)) {
    return true;
  }
  return existsSync(defaultStateRoot(dir)) && isSafeWorkspaceRuntimeMarker(dir);
}

/** The nearest enclosing `.peaks` project root of `startPath`, if any. */
export function findNearestPeaksRoot(startPath: string): string | null {
  const homes = homeBoundaryKeys();
  let current = resolve(startPath);
  while (current !== dirname(current) && !isHomeBoundary(boundaryKey(current), homes)) {
    if (isPeaksRoot(current)) return current;
    current = dirname(current);
  }
  return null;
}

function collectProjectRoots(cwd: string): string[] {
  const homes = homeBoundaryKeys();
  let current = resolve(cwd);
  let pkgRoot: string | null = null;
  const roots: string[] = [];
  while (current !== dirname(current) && !isHomeBoundary(boundaryKey(current), homes)) {
    if (isPeaksRoot(current) || existsSync(join(current, '.git'))) {
      roots.push(current);
    } else if (pkgRoot === null && existsSync(join(current, 'package.json'))) {
      pkgRoot = current;
    }
    current = dirname(current);
  }
  return roots.length > 0 ? roots : pkgRoot === null ? [] : [pkgRoot];
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function parseOuterCache(parsed: unknown): OuterCacheRead {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { status: 'malformed' };
  }
  const record = parsed as Record<string, unknown>;
  const outerSessionId = nonEmptyString(record['outerSessionId']);
  const capturedAt = nonEmptyString(record['capturedAt']);
  if (outerSessionId === null || capturedAt === null) return { status: 'malformed' };
  const capturedAtMs = Date.parse(capturedAt);
  if (!Number.isFinite(capturedAtMs)) return { status: 'malformed' };
  return { status: 'valid', capturedAtMs };
}

function readOuterCache(projectRoot: string): OuterCacheRead {
  const cachePath = join(defaultStateRoot(projectRoot), OUTER_SESSION_CACHE_FILE);
  if (!existsSync(cachePath)) return { status: 'missing' };
  try {
    return parseOuterCache(JSON.parse(readFileSync(cachePath, 'utf8')));
  } catch {
    // Unreadable/truncated cache: treat as untrusted, never crash resolution.
    return { status: 'malformed' };
  }
}

/**
 * Resolve the default project root for `peaks exec` from `cwd`.
 *
 * Candidate roots are walked from cwd upward: a candidate is a `.peaks` project
 * root or a git root (today's `findProjectRoot` stop points), falling back to
 * the nearest package root when neither exists. The nearest candidate wins
 * unless an ancestor candidate carries a strictly newer outer-session cache;
 * a tie, missing caches and a malformed cache all keep today's nearest-root
 * behaviour. Explicit `--project` bypasses this function entirely.
 */
export function resolveExecProjectRoot(cwd: string): string {
  const roots = collectProjectRoots(cwd);
  const nearest = roots[0];
  if (nearest === undefined) return resolve(cwd);
  if (roots.length === 1) return nearest;
  const nearestCache = readOuterCache(nearest);
  if (nearestCache.status === 'malformed') return nearest;
  let bestRoot = nearest;
  let bestCapturedAtMs = nearestCache.status === 'valid' ? nearestCache.capturedAtMs : -Infinity;
  for (const ancestor of roots.slice(1)) {
    const cache = readOuterCache(ancestor);
    if (cache.status !== 'valid' || cache.capturedAtMs <= bestCapturedAtMs) continue;
    bestRoot = ancestor;
    bestCapturedAtMs = cache.capturedAtMs;
  }
  return bestRoot;
}
