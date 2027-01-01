/**
 * Where a prerequisite resolves on disk: its declared path, the numbered
 * filename prefix `request init` writes, and the historical session-root tiers.
 *
 * THE ONE RESOLVER. The transition (`checkPrerequisites`) and the commit gate
 * (`checkExpiredBackCompatCommitGate`) both ask this module, so a numbered
 * prefix or a legacy root that one honours cannot be misread by the other.
 * It lives here, rather than in `artifact-prerequisites.ts`, because that file
 * is over the file-size cap and a change may only shrink it.
 */

import { join, dirname, basename } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { pathExists } from 'peaks-loop-shared/fs';

import {
  NUMBERED_PREFIX_RE,
  requestIdFromFileName,
  slugifyDescription
} from '../../shared/incrementing-number.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import type { ArtifactPrerequisite } from './artifact-prerequisites.js';

export function resolvePrerequisitePath(
  prerequisite: ArtifactPrerequisite,
  requestId: string
): string {
  return prerequisite.relativePath.replace('<rid>', requestId);
}

/**
 * The on-disk artifact for `requestId` in `dir`, tolerating both spellings the
 * request writer can produce: the legacy bare `<rid>.md` and the numbered
 * `NNN-<slug>.md`. The id is compared by the ONE rule that owns the prefix
 * (`requestIdFromFileName`), so a reader cannot drift from the writer.
 *
 * Returns the matched absolute path, or null when the directory holds neither.
 * This is the shared request resolver the sync callers use (`prd check-blocks`
 * among them); the async prerequisite tiers above read the same naming rule.
 */
export function artifactPathByRequestId(dir: string, requestId: string): string | null {
  const exact = join(dir, `${requestId}.md`);
  if (existsSync(exact)) return exact;
  if (!existsSync(dir)) return null;
  const slug = slugifyDescription(requestId);
  const match = readdirSync(dir).find((entry) => requestIdFromFileName(entry) === slug);
  return match === undefined ? null : join(dir, match);
}

/**
 * Synchronous form of the same tolerance, for a caller that cannot await (the
 * resume classifier is a pure synchronous read). The canonical request-id
 * filename is probed first; when it is absent, any numbered-prefix sibling the
 * request writer produced is accepted, because both spellings name one
 * artifact.
 */
export function artifactExistsByRequestId(
  sessionDir: string,
  relativeDir: string,
  requestId: string
): boolean {
  return artifactPathByRequestId(join(sessionDir, relativeDir), requestId) !== null;
}

/** The two session-root tiers the resolver probes: the canonical session home
 *  and the pre-F3 legacy one. ONE constructor, so the transition and the commit
 *  gate cannot disagree about where a session's evidence lives. */
export type SessionRoots = { canonical: string | null; legacy: string | null };

export function sessionRootsFor(projectRoot: string, sessionId: string | undefined): SessionRoots {
  if (sessionId === undefined) return { canonical: null, legacy: null };
  // A bad id resolves to "no canonical tier" rather than a hand-rolled path:
  // the resolver below already treats an absent tier as "probe the next one".
  const canonical = tryGetSessionDir(projectRoot, sessionId);
  return {
    canonical: canonical.ok ? canonical.dir : null,
    legacy: join(projectRoot, '.peaks', sessionId)
  };
}

/**
 * Resolve a prerequisite to an on-disk path, tolerating the numbered filename
 * prefix that `request init` writes (e.g. `001-<rid>.md`). When the prerequisite
 * path contains `<rid>`, we accept either the legacy bare `<rid>.md` form or any
 * `NNN-<rid>.md` numbered form — mirroring the matcher in request-artifact-service.
 * Returns the matched absolute path, or null when nothing matches.
 */
async function resolvePrerequisiteAbsolutePath(
  sessionRoot: string,
  prerequisite: ArtifactPrerequisite,
  requestId: string
): Promise<string | null> {
  const relative = resolvePrerequisitePath(prerequisite, requestId);
  const exact = join(sessionRoot, relative);
  if (await pathExists(exact)) {
    return exact;
  }
  // Only `<rid>`-templated prerequisites can carry a numbered prefix; fixed paths
  // (e.g. rd/tech-doc.md) are matched exactly above.
  if (!prerequisite.relativePath.includes('<rid>')) {
    return null;
  }
  const dir = dirname(exact);
  // The on-disk suffix is the SLUG of this basename — the writer lowercases the
  // rid — so a mixed-case rid used to be reported absent with the file on disk.
  const stem = slugifyDescription(basename(exact).replace(/\.md$/, ''));
  const suffix = `-${stem}.md`;
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch (error: unknown) {
    // Unreadable prerequisite directory: treat as absent.
    void error;
    return null;
  }
  // Number-first form (`003-<rid>.md`, the `qa/test-cases/` shape).
  const match = entries.find((name) => NUMBERED_PREFIX_RE.test(name) && name.endsWith(suffix));
  if (match !== undefined) return join(dir, match);
  return resolveKindFirstNumbered(entries, dir, stem, requestId);
}

