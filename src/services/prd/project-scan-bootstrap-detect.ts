/**
 * 0-1 detection for the project-scan bootstrap flow: no package.json OR no
 * source files means the project is treated as a fresh (0-1) project.
 *
 * Heuristic for "this directory holds source code":
 *
 * 1. `src/` at the root (single-package layout).
 * 2. Any of the monorepo / framework source roots: `packages/`, `apps/`,
 *    `libs/`, `services/`, `workspaces/`, `app/` (Next.js App Router), and
 *    `server/` — each is checked recursively for source files.
 * 3. The project ROOT itself, recursively — which catches the layouts that
 *    name none of the above. Without it, a Next.js `app/*.tsx` tree, a
 *    `server/` layout and a flat repo with `index.ts` at the root were all
 *    classified 0-1, and because `zeroToOne` gates the refresh their scans
 *    stayed stale forever.
 */
import { existsSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { MONOREPO_ROOT_CONFIGS, SOURCE_FILE_EXTENSIONS } from './project-scan-bootstrap-paths.js';

const MAX_DEPTH = 6;

/** True iff the project root declares pnpm / yarn / npm workspaces. */
function projectHasWorkspacesInPackageJson(projectRoot: string): boolean {
  const pkgPath = join(projectRoot, 'package.json');
  if (!existsSync(pkgPath)) return false;
  let raw: string;
  try {
    raw = readFileSync(pkgPath, 'utf8');
  } catch {
    return false;
  }
  let pkg: { workspaces?: unknown };
  try {
    pkg = JSON.parse(raw) as { workspaces?: unknown };
  } catch {
    return false;
  }
  if (Array.isArray(pkg.workspaces)) return pkg.workspaces.length > 0;
  if (pkg.workspaces && typeof pkg.workspaces === 'object') {
    // Yarn classic shape: { packages: ['packages/*'] }
    const obj = pkg.workspaces as { packages?: unknown };
    if (Array.isArray(obj.packages)) return obj.packages.length > 0;
  }
  return false;
}

/** True iff the project root is a monorepo by any of the 3 root-config signals. */
function projectIsMonorepo(projectRoot: string): boolean {
  for (const cfg of MONOREPO_ROOT_CONFIGS) {
    if (existsSync(join(projectRoot, cfg))) return true;
  }
  return projectHasWorkspacesInPackageJson(projectRoot);
}

function isSkippedEntry(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

function isSourceFileEntry(entry: Dirent): boolean {
  return entry.isFile() && SOURCE_FILE_EXTENSIONS.test(entry.name);
}

/**
 * Recursive file-existence check for a single root dir, capped at MAX_DEPTH.
 * Returns true the first time it encounters a file matching
 * SOURCE_FILE_EXTENSIONS. Skips dot-dirs and node_modules.
 */
function directoryContainsSourceFiles(rootDir: string): boolean {
  if (!existsSync(rootDir)) return false;
  const queue: string[] = [rootDir];
  let depth = 0;

  while (queue.length > 0 && depth <= MAX_DEPTH) {
    const current = queue.shift();
    if (current === undefined) break;
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      if (isSkippedEntry(entry.name)) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
      } else if (isSourceFileEntry(entry)) {
        return true;
      }
    }
    depth += 1;
  }
  return false;
}

/**
 * Heuristic for "this directory holds source code". Returns true on the first
 * hit. False when none of the candidate roots contain source files (genuine
 * 0-1).
 */
function projectHasSourceFiles(projectRoot: string): boolean {
  if (directoryContainsSourceFiles(join(projectRoot, 'src'))) return true;

  const monorepoSourceRoots = [
    'packages',
    'apps',
    'libs',
    'services',
    'workspaces',
    'app',
    'server'
  ];
  for (const candidate of monorepoSourceRoots) {
    const dir = join(projectRoot, candidate);
    if (!existsSync(dir)) continue;
    if (directoryContainsSourceFiles(dir)) return true;
  }
  return directoryContainsSourceFiles(projectRoot);
}

/** Detect 0-1: no package.json OR no source files.
 *  source under packages/<pkg>/ are no longer mis-classified as 0-1. */
export function isZeroToOneProject(projectRoot: string): boolean {
  const hasPackageJson = existsSync(join(projectRoot, 'package.json'));
  if (!hasPackageJson) return true;
  if (projectIsMonorepo(projectRoot)) {
    // Monorepo: a package.json at root + workspace config is enough
    // signal that this is NOT a 0-1 project — even if we couldn't find
    // source files at the expected roots (workspace packages may be
    // missing locally, behind a sparse-checkout, etc.). Trust the
    // workspace layout and let `scanArchetype` decide the real shape.
    return false;
  }
  return !projectHasSourceFiles(projectRoot);
}
