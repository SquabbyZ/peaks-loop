// src/cli/exec-fast-root.ts
//
// Minimal project-root and manifest-path resolution for the thin exec fast
// path. It mirrors `findProjectRoot` (config-safety-root) and the exec
// service's manifest lookup but imports only node built-ins, the small
// `state-root` subpath and the marker predicates, so the fast path never loads
// the full CLI module graph. Any
// disagreement with the real resolution is caught by the daemon's identity
// check and degrades to the in-process command, never to a wrong result.

import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

import { defaultStateRoot } from 'peaks-loop-workspace-runtime/state-root';

import {
  isSafeProjectConfigMarker,
  isSafeWorkspaceRuntimeMarker
} from '../services/config/config-safety-marker.js';

function boundaryKey(path: string): string {
  const resolved = resolve(path);
  let realPath = resolved;
  try {
    realPath = existsSync(resolved) ? realpathSync(resolved) : resolved;
  } catch {
    realPath = resolved;
  }
  return process.platform === 'win32' || process.platform === 'darwin'
    ? realPath.toLowerCase()
    : realPath;
}

function homeBoundaryKeys(): Set<string> {
  return new Set(
    [homedir(), process.env.HOME, process.env.USERPROFILE]
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
      .map(boundaryKey)
  );
}

function isProjectMarker(current: string): boolean {
  if (existsSync(join(current, '.peaks', 'config.json')) && isSafeProjectConfigMarker(current)) {
    return true;
  }
  return existsSync(defaultStateRoot(current)) && isSafeWorkspaceRuntimeMarker(current);
}

/** Same walking rules as `findProjectRoot`, without importing its module graph. */
export function findProjectRootLight(startPath: string): string | null {
  const homes = homeBoundaryKeys();
  let current = resolve(startPath);
  let pkgRoot: string | null = null;
  while (current !== dirname(current) && !homes.has(boundaryKey(current))) {
    if (isProjectMarker(current)) return current;
    if (existsSync(join(current, '.git'))) return current;
    if (pkgRoot === null && existsSync(join(current, 'package.json'))) pkgRoot = current;
    current = dirname(current);
  }
  return pkgRoot;
}

/** Same relative-manifest lookup the exec service performs. */
export function resolveManifestPathLight(
  projectRoot: string,
  manifest: string,
  cwd: string
): string {
  if (isAbsolute(manifest)) return manifest;
  const fromRoot = resolve(projectRoot, manifest);
  if (existsSync(fromRoot)) return fromRoot;
  const fromCwd = resolve(cwd, manifest);
  return existsSync(fromCwd) ? fromCwd : fromRoot;
}