/**
 * The OTHER numbered form: the writer numbers AFTER the kind for `audit/` and
 * `rd/` (`audit/security-003-<rid>.md`). `NUMBERED_PREFIX_RE` is anchored at the
 * start of the name, so the number-first scan above can never see it — and the
 * evidence was reported missing with the file on disk.
 *
 * The kind is this prerequisite's basename with the rid stripped (`security-`),
 * so a look-alike such as `security-backup-<rid>.md` carries no number prefix and
 * another rid's `security-003-<other>.md` fails the exact-shape check. Both stay
 * unresolved, which is the correct verdict for a prereq whose evidence is absent.
 */
function resolveKindFirstNumbered(
  entries: ReadonlyArray<string>,
  dir: string,
  stem: string,
  requestId: string
): string | null {
  const ridSlug = slugifyDescription(requestId);
  const ridSuffix = `-${ridSlug}`;
  if (!stem.endsWith(ridSuffix)) return null;
  const kind = stem.slice(0, -ridSuffix.length);
  const name = entries.find((entry) => {
    if (!entry.startsWith(`${kind}-`)) return false;
    const rest = entry.slice(kind.length + 1);
    const numbered = NUMBERED_PREFIX_RE.exec(rest);
    return numbered !== null && rest.slice(numbered[0].length) === `${ridSlug}.md`;
  });
  return name !== undefined ? join(dir, name) : null;
}

/**
 * Resolve a prerequisite to an on-disk path, with a 2-tier fallback
 * dirs are no longer created):
 *   1. `<canonicalSessionRoot>/<relative>` (post-F3 canonical session
 *      home, when `canonicalSessionRoot` is provided).
 *   2. `<legacySessionRoot>/<relative>` (pre-F3 legacy session home,
 *      when `legacySessionRoot` is provided).
 * Tolerates the numbered filename prefix that `request init` writes
 * (e.g. `001-<rid>.md`) at every tier. Returns the matched absolute
 * path, or null when nothing matches.
 *
 * Back-compat: once neither primary session-root tier resolved, the
 * resolver walks `prerequisite.legacyRelativePaths` in declared order
 * and tries each at BOTH session roots before declaring the prereq
 * missing. This covers both artifacts that moved location
 * (`rd/security-review.md` → `audit/security.md`) and ones that later
 * gained a rid in the filename (`audit/security.md` →
 */
export async function resolvePrerequisiteAbsolutePathWithFallback(
  canonicalSessionRoot: string | null,
  legacySessionRoot: string | null,
  prerequisite: ArtifactPrerequisite,
  requestId: string
): Promise<string | null> {
  const roots: Array<string | null> = [canonicalSessionRoot, legacySessionRoot];
  // First pass: try the primary relativePath at every root.
  for (const root of roots) {
    if (root === null) continue;
    const found = await resolvePrerequisiteAbsolutePath(root, prerequisite, requestId);
    if (found !== null) return found;
  }
  // Second pass: the single previous location, then any further older
  // ones, at every root — newest first, so a session that somehow holds
  // both a pre-rid and a v2.11.x file resolves to the newer shape.
  // Only the relativePath is swapped — the same numbered-prefix
  // tolerance applies via the shared resolver.
  const legacyTiers: Array<string> = [
    ...(prerequisite.legacyRelativePath !== undefined ? [prerequisite.legacyRelativePath] : []),
    ...(prerequisite.legacyRelativePaths ?? [])
  ];
  for (const legacy of legacyTiers) {
    const legacyPrereq: ArtifactPrerequisite = {
      ...prerequisite,
      relativePath: legacy
    };
    for (const root of roots) {
      if (root === null) continue;
      const found = await resolvePrerequisiteAbsolutePath(root, legacyPrereq, requestId);
      if (found !== null) return found;
    }
  }
  return null;
}
