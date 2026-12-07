// src/services/scan/libraries-package-json.ts
//
// `package.json` reading and row extraction for the library inventory. Split
// out of `libraries-service.ts`, which re-exports this module's public surface.

import { pathExists, readText } from 'peaks-loop-shared/fs';

import type { DependencyScope, LibraryEntry, LibraryReport } from './libraries-types.js';

export type PackageJsonRecord = {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
};

export const SCOPES: readonly DependencyScope[] = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies'
] as const;

export const SCOPE_ORDER: Record<DependencyScope, number> = {
  dependencies: 0,
  devDependencies: 1,
  peerDependencies: 2,
  optionalDependencies: 3
};

// The leading `npm:` alias prefix is four characters long.
const NPM_ALIAS_PREFIX_LENGTH = 4;

/**
 * Parse the major version from a semver-ish spec.
 *
 * Handles the common shapes:
 *   "^5.18.0"      → 5
 *   "~1.2.3"       → 1
 *   "1.2.3"        → 1
 *   ">=1.0.0"      → 1
 *   "5"            → 5
 *   "5.x"          → 5
 *
 * Returns null for non-semver specs that the LLM should not assume a
 * major for:
 *   "workspace:*"  → null
 *   "file:../..."   → null
 *   "git+https..." → null
 *   "npm:@scope/x@1" → 1 (alias spec, we extract what we can)
 */
export function parseMajorVersion(spec: string): number | null {
  // Strip npm alias prefix "npm:" and take whatever comes after the LAST "@"
  // (since alias specs are "npm:<name>@<version>")
  let versionPart = spec;
  if (versionPart.startsWith('npm:')) {
    const atIdx = versionPart.lastIndexOf('@');
    versionPart =
      atIdx >= 0 ? versionPart.slice(atIdx + 1) : versionPart.slice(NPM_ALIAS_PREFIX_LENGTH);
  }
  // Strip semver range operators (caret, tilde, comparison ops, exact)
  versionPart = versionPart.replace(/^[\^~>=<]+\s*/, '').trim();
  // Take the first numeric component
  const match = /^(\d+)/.exec(versionPart);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) ? n : null;
}

export async function readPackageJson(
  packageJsonPath: string
): Promise<{ exists: boolean; record: PackageJsonRecord | null; error?: string }> {
  if (!(await pathExists(packageJsonPath))) {
    return { exists: false, record: null };
  }
  try {
    const raw = await readText(packageJsonPath);
    const record = JSON.parse(raw) as PackageJsonRecord;
    return { exists: true, record };
  } catch (error) {
    return { exists: true, record: null, error: (error as Error).message };
  }
}

/**
 * Parse a single `package.json` record into `LibraryEntry` rows.
 * Returns the entries and the per-scope tallies for that one package.
 */
export function extractEntriesFromPackageJson(record: PackageJsonRecord): {
  entries: LibraryEntry[];
  byScope: LibraryReport['byScope'];
} {
  const byScope: LibraryReport['byScope'] = {
    dependencies: 0,
    devDependencies: 0,
    peerDependencies: 0,
    optionalDependencies: 0
  };
  const entries: LibraryEntry[] = [];
  for (const scope of SCOPES) {
    const deps = record[scope];
    if (!deps) continue;
    for (const [name, version] of Object.entries(deps)) {
      entries.push({
        name,
        version,
        major: parseMajorVersion(version),
        scope,
        ecosystem: 'npm'
      });
      byScope[scope] += 1;
    }
  }
  return { entries, byScope };
}
