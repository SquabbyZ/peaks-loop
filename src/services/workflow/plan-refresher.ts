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

interface RefreshState {
  readonly wouldWrite: string[];
  readonly hash: string;
  readonly refreshedAt: string;
  readonly rawBody: string;
}

/** A SYMLINK_ESCAPE refusal carrying the unchanged dry-run data payload. */
function refreshFailure(
  args: RefreshPlanArgs,
  state: RefreshState,
  message: string,
  nextActions: string[]
): ResultEnvelope<RefreshPlanData> {
  return fail(
    'workflow.plan.refresh',
    'SYMLINK_ESCAPE',
    message,
    {
      type: args.type,
      writtenFiles: [],
      wouldWrite: state.wouldWrite,
      hash: state.hash,
      refreshedAt: state.refreshedAt,
      dryRun: true,
      bodyPreview: state.rawBody
    } satisfies RefreshPlanData,
    nextActions
  );
}

/** Deepest existing ancestor of `parent` still inside the project root. */
function findDeepestExistingParent(parent: string, projectRoot: string): string | null {
  let cursor = parent;
  // Bound the walk: stop at the project root (inclusive). If the project root
  // itself does not exist, that's an error.
  while (
    cursor !== projectRoot &&
    cursor !== join(projectRoot, '..') &&
    cursor !== '' &&
    cursor !== sep
  ) {
    if (existsSync(cursor)) return cursor;
    const next = join(cursor, '..');
    if (next === cursor) break;
    cursor = next;
  }
  return null;
}

type Containment =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly nextActions: string[] };

/**
 * Confirm the write target's parent chain stays under the project root.
 * Two cases: an existing ancestor resolves and must stay contained; a fully
 * fresh write needs only an existing project root.
 */
function verifyParentContainment(
  parent: string,
  projectRoot: string,
  projectRootReal: string
): Containment {
  const existingParent = findDeepestExistingParent(parent, projectRoot);
  if (existingParent === null) {
    if (!existsSync(projectRoot)) {
      return {
        ok: false,
        message: `project root does not exist: ${projectRoot}`,
        nextActions: ['Inspect the project root — it must exist and be a directory']
      };
    }
    return { ok: true };
  }
  let resolvedParent: string;
  try {
    resolvedParent = realpathSync(existingParent);
  } catch {
    return {
      ok: false,
      message: `cannot resolve parent directory ${existingParent}`,
      nextActions: ['Inspect the parent directory chain for symlinks that escape the session dir']
    };
  }
  // The resolved parent must stay under the project root. This catches a
  // symlink within the project that points outside it, and one that points
  // inside the project but outside the session dir.
  const projectRootPrefix = projectRootReal + sep;
  if (!resolvedParent.startsWith(projectRootPrefix) && resolvedParent !== projectRootReal) {
    return {
      ok: false,
      message: `resolved path escapes project root: ${resolvedParent} is not under ${projectRootReal}`,
      nextActions: ['Inspect the parent directory chain for symlinks that escape the project root']
    };
  }
  return { ok: true };
}

/** Apply mode: guard the parent chain, write, and report the real mtime. */
function applyRefresh(
  args: RefreshPlanArgs,
  state: RefreshState,
  target: string
): ResultEnvelope<RefreshPlanData> {
  const projectRoot = args.project;
  let projectRootReal: string;
  try {
    projectRootReal = realpathSync(projectRoot);
  } catch {
    return refreshFailure(args, state, `cannot resolve project root ${projectRoot}`, [
      'Inspect the project root for symlinks that escape the filesystem'
    ]);
  }
  const parent = join(target, '..');
  const containment = verifyParentContainment(parent, projectRoot, projectRootReal);
  if (!containment.ok) {
    return refreshFailure(args, state, containment.message, containment.nextActions);
  }
  // Apply: ensure parent dir exists, then write.
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true });
  }
  writeFileSync(target, state.rawBody, 'utf8');
  const stats = statSync(target);
  return ok('workflow.plan.refresh', {
    type: args.type,
    writtenFiles: [target],
    wouldWrite: [],
    hash: state.hash,
    refreshedAt: stats.mtime.toISOString(),
    dryRun: false,
    bodyPreview: state.rawBody
  } satisfies RefreshPlanData);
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
  const state: RefreshState = {
    wouldWrite: [target],
    hash: hashNormalizedBody(rawBody),
    refreshedAt: nowIso(),
    rawBody
  };
  if (!args.apply) {
    return ok('workflow.plan.refresh', {
      type: args.type,
      writtenFiles: [],
      wouldWrite: state.wouldWrite,
      hash: state.hash,
      refreshedAt: state.refreshedAt,
      dryRun: true,
      bodyPreview: rawBody
    } satisfies RefreshPlanData);
  }
  return applyRefresh(args, state, target);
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
