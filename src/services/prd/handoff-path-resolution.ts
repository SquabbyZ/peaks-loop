/**
 * Slice `b1-filesplit-campaign` (wave 3) — verbatim extraction of the handoff
 * write path and the consumer-side resolver) so that module clears the 300
 * raw-line cap. No guard, no message string and no join changed;
 * `handoff-service.ts` re-exports both public names from its own path, so no
 * importer changed. The id->path escape this module guards is measured by
 * `tests/unit/runtime/no-runtime-input-guard.test.ts` rule D, whose scanned
 * module list now names this file next to `handoff-service.ts`.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { isUnsafePathInput } from '../../shared/path-safety.js';
import { REQUEST_ID_PATTERN } from '../artifacts/request-id.js';

/**
 * Both ids in a handoff path are caller-supplied path segments, so both are
 *
 * This function was introduced by `0536d5bd` — the commit that instrumented
 * this defect class — with neither id checked, and it sat outside rule D's
 * scanned layer, so the instrument could not see its own new member.
 * Measured on the pre-fix tree (`prd handoff init --apply`, temp project,
 * `ok: true` both times):
 *
 *   --rid '../../../../../../README'  replaced the project-root README.md
 *   --sid '../../../../SIDOUT'        wrote 4 levels above the project root
 *
 * The two axes need two different controls, for a recorded reason: the rid has
 * a pinned format (`REQUEST_ID_PATTERN`, no separator, no dot-dot, no drive)
 * and the sid has none, so it gets the segment check. `isUnsafePathInput`
 * alone is NOT enough for the rid — it admits `a/b` (two non-empty segments),
 * which `request-artifact-service.ts` would reject.
 *
 * Guarding HERE rather than at the three `prd`/`env` flags means every producer
 * that writes through this constructor — `initHandoff`'s default,
 * `handoff-auto-regen.ts`, `evidence-generator.ts` — is covered by the join
 * itself, not by each caller re-deciding.
 */
function assertSafeHandoffIds(sessionId: string, requestId: string): void {
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw new Error(
      `Invalid request id: ${requestId} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
  if (isUnsafePathInput(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId} (must be a single path segment)`);
  }
}

/**
 * The canonical capsule path for ONE SLICE, relative to the project root.
 *
 * per SESSION (`prd/handoff.md`), so the second slice's handoff silently
 * overwrote the first slice's — and `AUDIT_REQUIRES_HANDOFF` stayed green
 * because it never checked WHOSE rid the file named. Measured on
 * `2026-09-13-session-21878f`: a four-slice job passed that prerequisite on a
 * capsule left by a different line of work.
 *
 * This is the WRITE target, so it always carries the rid — a consumer-side
 * which is the defect shape this slice exists to remove. Readers that must
 */
export function handoffRelativePath(sessionId: string, requestId: string): string {
  assertSafeHandoffIds(sessionId, requestId);
  return join('.peaks', '_runtime', sessionId, 'prd', `handoff-${requestId}.md`);
}

/**
 * The path for an explicitly versioned handoff. Version 1 (and an omitted
 * version) is the bare `handoff-<rid>.md`, so the pre-versioning write stays
 * byte-identical; n >= 2 adds `-v<n>` and leaves the earlier file in place.
 * The version number is part of a WRITE target, so it is validated here rather
 * than at one caller.
 */
export function handoffVersionedRelativePath(
  sessionId: string,
  requestId: string,
  version: number
): string {
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`Invalid handoff version: ${version} (expected a positive integer)`);
  }
  if (version === 1) return handoffRelativePath(sessionId, requestId);
  assertSafeHandoffIds(sessionId, requestId);
  // Rule D: the join below is a recognised id->path sink. The scanner only
  // recognises `isUnsafePathInput` / `assertSafePathSegment` / `validateSessionId`,
  // not `assertSafeHandoffIds`, and it checks EVERY interpolated expression —
  // including the version. Guard all three segments explicitly; the version is
  // a positive integer by construction, but it is still caller input that
  // lands in a filename.
  const versionText = String(version);
  if (
    isUnsafePathInput(sessionId) ||
    isUnsafePathInput(requestId) ||
    isUnsafePathInput(versionText)
  ) {
    throw new Error(`Invalid handoff id: ${requestId} (must be a single path segment)`);
  }
  return join('.peaks', '_runtime', sessionId, 'prd', `handoff-${requestId}-v${versionText}.md`);
}

/** The `prdHandoff` path a capsule at `version` must declare: the versioned
 *  file for n >= 2, the bare v1 path otherwise. One place owns "which file does
 *  version N write", so a declaration cannot name a file the writer skipped. */
