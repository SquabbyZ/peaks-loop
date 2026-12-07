/**
 * Constants and predicates shared by the `peaks workspace migrate` steps.
 *
 * Split out of `migrate-service.ts` so the reviewable-content plan, the
 * top-level → `_runtime/` consolidation, and the session scan agree on
 * which directories are protected and which names are legacy session dirs.
 */
import type { Dirent } from 'node:fs';

/** Top-level dirs in `.peaks/` that are NEVER legacy session dirs
 * (regardless of mtime/name) and must be skipped by the migration scan. */
export const PROTECTED_TOP_LEVEL_DIRS = new Set([
  '_runtime',
  'retrospective',
  '_dogfood',
  'memory',
  'sops',
  'project-scan',
  'perf-baseline'
]);

/** A legacy top-level session directory name. */
export const LEGACY_SESSION_DIR_RE = /^\d{4}-\d{2}-\d{2}-session-/;

/** True for a directory entry that names a legacy session dir inside `.peaks/`. */
export function isLegacySessionDirEntry(entry: Dirent): boolean {
  return (
    entry.isDirectory() &&
    !PROTECTED_TOP_LEVEL_DIRS.has(entry.name) &&
    LEGACY_SESSION_DIR_RE.test(entry.name)
  );
}
