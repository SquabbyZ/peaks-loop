// ---------------------------------------------------------------------------
// Portable `sourcePath` resolution for `.peaks/memory/index.json`.
//
// The index is git-tracked, so an entry must not carry a machine-specific
// absolute path. New entries store a project-root-relative POSIX path
// (`.peaks/memory/<name>.md`); older entries may still carry an absolute
// POSIX or Windows path from another checkout. Every reader resolves the
// stored value against the current project root before touching the disk.
// ---------------------------------------------------------------------------

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import {
  isInsidePath,
  isWindowsAbsolutePath,
  normalizePath
} from '../../../../shared/path-utils.js';

const MEMORY_SEGMENT = '.peaks/memory/';

function isAbsoluteSourcePath(sourcePath: string): boolean {
  return isAbsolute(sourcePath) || isWindowsAbsolutePath(sourcePath);
}

/**
 * Resolve one stored `sourcePath` against `projectRoot`.
 *
 * Returns `null` for a missing, non-string or empty value. A relative value
 * is joined to the project root (and refused when it would escape it). An
 * absolute value that exists as-is is used unchanged; otherwise a legacy
 * foreign-root path is re-anchored by its `.peaks/memory/` suffix under the
 * current project root. A foreign absolute path without that suffix — or with
 * a suffix that tries to traverse — resolves to itself so a truly missing
 * file stays reported.
 */
export function resolveMemorySourcePath(projectRoot: string, sourcePath: unknown): string | null {
  if (typeof sourcePath !== 'string' || sourcePath.length === 0) return null;
  const normalized = normalizePath(sourcePath);

  if (!isAbsoluteSourcePath(sourcePath)) {
    const resolved = join(projectRoot, normalized);
    return isInsidePath(resolved, projectRoot) ? resolved : null;
  }

  if (existsSync(normalized)) return normalized;

  const anchorIndex = normalized.lastIndexOf(MEMORY_SEGMENT);
  if (anchorIndex === -1) return normalized;

  const suffix = normalized.slice(anchorIndex + MEMORY_SEGMENT.length);
  const segments = suffix.split('/');
  if (
    segments.length === 0 ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return normalized;
  }
  return join(projectRoot, '.peaks', 'memory', ...segments);
}
