/**
 * Shared request-artifact helpers: the role set, the clock, the guarded
 * request directory, and the `.md` listing used by create / list / show.
 *
 * Split out of `request-artifact-service.ts` so the create, read, and
 * transition paths share one definition of where requests live and what a
 * valid role is.
 */
import { readdir } from 'node:fs/promises';
import { isDirectory } from 'peaks-loop-shared/fs';

import type { RequestArtifactRole } from './artifact-templates.js';
import { guardRuntimeSegment, runtimeRoot } from '../../shared/runtime-root.js';

export const VALID_ROLES = new Set<RequestArtifactRole>(['prd', 'ui', 'rd', 'qa', 'sc', 'design']);

export function defaultClock(): string {
  return new Date().toISOString();
}

/**
 * The single place a request-artifact directory is built, and therefore the
 * single place the ids that reach it are guarded.
 *
 * Repair R5. This join used to be written at four sites; `createRequestArtifact`
 * guarded its session id and the other three did not. The two ids are the whole
 * of the invariant — `role` is a path segment too, and the closed-set check its
 * callers perform is not visible from here.
 *
 * The guard belongs HERE and not at the entry points because the invariant is
 * the resolved path, not the flag. `transitionRequestArtifact` is the measured
 * cost: it performs no join of its own (it delegates the path to
 * `showRequestArtifact`), so it had no guard and no join to hang one on.
 * `--session-id ../../../PWNED-R34` resolved `.peaks/_runtime/../../../PWNED-R34`,
 * wrote `state: blocked` to a file outside the project root, and only then threw
 * — from `emitObservabilityEvent`'s own session-id check, i.e. after the write.
 */
export function requestArtifactRequestsDir(
  projectRoot: string,
  sessionId: string,
  role: RequestArtifactRole
): string {
  // `guardRuntimeSegment`, which performs the same `isUnsafePathInput` check
  // this function used to spell inline. The join itself now *requires* the
  // brand, so a caller that reaches this dir without a guard does not compile.
  return runtimeRoot(projectRoot).join(
    guardRuntimeSegment(sessionId, 'session id'),
    guardRuntimeSegment(role, 'role'),
    guardRuntimeSegment('requests', 'leaf')
  );
}

export async function listMarkdownFiles(dir: string): Promise<string[]> {
  if (!(await isDirectory(dir))) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
}