export function declaredHandoffPath(
  sessionId: string,
  requestId: string,
  version?: number
): string {
  return version !== undefined && version >= 2
    ? handoffVersionedRelativePath(sessionId, requestId, version)
    : handoffRelativePath(sessionId, requestId);
}

/** The prior capsule a versioned handoff supersedes, as a file name. v1 is the
 *  bare `handoff-<rid>.md`, so v2 points there rather than at a `-v1` name no
 *  writer produces; v3+ points at the previous versioned file. */
export function handoffSupersedesRelativePath(
  requestId: string,
  version: number
): string | undefined {
  if (version < 2) return undefined;
  return version === 2 ? `handoff-${requestId}.md` : `handoff-${requestId}-v${version - 1}.md`;
}

/**
 * when neither exists.
 *
 * Three sessions on disk still hold only the bare file
 * `2026-09-13-session-21878f`), so the legacy tier has to keep resolving for
 * the gate and for every reader below.
 *
 * `requestId` is optional because the detect-only audit surface reaches its
 * service without one. Such a caller can name only the bare path: a session
 * among its siblings' capsules, which would re-open the cross-slice mix-up
 * this scoping exists to close (fail closed, not "some capsule is there").
 */
/**
 * The highest `handoff-<rid>-v<n>.md` this slice's writer produced, or `null`
 * when none is present. Matched against the DIRECTORY LISTING rather than
 * composed and probed version by version, so the search never enumerates a
 * numeric range and every accepted entry is a file that really exists under
 * `prd/`. Only canonical spellings count: a version below 2 (v1 is the bare
 * name), a leading-zero or non-integer version, a non-safe integer, and an
 * entry naming another rid are all ignored rather than trusted — the same
 * fail-closed reading `handoffVersionedRelativePath` takes on the write side.
 */
/** The canonical version a `-v<text>.md` suffix names, or `null` when it is
 *  not one the writer could have produced: a version below 2 (v1 is the bare
 *  name), a leading-zero spelling, or an unsafe integer. */
function canonicalHandoffVersion(text: string | undefined): number | null {
  if (text === undefined) return null;
  const version = Number(text);
  if (!Number.isSafeInteger(version) || version < 2 || String(version) !== text) return null;
  return version;
}

function highestVersionedHandoff(
  projectRoot: string,
  sessionId: string,
  requestId: string
): string | null {
  const prdDir = join(projectRoot, '.peaks', '_runtime', sessionId, 'prd');
  if (!existsSync(prdDir)) return null;
  // The escaped rid is matched inside an anchored filename pattern, so the
  // listing can only ever yield a direct child of `prd/` whose name is this
  // request's own — a name with a separator or `..` in it cannot match.
  const escaped = requestId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^handoff-${escaped}-v(\\d+)\\.md$`);
  let best: { version: number; path: string } | null = null;
  for (const entry of readdirSync(prdDir)) {
    const match = pattern.exec(entry);
    if (match === null) continue;
    const version = canonicalHandoffVersion(match[1]);
    if (version === null) continue;
    if (best === null || version > best.version) {
      best = { version, path: join(prdDir, entry) };
    }
  }
  return best === null ? null : best.path;
}

export function resolveHandoffPath(opts: {
  projectRoot: string;
  sessionId: string;
  requestId?: string;
}): string | null {
  // The legacy bare-name candidate below is a second join of the same sid, in a
  // second function, so it needs the sid guarded in its own right — the
  // optional-requestId branch reaches `handoffRelativePath` (guarded there), but
  // the branch that is taken when a caller has NO rid reaches this join only.
  if (isUnsafePathInput(opts.sessionId)) {
    throw new Error(`Invalid session id: ${opts.sessionId} (must be a single path segment)`);
  }
  // A versioned capsule SUPERSEDES the bare v1 file, so it is consulted first:
  // v2-only resolves to v2, and v1+v2 resolves to the highest version rather
  // than silently reading the stale v1 the table's row names.
  if (opts.requestId !== undefined) {
    const versioned = highestVersionedHandoff(opts.projectRoot, opts.sessionId, opts.requestId);
    if (versioned !== null) return versioned;
  }
  const candidates = [
    ...(opts.requestId !== undefined ? [handoffRelativePath(opts.sessionId, opts.requestId)] : []),
    join('.peaks', '_runtime', opts.sessionId, 'prd', 'handoff.md')
  ];
  for (const relative of candidates) {
    const absolute = join(opts.projectRoot, relative);
    if (existsSync(absolute)) return absolute;
  }
  return null;
}
