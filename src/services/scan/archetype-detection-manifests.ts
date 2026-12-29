// src/services/scan/archetype-detection-manifests.ts
//
// Backend / service evidence detection for archetype scanning: the dependency
// and manifest lists, the bounded walk that finds a nested service, and the
// Next.js server-action probe. Extracted from `archetype-detection.ts`, which
// re-exports this module's public surface.

import { readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join, relative as relativePath } from 'node:path';
import { isDirectory, pathExists, readText } from 'peaks-loop-shared/fs';
import { normalizePath } from '../../shared/path-utils.js';

export const BACKEND_DEP_NAMES = [
  'express',
  'koa',
  'fastify',
  '@nestjs/core',
  '@nestjs/common',
  'hapi',
  '@hapi/hapi',
  'restify',
  'next' // treated separately for API routes
];

type PackageJsonRecord = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

export async function readPackageJsonDeps(
  projectRoot: string
): Promise<{ exists: boolean; deps: Record<string, string> }> {
  const pkgPath = join(projectRoot, 'package.json');
  if (!(await pathExists(pkgPath))) {
    return { exists: false, deps: {} };
  }
  try {
    const raw = await readText(pkgPath);
    const parsed = JSON.parse(raw) as PackageJsonRecord;
    const deps: Record<string, string> = {
      ...(parsed.dependencies ?? {}),
      ...(parsed.devDependencies ?? {}),
      ...(parsed.peerDependencies ?? {}),
      ...(parsed.optionalDependencies ?? {})
    };
    return { exists: true, deps };
  } catch {
    return { exists: true, deps: {} };
  }
}

/**
 * Manifests that only a service writes. Language-diverse on purpose: every
 * other probe in this file is Node-specific, and a repository whose backend is
 * Go / Java / Kotlin / Python / Ruby / PHP / Rust has no Node manifest at all,
 * so a Node-only evidence set reported it as `frontendOnly`.
 */
export const SERVICE_ONLY_MANIFEST_FILES = [
  'go.mod',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'settings.gradle.kts',
  'manage.py',
  'config.ru',
  'artisan'
];

/**
 * Manifests a service MAY write and a library or CLI also writes. Counted as
 * backend evidence only when the file itself names a web framework — the
 * alternative is a boolean that fires on any Python or Rust directory, which
 * trades one wrong answer for another.
 */
export const CONDITIONAL_SERVICE_MANIFESTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['requirements.txt', /\b(fastapi|flask|django|uvicorn|gunicorn|aiohttp|tornado|starlette)\b/i],
  ['pyproject.toml', /\b(fastapi|flask|django|uvicorn|gunicorn|aiohttp|tornado|starlette)\b/i],
  ['Cargo.toml', /\b(actix-web|axum|rocket|warp|tonic|hyper|poem)\b/i],
  ['Gemfile', /\b(rails|sinatra|hanami|puma|rack)\b/i],
  ['composer.json', /\b(laravel|symfony|slim)\b/i]
];

/** Directories never worth descending into when looking for a service manifest.
 *  Tooling and example trees can carry their own `go.mod` (`tools/peaks-exec`)
 *  without making the repository a backend service. */
const MANIFEST_WALK_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  'vendor',
  '__pycache__',
  '.git',
  'tools',
  'scripts',
  'examples',
  'fixtures',
  'benchmarks',
  'docs',
  'test',
  'tests'
]);

/**
 * How deep from the project root a service is allowed to sit before its
 * manifest stops being counted. Two levels covers the layouts that were
 * invisible (`apps/gateway/package.json`, `services/checkout/requirements.txt`,
 * `web/` + `cmd/server`), and a deeper walk would read generated trees.
 */
export const SERVICE_MANIFEST_MAX_DEPTH = 2;

/** A directory in the bounded walk, with how deep from the root it sits. */
type WalkEntry = { dir: string; depth: number };

/**
 * How many leading bytes of a source file are read to find a directive. `'use
 * server'` must be the first statement, so the head is the whole question, and
 * reading a bounded head keeps this probe from pulling multi-megabyte files into
 * memory.
 */
const DIRECTIVE_HEAD_BYTES = 400;

async function readDirSafe(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    // An unreadable directory is not evidence of a backend, and not of its
    // absence either; the root manifest already carries the project.
    return [];
  }
}

function relativeFromRoot(projectRoot: string, dir: string): string {
  return normalizePath(relativePath(projectRoot, dir));
}

