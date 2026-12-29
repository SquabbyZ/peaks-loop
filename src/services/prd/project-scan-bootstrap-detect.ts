/**
 * 0-1 detection for the project-scan bootstrap flow.
 *
 * Shared stack discovery answers "is there any source file in this project",
 * across every language (`.py`, `.go`, `.rs`, `.tsx`, …) and every manifest
 * layout, while a root monorepo config or a non-empty root `package.json`
 * `workspaces` still marks an existing project even when a sparse checkout
 * holds no source yet. A project with no source file and no monorepo signal is
 * a fresh (0-1) project.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { discoverProjectStack } from 'peaks-loop-mut';

import { MONOREPO_ROOT_CONFIGS } from './project-scan-bootstrap-paths.js';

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

/** Detect 0-1: no source files anywhere AND no root monorepo signal. */
export function isZeroToOneProject(projectRoot: string): boolean {
  let sourceFileCount: number;
  try {
    sourceFileCount = discoverProjectStack({ projectRoot }).sourceFileCount;
  } catch {
    // A missing or unreadable root is treated as fresh (0-1).
    return true;
  }
  if (sourceFileCount > 0) return false;
  return !projectIsMonorepo(projectRoot);
}
