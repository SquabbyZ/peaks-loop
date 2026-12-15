/**
 * Driver-scoped directory containment for the quality lanes.
 *
 * `peaks-quality` and `peaks-race-quality` read and evaluate a project; they do
 * not own its source tree. Their writes stay strictly inside `.peaks/quality/`
 * (durable configuration and knowledge) and `.peaks/_runtime/` (ephemeral
 * evidence, reports and scratch), and any other target is denied so the lane
 * cannot create stray root directories such as `qa/` or `midscene_run/`.
 *
 * The two driver names are matched as a whole string: no prefix match, no
 * case folding, no whitespace trim — the same strictness as the fast-lane
 * driver in `pre-tool-code-gate.ts`.
 *
 * The prefix comparison folds CASE, following `matchesAny` in
 * `pre-tool-code-gate.ts`: on a case-insensitive filesystem (Windows, and
 * macOS by default) the spelling must not decide the verdict.
 */

import { normalizePath } from '../../shared/path-utils.js';
import { canonicalGatePath } from './gate-path-normalize.js';

export const QUALITY_DRIVER = 'peaks-quality' as const;
export const QUALITY_RACE_DRIVER = 'peaks-race-quality' as const;

export const QUALITY_LANE_DRIVERS = [QUALITY_DRIVER, QUALITY_RACE_DRIVER] as const;

/** Project-relative prefixes a quality-lane driver may write under. */
export const QUALITY_LANE_ALLOWED_PREFIXES = ['.peaks/quality/', '.peaks/_runtime/'] as const;

/** Whole-string driver match for the two quality lanes. */
export function isQualityLaneDriver(driver: string | null | undefined): boolean {
  return typeof driver === 'string' && (QUALITY_LANE_DRIVERS as readonly string[]).includes(driver);
}

/** True only for a path strictly inside one of the allowed prefixes. */
function isAllowedQualityPath(path: string): boolean {
  if (path.length === 0) return false;
  if (path.split('/').includes('..')) return false;
  const folded = path.toLowerCase();
  for (const prefix of QUALITY_LANE_ALLOWED_PREFIXES) {
    const lower = prefix.toLowerCase();
    if (!folded.startsWith(lower)) continue;
    const remainder = folded.slice(lower.length).replace(/\//g, '');
    if (remainder.length > 0) return true;
  }
  return false;
}

/** Did the caller supply a project root for canonical resolution? */
function rootWasSupplied(projectRoot: string | null | undefined): boolean {
  return typeof projectRoot === 'string' && projectRoot.length > 0;
}

/**
 * The canonical reading for a quality-lane target.
 *
 * A relative path whose toolCwd-relative target lands outside the project is
 * read by its spelling against the project root (see `normalizeGatePath`), so
 * the canonical reading retries with the project root as the base to match
 * that reading. A path that still cannot be placed — a junction or symlink
 * escaping the project root — stays `null` and is denied by the caller.
 */
export function canonicalQualityPath(
  filePath: string,
  projectRoot?: string | null,
  toolCwd?: string | null
): string | null {
  return (
    canonicalGatePath(filePath, projectRoot, toolCwd) ??
    canonicalGatePath(filePath, projectRoot, projectRoot)
  );
}

/**
 * The reason a quality-lane driver may not write the target, or `null` when
 * the target is allowed.
 *
 * Both readings must stay inside the allowed prefixes: the lexical
 * project-relative path, and — when a project root was supplied — the
 * canonical one, so a symlink or junction inside `.peaks/quality/` or
 * `.peaks/_runtime/` that points elsewhere cannot smuggle a write out of the
 * boundary. A supplied project root makes a missing canonical reading an
 * escape too: `canonicalGatePath` returns `null` when the canonical target
 * lands outside the project root, and that must fail closed. Without a project
 * root canonical resolution does not apply, so the lexical reading decides.
 */
export function qualityDriverViolation(
  driver: string | null | undefined,
  lexicalPath: string,
  canonicalPath: string | null,
  projectRoot?: string | null
): string | null {
  if (!isQualityLaneDriver(driver)) return null;
  const lexical = normalizePath(lexicalPath);
  const canonical = canonicalPath === null ? null : normalizePath(canonicalPath);
  const canonicalAllowed =
    canonical === null ? !rootWasSupplied(projectRoot) : isAllowedQualityPath(canonical);
  if (isAllowedQualityPath(lexical) && canonicalAllowed) {
    return null;
  }
  return 'quality-lane directory boundary (.peaks/quality/ or .peaks/_runtime/)';
}
