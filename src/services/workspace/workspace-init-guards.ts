/**
 * Workspace service — legacy date-stamped sibling guard.
 *
 * The v2.8.3 hard ban on `.peaks/<YYYY-MM-DD-*>/` siblings, and the writer-shape
 * heuristic that decides whether an existing sibling is legitimate writer output
 * rather than legacy residue.
 *
 * Pre-flight guard: refuse to silently walk into a date-stamped sibling dir at the
 * `.peaks/` top level. `lstatSync` distinguishes file/dir/symlink/broken-symlink;
 * ENOENT (path absent) is the legitimate outcome. The guard fires ONLY on
 * date-stamped sibling dirs at `.peaks/<date-stamped>/` — NOT on the canonical
 * session dir at `.peaks/_runtime/<sid>/`, which is a legitimate in-flight or
 * completed session.
 *
 * A sibling is tolerated (the binding is rewritten without throwing) only when a
 * `_runtime` sibling exists AND every entry below it matches one of
 * `WRITER_ALLOWED_RELATIVE_PATTERNS` AND no entry is a symlink. Adding a new
 * pattern here is a deliberate, reviewed change because it widens the heuristic.
 *
 * Extracted from `workspace-service.ts` so that module stays under the raw-line
 * cap; the pattern list is re-exported from the parent module.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Read the entries directly under `<projectRoot>/.peaks/` so the legacy
 * sibling-dir guard can enumerate date-stamped residue dirs without
 * re-implementing `readdirSync` inline. Returns `[]` when the `.peaks/` dir does
 * not exist (legitimate first-run outcome).
 */
export function listPeaksRuntimeSiblings(projectRoot: string): string[] {
  const peaksDir = join(projectRoot, '.peaks');
  if (!existsSync(peaksDir)) return [];
  try {
    return readdirSync(peaksDir);
  } catch {
    return [];
  }
}

/**
 * True when `name` has the auto-generated session-id shape `YYYY-MM-DD-<slug>`
 * (the v2.8.3 hard-ban target). Bare dates (`YYYY-MM-DD`) are NOT
 * auto-generated and are kept as plain dates.
 */
export function isDateStampedSiblingId(name: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}-/.test(name)) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(name)) return false;
  return true;
}

/**
 * patterns under `.peaks/_runtime/<sessionId>/` that the lazy WRITER (peaks-qa,
 * peaks-rd, peaks-prd, peaks-txt, peaks-sc) creates via
 * `mkdir(parent, { recursive: true })` immediately before a write. When
 * a sibling `.peaks/_runtime/<sessionId>/` exists on disk AND every entry below
 * it matches one of these patterns (AND no entry is a symlink), the
 * dir is treated as legitimate writer output and `initWorkspace`
 * re-init is tolerant — the binding is rewritten without throwing.
 *
 * Adding a new pattern here is a deliberate, reviewed change because
 * it widens the heuristic. The list is intentionally narrow:
 *   - `qa/screenshots/<file>.{png,jpg,jpeg,webp,gif}` — peaks-qa screenshots
 *   - `<role>/requests/<file>.md`                     — RD/QA/PRD/TXT/SC artifacts
 *   - `<role>/findings/<file>.md`                     — QA findings files
 *
 * Re-exported so unit tests can assert the pattern list directly.
 */
export const WRITER_ALLOWED_RELATIVE_PATTERNS: ReadonlyArray<RegExp> = [
  /^qa\/screenshots\/[^/]+\.(png|jpg|jpeg|webp|gif)$/i,
  /^[^/]+\/requests\/[^/]+\.md$/,
  /^[^/]+\/findings\/[^/]+\.md$/
];
