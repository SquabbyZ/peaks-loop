// src/services/scan/libraries-workspace-discovery.ts
//
// Monorepo workspace discovery for the library inventory. Split out of
// `libraries-service.ts`, which re-exports this module's public surface.

import { readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { discoverProjectStack } from 'peaks-loop-mut';
import { isDirectory, pathExists, readText } from 'peaks-loop-shared/fs';

import { readPackageJson, type PackageJsonRecord } from './libraries-package-json.js';

/** `packages:` is the only top-level key this parser reads. */
const PACKAGES_KEY = /^packages:\s*$/;

function stripYamlComment(rawLine: string): string {
  const commentIdx = rawLine.indexOf('#');
  const withoutComment = commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine;
  return withoutComment.replace(/\s+$/, '');
}

function indentWidth(line: string): number {
  return line.match(/^\s*/)?.[0].length ?? 0;
}

function parsePackagesItem(line: string): string | null {
  const itemMatch = /^\s*-\s+(['"]?)(.+?)\1\s*$/.exec(line);
  return itemMatch?.[2] ?? null;
}

/**
 * Hand-rolled YAML parser for `pnpm-workspace.yaml`.
 *
 * Only consumes the top-level `packages:` list. Ignores all other top-level
 * keys (`allowBuilds:`, `catalog:`, etc.) and indented blocks. Returns an empty
 * list when the file is present but does not contain a `packages:` list —
 * callers fall through to the next detection source.
 *
 * Supports the common shapes:
 *   packages:
 *     - 'packages/*'
 *     - "apps/web"
 *     - tools
 *     - packages/hermes-agent/*
 */
export function parsePnpmWorkspaceYaml(content: string): string[] {
  const lines = content.split(/\r?\n/);
  let inPackagesList = false;
  let packagesIndent = -1;
  const result: string[] = [];

  for (const rawLine of lines) {
    const line = stripYamlComment(rawLine);
    if (line.length === 0) continue;

    if (!inPackagesList) {
      if (PACKAGES_KEY.test(line)) {
        inPackagesList = true;
      }
      continue;
    }

    // Inside the packages list. Items must be more indented than the key.
    const indent = indentWidth(line);
    if (packagesIndent < 0) {
      // First non-empty line after the key — this sets the indent.
      if (indent === 0) {
        // `packages:` was the last meaningful line; an unindented line
        // means the list is empty or the format is unsupported.
        break;
      }
      packagesIndent = indent;
    } else if (indent !== packagesIndent) {
      // Outdented (the list ended) or nested (unsupported) — stop either way.
      break;
    }

    // Expect `- <value>` or `- '<value>'` or `- "<value>"`.
    const item = parsePackagesItem(line);
    if (item === null) {
      // Not a list item; the block ended.
      break;
    }
    result.push(item);
  }

  return result;
}

function extractNpmWorkspaces(value: PackageJsonRecord['workspaces']): string[] | null {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value.packages)) {
    return value.packages;
  }
  return null;
}

type DiscoverySource = 'pnpm-workspace' | 'package-json-workspaces' | 'lerna' | null;

async function discoverPnpmWorkspace(
  projectRoot: string,
  warnings: string[]
): Promise<string[] | null> {
  const pnpmWsPath = join(projectRoot, 'pnpm-workspace.yaml');
  if (!(await pathExists(pnpmWsPath))) return null;

  try {
    const yaml = await readText(pnpmWsPath);
    const globs = parsePnpmWorkspaceYaml(yaml);
    if (globs.length > 0) {
      return expandWorkspaceGlobs(projectRoot, globs, warnings);
    }
  } catch (error) {
    warnings.push(`pnpm-workspace.yaml present but unreadable: ${(error as Error).message}`);
  }
  return null;
}

async function discoverPackageJsonWorkspaces(
  projectRoot: string,
  warnings: string[]
): Promise<string[] | null> {
  const rootPkgPath = join(projectRoot, 'package.json');
  if (!(await pathExists(rootPkgPath))) return null;

  const { record } = await readPackageJson(rootPkgPath);
  if (!record) return null;

  const globs = extractNpmWorkspaces(record.workspaces);
  if (globs && globs.length > 0) {
    return expandWorkspaceGlobs(projectRoot, globs, warnings);
  }
  return null;
}

async function discoverLernaWorkspaces(
  projectRoot: string,
  warnings: string[]
): Promise<string[] | null> {
  const lernaPath = join(projectRoot, 'lerna.json');
  if (!(await pathExists(lernaPath))) return null;

  try {
    const lernaRaw = await readText(lernaPath);
    const lerna = JSON.parse(lernaRaw) as { packages?: unknown };
    if (Array.isArray(lerna.packages) && lerna.packages.every((p) => typeof p === 'string')) {
      return expandWorkspaceGlobs(projectRoot, lerna.packages, warnings);
    }
  } catch (error) {
    warnings.push(`lerna.json present but unreadable: ${(error as Error).message}`);
  }
  return null;
}

/**
 * Discover workspace `package.json` paths from the supported monorepo
 * manifest sources. Returns the list of absolute paths plus which
 * detection source won. When no source is present, returns an empty
 * list with `source: null` (caller should fall through to single-package
 * behavior).
 */
export async function discoverWorkspacePackageJsons(
  projectRoot: string,
  warnings: string[]
): Promise<{ paths: string[]; source: DiscoverySource }> {
  const pnpm = await discoverPnpmWorkspace(projectRoot, warnings);
  if (pnpm !== null) {
    return { paths: pnpm, source: 'pnpm-workspace' };
  }

  const packageJson = await discoverPackageJsonWorkspaces(projectRoot, warnings);
  if (packageJson !== null) {
    return { paths: packageJson, source: 'package-json-workspaces' };
  }

  const lerna = await discoverLernaWorkspaces(projectRoot, warnings);
  if (lerna !== null) {
    return { paths: lerna, source: 'lerna' };
  }

  return { paths: [], source: null };
}

/**
 * Node `package.json` paths from non-root stack areas (web/, micro-frontend
 * apps, pnpm members), so nested manifests join the inventory even when no
 * workspace manifest declares them.
 */
export function discoverStackNodePackageJsons(projectRoot: string): string[] {
  const stack = discoverProjectStack({ projectRoot });
  const out: string[] = [];
  for (const area of stack.areas) {
    if (area.ecosystem !== 'node' || area.path === '') continue;
    out.push(join(projectRoot, ...area.path.split('/'), 'package.json'));
  }
  return out.sort();
}

async function expandLiteralGlob(projectRoot: string, segments: string[]): Promise<string | null> {
  const literalDir = join(projectRoot, ...segments);
  if (!(await isDirectory(literalDir))) return null;

  const candidate = join(literalDir, 'package.json');
  return (await pathExists(candidate)) ? candidate : null;
}

async function readWorkspaceDir(
  parentDir: string,
  glob: string,
  warnings: string[]
): Promise<Dirent[]> {
  try {
    return await readdir(parentDir, { withFileTypes: true });
  } catch (error) {
    warnings.push(
      `workspace glob "${glob}": could not read ${parentDir}: ${(error as Error).message}`
    );
    return [];
  }
}

async function expandWildcardGlob(
  projectRoot: string,
  segments: string[],
  glob: string,
  warnings: string[]
): Promise<string[]> {
  // Exactly one wildcard — it must be the LAST segment.
  const wildcardIdx = segments.indexOf('*');
  if (wildcardIdx !== segments.length - 1) {
    warnings.push(`workspace glob "${glob}" has non-trailing wildcard; skipped.`);
    return [];
  }

  const parentDir = join(projectRoot, ...segments.slice(0, wildcardIdx));
  if (!(await isDirectory(parentDir))) return [];

  const found: string[] = [];
  for (const entry of await readWorkspaceDir(parentDir, glob, warnings)) {
    if (!entry.isDirectory()) continue;
    const childPkg = join(parentDir, entry.name, 'package.json');
    if (await pathExists(childPkg)) {
      found.push(childPkg);
    }
  }
  return found;
}

/**
 * Resolve a list of workspace globs against the project tree.
 *
 * Supports shapes with up to two segments of `*` wildcards:
 *   - `packages/*`
 *   - `packages/hermes-agent/*`
 *   - `apps/web` (literal, no wildcard)
 *
 * Deeper patterns (more than one `*` segment) are silently skipped and a
 * warning is emitted. This is by design (no new dependency, narrow scope).
 */
export async function expandWorkspaceGlobs(
  projectRoot: string,
  globs: string[],
  warnings: string[]
): Promise<string[]> {
  const found = new Set<string>();
  for (const glob of globs) {
    const segments = glob.split('/').filter((s) => s.length > 0);
    const wildcardCount = segments.filter((s) => s === '*').length;
    if (wildcardCount > 1) {
      warnings.push(`workspace glob "${glob}" has more than one wildcard; skipped (unsupported).`);
      continue;
    }
    if (segments.length === 0) continue;

    if (wildcardCount === 0) {
      const literal = await expandLiteralGlob(projectRoot, segments);
      if (literal !== null) found.add(literal);
      continue;
    }

    for (const pkg of await expandWildcardGlob(projectRoot, segments, glob, warnings)) {
      found.add(pkg);
    }
  }
  return Array.from(found).sort();
}
