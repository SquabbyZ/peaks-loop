/**
 * `src/services/observability/first-pass-artifact.ts`
 *
 * The artifact half of the first-pass projection: the window id, the per-run
 * path under `.peaks/_runtime/<sessionId>/observability/first-pass/`, the
 * prior-artifact reader that supplies the comparison baseline, the writer, and
 * the runner the CLI and the slice-boundary hook share.
 *
 * The artifact is derived from gitignored session state, so it is written
 * under the gitignored runtime tree — never beside the tracked observability
 * artifacts. Its value is that a policy change can be re-measured over a FROZEN
 * window: the artifact already on disk for that window is the "before", and
 * the next run is the "after".
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import {
  projectFirstPass,
  type FirstPassArtifact,
  type FirstPassBaseline,
  type FirstPassBaselineRole,
  type FirstPassWindowScope
} from './first-pass-projection.js';
import { FIRST_PASS_SPEC } from './first-pass-spec.js';
import { readFirstPassStreams, type FirstPassReadOptions } from './first-pass-source.js';

export type FirstPassRunOptions = FirstPassReadOptions;

export type FirstPassRunResult = {
  readonly artifact: FirstPassArtifact;
  readonly artifactPath: string;
  readonly windowId: string;
};

function sanitizeWindowPart(value: string): string {
  const sanitized = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return sanitized.length === 0 ? 'all' : sanitized;
}

/** A filesystem-safe id for the window; derived from `from` / `to` only. */
export function firstPassWindowId(scope: FirstPassWindowScope): string {
  const from = sanitizeWindowPart(scope.from ?? 'all');
  const to = sanitizeWindowPart(scope.to ?? 'all');
  const session = scope.sessionId === undefined ? '' : `__${sanitizeWindowPart(scope.sessionId)}`;
  return `${from}__${to}${session}`;
}

/** Absolute path of the per-run artifact for a window, under the runtime tree. */
export function firstPassArtifactPath(
  projectRoot: string,
  sessionId: string,
  windowId: string
): string {
  return join(
    getSessionDir(projectRoot, sessionId),
    'observability',
    'first-pass',
    `${windowId}.json`
  );
}

/** The session whose runtime tree owns this run's artifact. */
function artifactSessionId(projectRoot: string, scopeSessionId: string | undefined): string {
  return getSessionIdCanonical(projectRoot) ?? scopeSessionId ?? 'unknown-sid';
}

function tryReadJson(path: string): { ok: true; value: unknown } | { ok: false } {
  if (!existsSync(path)) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, 'utf8')) as unknown };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sameSpecVersion(raw: Record<string, unknown>, specVersion: number): boolean {
  const spec = raw['spec'];
  return isRecord(spec) && spec['specVersion'] === specVersion;
}

function baselineRole(item: unknown): FirstPassBaselineRole | null {
  if (!isRecord(item)) return null;
  if (typeof item['role'] !== 'string') return null;
  if (typeof item['keys'] !== 'number' || typeof item['firstPassRate'] !== 'number') return null;
  return { role: item['role'], keys: item['keys'], firstPassRate: item['firstPassRate'] };
}

/**
 * The role rates of the artifact already written for this window, or null
 * when there is none or it was produced by a different spec version.
 */
function readFirstPassBaseline(
  projectRoot: string,
  sessionId: string,
  windowId: string,
  specVersion: number
): FirstPassBaseline | null {
  const read = tryReadJson(firstPassArtifactPath(projectRoot, sessionId, windowId));
  if (!read.ok || !isRecord(read.value)) return null;
  if (!sameSpecVersion(read.value, specVersion)) return null;
  const roles = read.value['roles'];
  if (!Array.isArray(roles)) return null;
  const rows: FirstPassBaselineRole[] = [];
  for (const item of roles) {
    const row = baselineRole(item);
    if (row !== null) rows.push(row);
  }
  return { roles: rows };
}

/** Write the artifact with stable key order and a trailing newline. */
function writeFirstPassArtifact(
  projectRoot: string,
  sessionId: string,
  windowId: string,
  artifact: FirstPassArtifact
): string {
  const path = firstPassArtifactPath(projectRoot, sessionId, windowId);
  mkdirSync(join(getSessionDir(projectRoot, sessionId), 'observability', 'first-pass'), {
    recursive: true
  });
  writeFileSync(path, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return path;
}

/**
 * Read the project's streams, compare with the window's prior artifact, and
 * write the new artifact. Shared by the CLI command and the best-effort
 * slice-boundary hook so the two cannot disagree about what an artifact is.
 */
export function runFirstPassProjection(
  projectRoot: string,
  options: FirstPassRunOptions = {}
): FirstPassRunResult {
  const scope: FirstPassWindowScope = {
    from: options.from ?? null,
    to: options.to ?? null,
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {})
  };
  const windowId = firstPassWindowId(scope);
  const sessionId = artifactSessionId(projectRoot, options.sessionId);
  const streams = readFirstPassStreams(projectRoot, options);
  const baseline = readFirstPassBaseline(
    projectRoot,
    sessionId,
    windowId,
    FIRST_PASS_SPEC.specVersion
  );
  const artifact = projectFirstPass({ streams, scope, spec: FIRST_PASS_SPEC, baseline });
  const artifactPath = writeFirstPassArtifact(projectRoot, sessionId, windowId, artifact);
  return { artifact, artifactPath, windowId };
}
