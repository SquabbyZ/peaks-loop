import { readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join, sep } from 'node:path';
import { isDirectory, pathExists } from 'peaks-loop-shared/fs';

import {
  SCOPE_ORDER,
  SCOPES,
  extractEntriesFromPackageJson,
  readPackageJson
} from './libraries-package-json.js';
import {
  discoverStackNodePackageJsons,
  discoverWorkspacePackageJsons
} from './libraries-workspace-discovery.js';
import type { LibraryEntry, LibraryReport, WorkspaceEntry } from './libraries-types.js';

export { parseMajorVersion } from './libraries-package-json.js';

export type ScanLibrariesOptions = {
  projectRoot: string;
};

interface LibraryScanState {
  libraries: LibraryEntry[];
  byScope: LibraryReport['byScope'];
  workspaces: WorkspaceEntry[];
  warnings: string[];
}

function createScanState(): LibraryScanState {
  return {
    libraries: [],
    byScope: {
      dependencies: 0,
      devDependencies: 0,
      peerDependencies: 0,
      optionalDependencies: 0
    },
    workspaces: [],
    warnings: []
  };
}

export async function scanLibraries(options: ScanLibrariesOptions): Promise<LibraryReport> {
  const { projectRoot } = options;
  const state = createScanState();

  // 1. Discover monorepo workspaces (if any). Discovery is independent of
  //    whether the root `package.json` exists; we still attempt it.
  const { paths: workspacePkgPaths, source } = await discoverWorkspacePackageJsons(
    projectRoot,
    state.warnings
  );
  const stackPkgPaths = discoverStackNodePackageJsons(projectRoot);
  const isMonorepo = source !== null && workspacePkgPaths.length > 0;
  const hasNestedPackages = stackPkgPaths.length > 0;

  if (isMonorepo || hasNestedPackages) {
    const merged = [...workspacePkgPaths];
    for (const pkgPath of stackPkgPaths) {
      if (!merged.includes(pkgPath)) merged.push(pkgPath);
    }
    await scanMonorepo(projectRoot, merged, state);
  } else {
    const early = await scanSinglePackage(projectRoot, state);
    if (early !== null) return early;
  }

  // Sort: by name (alphabetical), then by scope order (deps first, then dev, peer, optional)
  state.libraries.sort((a, b) => {
    if (a.name !== b.name) return a.name.localeCompare(b.name);
    return SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
  });

  return {
    projectRoot,
    libraries: state.libraries,
    totalCount: state.libraries.length,
    byScope: state.byScope,
    workspaces: state.workspaces,
    scannedAt: new Date().toISOString(),
    warnings: state.warnings
  };
}

// Monorepo mode: scan the root + every discovered workspace package.json.
async function scanMonorepo(
  projectRoot: string,
  workspacePkgPaths: readonly string[],
  state: LibraryScanState
): Promise<void> {
  const rootPkgPath = join(projectRoot, 'package.json');
  const allPaths: string[] = [];
  if (await pathExists(rootPkgPath)) {
    allPaths.push(rootPkgPath);
  }
  // Dedupe: the root might also be matched by a glob (rare, but possible).
  for (const p of workspacePkgPaths) {
    if (!allPaths.includes(p)) allPaths.push(p);
  }

  const expanded = await expandWorkspacePackagePaths(allPaths);
  for (const pkgPath of expanded) {
    await collectWorkspacePackage(pkgPath, rootPkgPath, state);
  }
}

// Recursive descent: for each discovered workspace dir, also pick up
// any nested `package.json` one level deeper. This matches the pnpm
// convention where a workspace package (e.g. `hermes-agent`) can be
// a container for sub-workspaces (e.g. `hermes-agent/ui-tui`). The
// outer pnpm-workspace.yaml often only declares the top-level glob,
// so a literal-glob-only scan would miss the nested packages.
async function expandWorkspacePackagePaths(allPaths: readonly string[]): Promise<string[]> {
  const expanded = new Set<string>(allPaths);
  for (const pkgPath of allPaths) {
    const dir = pkgPath.replace(/[\\/]package\.json$/, '');
    if (!(await isDirectory(dir))) continue;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nestedPkg = join(dir, entry.name, 'package.json');
      if (await pathExists(nestedPkg)) {
        expanded.add(nestedPkg);
      }
    }
  }
  return Array.from(expanded).sort();
}

async function collectWorkspacePackage(
  pkgPath: string,
  rootPkgPath: string,
  state: LibraryScanState
): Promise<void> {
  const { exists, record, error } = await readPackageJson(pkgPath);
  if (!exists) return;
  if (record === null) {
    state.warnings.push(
      `${normalizePathForDisplay(pkgPath)} is not valid JSON: ${error ?? 'unknown parse error'}`
    );
    return;
  }
  const { entries, byScope: pkgByScope } = extractEntriesFromPackageJson(record);
  mergePackageEntries(state, entries, pkgByScope);
  // For per-workspace `workspaces[]`, only list non-root paths; the
  // root is implicit and lives at `projectRoot`.
  const isRoot = pkgPath === rootPkgPath;
  if (!isRoot) {
    const entry: WorkspaceEntry = {
      path: pkgPath,
      count: entries.length
    };
    if (record.name !== undefined) entry.name = record.name;
    if (record.version !== undefined) entry.version = record.version;
    state.workspaces.push(entry);
  }
}

// Single-package mode (today's behavior). Preserved byte-for-byte
// apart from the new additive `workspaces: []` field.
async function scanSinglePackage(
  projectRoot: string,
  state: LibraryScanState
): Promise<LibraryReport | null> {
  const { exists, record, error } = await readPackageJson(join(projectRoot, 'package.json'));
  if (!exists) {
    state.warnings.push('package.json not found; nothing to scan.');
    return emptyLibraryReport(projectRoot, state);
  }
  if (record === null) {
    state.warnings.push(`package.json is not valid JSON: ${error ?? 'unknown parse error'}`);
    return emptyLibraryReport(projectRoot, state);
  }
  const { entries, byScope: pkgByScope } = extractEntriesFromPackageJson(record);
  mergePackageEntries(state, entries, pkgByScope);
  return null;
}

function emptyLibraryReport(projectRoot: string, state: LibraryScanState): LibraryReport {
  return {
    projectRoot,
    libraries: state.libraries,
    totalCount: 0,
    byScope: state.byScope,
    workspaces: [],
    scannedAt: new Date().toISOString(),
    warnings: state.warnings
  };
}

function mergePackageEntries(
  state: LibraryScanState,
  entries: LibraryEntry[],
  pkgByScope: LibraryReport['byScope']
): void {
  state.libraries.push(...entries);
  for (const scope of SCOPES) {
    state.byScope[scope] += pkgByScope[scope];
  }
}

function normalizePathForDisplay(p: string): string {
  // Surface posix-style separators in warnings for consistency with the
  // existing 'package.json is not valid JSON' message shape.
  return p.split(sep).join('/');
}
