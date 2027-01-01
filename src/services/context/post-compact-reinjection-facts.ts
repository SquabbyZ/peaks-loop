/**
 * Post-compact re-injection — fact resolution.
 *
 * Reads the engineering state the card is built from (session id, job shape,
 * job progress and the newest request artifact). Every source is individually
 * guarded and reports into `unresolved`; nothing here throws. Split out of
 * `post-compact-reinjection.ts` to keep that module under the raw-line cap.
 */

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { readJobShapeDecision } from '../code/job-shape-decision.js';
import { tryReadJobProgress } from '../job/job-progress-store.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';

import type { PostCompactReinjectionFacts } from './post-compact-reinjection-model.js';

/**
 * Find the most recently modified request artifact under the session tree.
 *
 * A POINTER RESOLVER, not a content reader: it returns the artifact's name and
 * never opens it. Limited to `<session>/<role>/requests/*.md`, so the answer
 * cannot be an unrelated newer markdown file. Failures are returned alongside
 * the answer, because a bare `catch { continue }` makes "no requests yet" and
 * "the directory could not be read" indistinguishable — only `ENOENT` is silent.
 */
function readRequestFileNames(requestsDir: string, role: string, warnings: string[]): string[] {
  try {
    return readdirSync(requestsDir).filter((name) => name.endsWith('.md'));
  } catch (err) {
    if (errnoCode(err) !== 'ENOENT') warnings.push(`requests dir unreadable: ${role}/requests`);
    return [];
  }
}

function requestFileMtime(
  requestsDir: string,
  role: string,
  name: string,
  warnings: string[]
): number | null {
  try {
    return statSync(join(requestsDir, name)).mtimeMs;
  } catch {
    // A single unreadable artifact must not hide the rest of the tree, but
    // it must not disappear either — a rename/delete racing this read is
    // the likely cause and it is worth knowing the answer is partial.
    warnings.push(`request artifact unreadable: ${role}/requests/${name}`);
    return null;
  }
}

function findLatestRequestArtifact(
  projectRoot: string,
  sessionId: string
): { readonly rel: string | null; readonly warnings: readonly string[] } {
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  if (!resolved.ok) return { rel: null, warnings: [] };
  const warnings: string[] = [];
  let roles: string[];
  try {
    roles = readdirSync(resolved.dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (err) {
    // No session tree at all is the ordinary "nothing to point at" case; any
    // other failure is reported.
    if (errnoCode(err) !== 'ENOENT') warnings.push(`session tree unreadable: ${sessionId}`);
    return { rel: null, warnings };
  }
  let best: { rel: string; mtimeMs: number } | null = null;
  for (const role of roles) {
    const requestsDir = join(resolved.dir, role, 'requests');
    for (const name of readRequestFileNames(requestsDir, role, warnings)) {
      const mtimeMs = requestFileMtime(requestsDir, role, name, warnings);
      if (mtimeMs === null) continue;
      if (best === null || mtimeMs > best.mtimeMs) {
        best = { rel: `${role}/requests/${name}`, mtimeMs };
      }
    }
  }
  return { rel: best === null ? null : best.rel, warnings };
}

/** The POSIX errno code on a thrown value, or `undefined` for anything else. */
function errnoCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

type JobContext = {
  readonly jobId: string | null;
  readonly isJob: boolean;
  readonly progress: PostCompactReinjectionFacts['progress'];
};

/** Read the job-shape decision + progress, reporting failures into `unresolved`. */
function resolveJobContext(
  projectRoot: string,
  sessionId: string | null,
  unresolved: string[]
): JobContext {
  let jobId: string | null = null;
  let isJob = false;
  if (sessionId !== null) {
    try {
      const record = readJobShapeDecision(projectRoot, sessionId);
      isJob = record.decision.isJob;
      jobId = record.decision.suggestedJobId;
    } catch {
      unresolved.push('job-shape (not decided for this session)');
    }
  }

  let progress: PostCompactReinjectionFacts['progress'] = null;
  if (sessionId !== null && jobId !== null) {
    try {
      const read = tryReadJobProgress(projectRoot, sessionId, jobId);
      if (read === null) {
        unresolved.push('job-progress (no progress.json yet)');
      } else {
        progress = { done: read.done, total: read.total, currentSlice: read.currentSlice };
      }
    } catch {
      unresolved.push('job-progress (unreadable)');
    }
  }

  return { jobId, isJob, progress };
}

/** The newest request artifact pointer, reporting failures into `unresolved`. */
function resolveLatestRequest(
  projectRoot: string,
  sessionId: string | null,
  unresolved: string[]
): string | null {
  let latestRequest: string | null = null;
  if (sessionId !== null) {
    try {
      const found = findLatestRequestArtifact(projectRoot, sessionId);
      latestRequest = found.rel;
      for (const warning of found.warnings) unresolved.push(`latest-request (${warning})`);
    } catch {
      // The resolver reports its own failures; this is only for the
      // unforeseen, and it is still reported rather than silently dropped.
      unresolved.push('latest-request (resolver threw)');
    }
    if (latestRequest === null) unresolved.push('latest-request (none on disk)');
  }
  return latestRequest;
}

/** Never throws: each source is guarded and reports into `unresolved`. */
export function resolvePostCompactReinjectionFacts(input: {
  readonly projectRoot: string;
  readonly sessionId?: string | null | undefined;
}): PostCompactReinjectionFacts {
  const projectRoot = input.projectRoot;
  const unresolved: string[] = [];

  let sessionId: string | null = input.sessionId ?? null;
  if (sessionId === null) {
    try {
      sessionId = getSessionIdCanonical(projectRoot);
    } catch {
      sessionId = null;
    }
    if (sessionId === null) unresolved.push('session-id (no canonical binding)');
  }

  const { jobId, isJob, progress } = resolveJobContext(projectRoot, sessionId, unresolved);
  const latestRequest = resolveLatestRequest(projectRoot, sessionId, unresolved);

  return { projectRoot, sessionId, jobId, isJob, progress, latestRequest, unresolved };
}