function labeled(relative: string, file: string): string {
  return relative === '' ? file : `${relative}/${file}`;
}

function descendable(entries: Dirent[], dir: string, depth: number): WalkEntry[] {
  if (depth >= SERVICE_MANIFEST_MAX_DEPTH) return [];
  return entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !MANIFEST_WALK_SKIP_DIRS.has(entry.name) &&
        !entry.name.startsWith('.')
    )
    .map((entry) => ({ dir: join(dir, entry.name), depth: depth + 1 }));
}

/**
 * Service manifests sitting in ONE directory: the unmistakable ones by name,
 * and the shared ones only when the file names a web framework.
 */
async function manifestEvidenceInDir(
  dir: string,
  relative: string,
  names: ReadonlySet<string>
): Promise<string[]> {
  const found: string[] = SERVICE_ONLY_MANIFEST_FILES.filter((manifest) => names.has(manifest)).map(
    (manifest) => labeled(relative, manifest)
  );
  for (const [manifest, pattern] of CONDITIONAL_SERVICE_MANIFESTS) {
    if (!names.has(manifest)) continue;
    const text = await readText(join(dir, manifest)).catch(() => '');
    const matched = pattern.exec(text);
    if (matched !== null) {
      found.push(`${labeled(relative, manifest)} (${matched[0].toLowerCase()})`);
    }
  }
  return found;
}

/**
 * A nested `package.json` declares its own dependencies, and a workspace root
 * does not list them. Reading only the root is how an express service under
 * `apps/` became `frontendOnly`.
 */
async function workspacePackageEvidence(
  dir: string,
  relative: string,
  names: ReadonlySet<string>,
  backendDepNames: readonly string[]
): Promise<string[]> {
  if (relative === '' || !names.has('package.json')) return [];
  const { deps } = await readPackageJsonDeps(dir);
  return backendDepNames
    .filter((dep) => dep !== 'next' && Object.prototype.hasOwnProperty.call(deps, dep))
    .map((dep) => `${relative}: ${dep}`);
}

/**
 * Backend evidence that lives OUTSIDE the root manifest: a workspace package's
 * own `package.json`, and any non-Node service manifest.
 *
 * Returns `dir: evidence` strings (`apps/gateway: express`, `go.mod`,
 * `services/checkout: requirements.txt`) rather than a boolean, because the
 * whole defect this probe closes was a verdict that could not say what it saw.
 */
export async function detectNestedServiceEvidence(
  projectRoot: string,
  backendDepNames: readonly string[] = BACKEND_DEP_NAMES
): Promise<string[]> {
  const evidence: string[] = [];
  const queue: WalkEntry[] = [{ dir: projectRoot, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const entries = await readDirSafe(current.dir);
    const names = new Set(entries.map((entry) => entry.name));
    const relative = relativeFromRoot(projectRoot, current.dir);
    evidence.push(...(await manifestEvidenceInDir(current.dir, relative, names)));
    evidence.push(
      ...(await workspacePackageEvidence(current.dir, relative, names, backendDepNames))
    );
    queue.push(...descendable(entries, current.dir, current.depth));
  }
  return evidence.sort();
}

/** Does this directory tree contain a file opening with `'use server'`? */
async function hasUseServerFile(rootDir: string): Promise<boolean> {
  const queue: WalkEntry[] = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const entries = await readDirSafe(current.dir);
    for (const entry of entries) {
      const full = join(current.dir, entry.name);
      if (entry.isDirectory()) continue;
      if (!/\.(ts|tsx|js|jsx)$/.test(entry.name)) continue;
      const text = await readText(full).catch(() => '');
      if (/['"]use server['"]/.test(text.slice(0, DIRECTIVE_HEAD_BYTES))) return true;
    }
    queue.push(...descendable(entries, current.dir, current.depth));
  }
  return false;
}

/**
 * Next.js server actions: `'use server'` in a file under `app/`. Route handlers
 * under `pages/api` / `app/api` were the only Next backend the detector knew
 * about, so a Next app that mutates data through actions — the documented
 * Next.js way — was reported as having no backend at all.
 */
export async function detectNextServerActions(projectRoot: string): Promise<boolean> {
  for (const root of ['app', 'src/app']) {
    const rootDir = join(projectRoot, root);
    if (await isDirectory(rootDir)) {
      if (await hasUseServerFile(rootDir)) return true;
    }
  }
  return false;
}
