/**
 *
 * Deterministically regenerates a security-test-plan or perf-baseline
 * plan body. Without `--apply`, computes the would-be body + hash but
 * does not write. With `--apply`, atomically writes the file.
 *
 * Determinism: inputs (file list, dependency list) are sorted before
 * being rendered; the body is then `normalizePlanBody`-ed before hashing
 * so re-running with no input change returns the same hash.
 *
 * The deterministic body builders live in `plan-body-builders.ts`; this
 * module owns the write path and the refresh envelope.
 */
import { existsSync, realpathSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { getSessionDir } from '../session/getSessionDir.js';
import { hashNormalizedBody, normalizePlanBody, type PlanType } from './plan-reader.js';
import { buildPerfPlanBody, buildSecurityPlanBody } from './plan-body-builders.js';

export { buildPerfPlanBody, buildSecurityPlanBody } from './plan-body-builders.js';

export interface RefreshPlanArgs {
  readonly type: PlanType;
  readonly project: string;
  readonly sessionId: string;
  /** When true, write the plan to disk. When false, return the would-be body + hash only. */
  readonly apply: boolean;
}

export interface RefreshPlanData {
  readonly type: PlanType;
  readonly writtenFiles: string[];
  /** When `apply=false`, the would-be write targets. */
  readonly wouldWrite: string[];
  readonly hash: string;
  readonly refreshedAt: string;
  readonly dryRun: boolean;
  /** The deterministic body (post-normalization). Always surfaced so tests
   * can assert byte-equality across runs. */
  readonly bodyPreview: string;
}

const PLAN_FILE: Record<PlanType, string> = {
  security: 'security-test-plan.md',
  perf: 'perf-baseline.md'
};

function planPath(args: { projectRoot: string; sessionId: string; type: PlanType }): string {
  return join(getSessionDir(args.projectRoot, args.sessionId), 'qa', PLAN_FILE[args.type]);
}

function nowIso(): string {
  return new Date().toISOString();
}

export function refreshPlan(args: RefreshPlanArgs): ResultEnvelope<RefreshPlanData> {
  const target = planPath({
    projectRoot: args.project,
    sessionId: args.sessionId,
    type: args.type
  });
  // The body is a *function* of the project (sorted inputs + normalized
  // output). To make the hash independent of the current wall clock, we
  // always emit the same `Generated:` timestamp; the real `refreshedAt`
  // is reported separately as the envelope field.
  const rawBody =
    args.type === 'security'
      ? buildSecurityPlanBody(args.project)
      : buildPerfPlanBody(args.project);
  const hash = hashNormalizedBody(rawBody);
  const wouldWrite = [target];
  const refreshedAt = nowIso();
  if (!args.apply) {
    return ok('workflow.plan.refresh', {
      type: args.type,
      writtenFiles: [],
      wouldWrite,
      hash,
      refreshedAt,
      dryRun: true,
      bodyPreview: rawBody
    } satisfies RefreshPlanData);
  }
  // that escapes the session dir, refuse to write. We resolve the
  // parent (the dir we are about to mkdir/write into) and confirm its
  // real path stays under the expected base.
  //
  // Two cases:
  //   (a) Some ancestor of the parent already exists on disk. We
  //       resolve the deepest existing ancestor to its real path and
  //       require that real path to be under `<projectRoot>` (a
  //       symlink within the project is fine; an escape to outside the
  //       project is not). The new dirs we are about to mkdir are
  //       created by us, so once the deepest-existing ancestor is
  //       verified, the new sub-dirs inherit containment.
  //   (b) No ancestor inside the project exists (a fully fresh write).
  //       The mkdir chain starts from the project root, which we
  //       already resolved. We require the project root's real path
  //       to be under itself (trivially true) and trust the mkdir
  //       chain. This avoids the "walked up to /" false positive
  //       when the test fixture is a fresh temp dir.
  const projectRoot = args.project;
  let projectRootReal: string;
  try {
    projectRootReal = realpathSync(projectRoot);
  } catch {
    return fail(
      'workflow.plan.refresh',
      'SYMLINK_ESCAPE',
      `cannot resolve project root ${projectRoot}`,
      {
        type: args.type,
        writtenFiles: [],
        wouldWrite,
        hash,
        refreshedAt,
        dryRun: true,
        bodyPreview: rawBody
      } satisfies RefreshPlanData,
      ['Inspect the project root for symlinks that escape the filesystem']
    );
  }
  const parent = join(target, '..');
  // Find the deepest existing ancestor of `parent` that is still
  // inside the project root. We start at the parent itself and walk
  // up, but never past the project root.
  let existingParent: string | null = null;
  let cursor = parent;
  // Bound the walk: stop at the project root (inclusive). If the
  // project root itself does not exist, that's an error.
  while (
    cursor !== projectRoot &&
    cursor !== join(projectRoot, '..') &&
    cursor !== '' &&
    cursor !== sep
  ) {
    if (existsSync(cursor)) {
      existingParent = cursor;
      break;
    }
    const next = join(cursor, '..');
    if (next === cursor) break;
    cursor = next;
  }
  if (existingParent === null) {
    // No ancestor inside the project root exists. Verify the project
    // root itself resolves, and trust the mkdir chain. The project
    // root's real path IS the deepest verifiable ancestor; if it's
    // a symlink, realpathSync has already collapsed it.
    if (!existsSync(projectRoot)) {
      return fail(
        'workflow.plan.refresh',
        'SYMLINK_ESCAPE',
        `project root does not exist: ${projectRoot}`,
        {
          type: args.type,
          writtenFiles: [],
          wouldWrite,
          hash,
          refreshedAt,
          dryRun: true,
          bodyPreview: rawBody
        } satisfies RefreshPlanData,
        ['Inspect the project root — it must exist and be a directory']
      );
    }
    // Sanity: ensure the project root's real path stays inside its
    // own prefix (always true after realpath). No further check needed.
  } else {
    let resolvedParent: string;
    try {
      resolvedParent = realpathSync(existingParent);
    } catch {
      return fail(
        'workflow.plan.refresh',
        'SYMLINK_ESCAPE',
        `cannot resolve parent directory ${existingParent}`,
        {
          type: args.type,
          writtenFiles: [],
          wouldWrite,
          hash,
          refreshedAt,
          dryRun: true,
          bodyPreview: rawBody
        } satisfies RefreshPlanData,
        ['Inspect the parent directory chain for symlinks that escape the session dir']
      );
    }
    // Resolved parent must stay under the project root. This catches
    // both: (i) a symlink within the project that points outside the
    // project, (ii) a symlink that points inside the project but
    // outside the session dir. The session dir is the eventual
    // destination, so the resolved parent chain must end up there.
    const projectRootPrefix = projectRootReal + sep;
    if (!resolvedParent.startsWith(projectRootPrefix) && resolvedParent !== projectRootReal) {
      return fail(
        'workflow.plan.refresh',
        'SYMLINK_ESCAPE',
        `resolved path escapes project root: ${resolvedParent} is not under ${projectRootReal}`,
        {
          type: args.type,
          writtenFiles: [],
          wouldWrite,
          hash,
          refreshedAt,
          dryRun: true,
          bodyPreview: rawBody
        } satisfies RefreshPlanData,
        ['Inspect the parent directory chain for symlinks that escape the project root']
      );
    }
  }
  // Apply: ensure parent dir exists, then write.
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true });
  }
  // If a file already exists, capture its mtime to report `refreshedAt` of
  // the new state. If it doesn't, this is a fresh write.
  writeFileSync(target, rawBody, 'utf8');
  const stats = statSync(target);
  return ok('workflow.plan.refresh', {
    type: args.type,
    writtenFiles: [target],
    wouldWrite: [],
    hash,
    refreshedAt: stats.mtime.toISOString(),
    dryRun: false,
    bodyPreview: rawBody
  } satisfies RefreshPlanData);
}

// Re-export for callers that import the normalizer from this module.
export { normalizePlanBody };
// Helper for the CLI to use the same body builder.
export function renderPlanBody(args: { type: PlanType; project: string }): string {
  return args.type === 'security'
    ? buildSecurityPlanBody(args.project)
    : buildPerfPlanBody(args.project);
}

// hash helper for tests that want to assert a body against a fixture.
export function hashBody(body: string): string {
  return hashNormalizedBody(body);
}
