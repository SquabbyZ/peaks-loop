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
import { discoverWorkspacePackageJsons } from './libraries-workspace-discovery.js';
import type { LibraryEntry, LibraryReport, WorkspaceEntry } from './libraries-types.js';

export { parseMajorVersion } from './libraries-package-json.js';

export type ScanLibrariesOptions = {
  projectRoot: string;
};

export async function scanLibraries(options: ScanLibrariesOptions): Promise<LibraryReport> {
  const { projectRoot } = options;
  const warnings: string[] = [];
  const libraries: LibraryEntry[] = [];
  const byScope: LibraryReport['byScope'] = {
    dependencies: 0,
    devDependencies: 0,
    peerDependencies: 0,
    optionalDependencies: 0
  };
  const workspaces: WorkspaceEntry[] = [];

  // 1. Discover monorepo workspaces (if any). Discovery is independent of
  //    whether the root `package.json` exists; we still attempt it.
  const { paths: workspacePkgPaths, source } = await discoverWorkspacePackageJsons(
    projectRoot,
    warnings
  );
  const isMonorepo = source !== null && workspacePkgPaths.length > 0;

  if (isMonorepo) {
    // Monorepo mode: scan the root + every discovered workspace package.json.
    const rootPkgPath = join(projectRoot, 'package.json');
    const allPaths: string[] = [];
    if (await pathExists(rootPkgPath)) {
      allPaths.push(rootPkgPath);
    }
    // Dedupe: the root might also be matched by a glob (rare, but possible).
    for (const p of workspacePkgPaths) {
      if (!allPaths.includes(p)) allPaths.push(p);
    }

    // Recursive descent: for each discovered workspace dir, also pick up
    // any nested `package.json` one level deeper. This matches the pnpm
    // convention where a workspace package (e.g. `hermes-agent`) can be
    // a container for sub-workspaces (e.g. `hermes-agent/ui-tui`). The
    // outer pnpm-workspace.yaml often only declares the top-level glob,
    // so a literal-glob-only scan would miss the nested packages.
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
    allPaths.length = 0;
    allPaths.push(...Array.from(expanded).sort());

    for (const pkgPath of allPaths) {
      const { exists, record, error } = await readPackageJson(pkgPath);
      if (!exists) continue;
      if (record === null) {
        warnings.push(
          `${normalizePathForDisplay(pkgPath)} is not valid JSON: ${error ?? 'unknown parse error'}`
        );
        continue;
      }
      const { entries, byScope: pkgByScope } = extractEntriesFromPackageJson(record);
      libraries.push(...entries);
      for (const scope of SCOPES) {
        byScope[scope] += pkgByScope[scope];
      }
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
        workspaces.push(entry);
      }
    }
  } else {
    // Single-package mode (today's behavior). Preserved byte-for-byte
    // apart from the new additive `workspaces: []` field.
    const { exists, record, error } = await readPackageJson(join(projectRoot, 'package.json'));
    if (!exists) {
      warnings.push('package.json not found; nothing to scan.');
      return {
        projectRoot,
        libraries,
        totalCount: 0,
        byScope,
        workspaces: [],
        scannedAt: new Date().toISOString(),
        warnings
      };
    }
    if (record === null) {
      warnings.push(`package.json is not valid JSON: ${error ?? 'unknown parse error'}`);
      return {
        projectRoot,
        libraries,
        totalCount: 0,
        byScope,
        workspaces: [],
        scannedAt: new Date().toISOString(),
        warnings
      };
    }
    const { entries, byScope: pkgByScope } = extractEntriesFromPackageJson(record);
    libraries.push(...entries);
    for (const scope of SCOPES) {
      byScope[scope] += pkgByScope[scope];
    }
  }

  // Sort: by name (alphabetical), then by scope order (deps first, then dev, peer, optional)
  libraries.sort((a, b) => {
    if (a.name !== b.name) return a.name.localeCompare(b.name);
    return SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope];
  });

  return {
    projectRoot,
    libraries,
    totalCount: libraries.length,
    byScope,
    workspaces,
    scannedAt: new Date().toISOString(),
    warnings
  };
}

function normalizePathForDisplay(p: string): string {
  // Surface posix-style separators in warnings for consistency with the
  // existing 'package.json is not valid JSON' message shape.
  return p.split(sep).join('/');
}
