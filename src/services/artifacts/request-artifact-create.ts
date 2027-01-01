/**
 * Request-artifact creation for `peaks request init`.
 *
 * Split out of `request-artifact-service.ts`. Validates the role and request
 * id, resolves the session scope, refuses a duplicate request id, renders the
 * template, and (with `apply`) writes the file plus the QA-initiated marker.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import {
  buildNumberedFilename,
  getNextNumber,
  requestIdFromFileName,
  slugifyDescription
} from '../../shared/incrementing-number.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { guardRuntimeSegment, runtimeRoot } from '../../shared/runtime-root.js';
import { ensureSession, getSessionIdCanonical } from '../session/session-manager.js';
import type { RequestType } from './artifact-prerequisites.js';
import { renderTemplate, type RequestArtifactRole } from './artifact-templates.js';
import { markQaInitiated } from './qa-initiated-marker.js';
import { REQUEST_ID_PATTERN } from './request-id.js';
import {
  VALID_ROLES,
  defaultClock,
  listMarkdownFiles,
  requestArtifactRequestsDir
} from './request-artifact-shared.js';

export type CreateRequestArtifactOptions = {
  role: RequestArtifactRole;
  requestId: string;
  projectRoot: string;
  sessionId?: string;
  /**
   * Optional explicit session-id scope. When set, the artifact file lands at
   * `.peaks/_runtime/<sessionId>/<role>/requests/...`. When unset, falls back
   * to the binding, then to the requestId. The CLI's `--session-id <scope>`
   * flag uses this to preserve the legacy "session-id as scope dir name"
   * behavior.
   */
  apply?: boolean;
  requestType?: RequestType;
  clock?: () => string;
  /**
   * this artifact creation (resolved via `resolveCallerId` by the CLI).
   * Recorded in the JSON envelope and on the artifact body's frontmatter
   * so a future reader knows which caller produced it. The caller-keyed
   * binding file itself is at `.peaks/_runtime/callers/<callerId>.json`;
   * the per-caller active-skill marker is at
   * `.peaks/_runtime/<peakSid>/active-skill-<callerId>.json` (D6).
   */
  callerId?: string;
};

export type CreateRequestArtifactResult = {
  role: RequestArtifactRole;
  requestId: string;
  sessionId: string;
  path: string;
  content: string;
  applied: boolean;
  /**
   * (D4 priority: flag > env > platform fallback) when --caller-id
   * was passed. Omitted from the result when no callerId was set.
   */
  callerId?: string;
  /**
   * dir resolved under `.peaks/_runtime/<sid>/`. Always populated so
   * the sub-agent prompt can report a stable, canonical scope
   * location to the writer.
   */
  scopeDir: string;
};

/** A session id that looks like a date+session prefix must name a real dir. */
const LOOKS_LIKE_SESSION_ID = /^\d{4}-\d{2}-\d{2}-session-/;

export async function createRequestArtifact(
  options: CreateRequestArtifactOptions
): Promise<CreateRequestArtifactResult> {
  assertCreateOptions(options);
  const clock = options.clock ?? defaultClock;
  const timestamp = clock();

  // Use provided session ID or get/create current session. The session
  // id is the binding for the artifact file's location.
  //
  // file is now written under the SESSION dir
  // (`.peaks/_runtime/<sid>/<role>/requests/`) instead of the
  // change-id dir. The 2-tier fallback (canonical session → legacy
  // session) replaces the F3 3-tier fallback (per-change-id →
  // canonical session → legacy session). The change-id is preserved
  // in the artifact body's frontmatter (under `- change-id:`) for
  // human navigation; it is no longer a filesystem path key.
  const sessionId = await resolveCreateSessionId(options);
  // binding file is gone. Resolution order for the change-id (file
  // body metadata) is now:
  //   1. Explicit `options.sessionId` (CLI `--change-id`).
  //   2. The requestId itself (every request is its own scope by default).
  const sessionSlug = options.sessionId ?? options.requestId;

  // Build numbered path under the session dir (canonical post-F3 home).
  const requestsDir = requestArtifactRequestsDir(options.projectRoot, sessionId, options.role);
  await assertNoExistingRequest(requestsDir, options.requestId);

  const number = getNextNumber(requestsDir);
  const filename = buildNumberedFilename(number, options.requestId);
  const path = join(requestsDir, filename);

  const content = renderTemplate({
    role: options.role,
    requestId: options.requestId,
    sessionId,
    changeSlug: sessionSlug,
    timestamp,
    // `null`, not the default: an untyped request records no type, so the
    // reader's substitution stays visible as a substitution.
    requestType: options.requestType ?? null,
    projectRoot: options.projectRoot
  });

  if (options.apply !== true) {
    return buildCreateResult({ options, sessionId, path, content, applied: false });
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');

  // Create QA initiated marker so rd:qa-handoff gate can verify QA was invoked.
  // The writer is shared with `peaks request mark-qa-initiated`, the in-order
  // path for a QA role that wrote its artifact before this command ran.
  if (options.role === 'qa') {
    await markQaInitiated({ projectRoot: options.projectRoot, sessionId });
  }

  return buildCreateResult({ options, sessionId, path, content, applied: true });
}

function assertCreateOptions(options: CreateRequestArtifactOptions): void {
  if (!VALID_ROLES.has(options.role)) {
    throw new Error(`Invalid role: ${String(options.role)} (expected prd, ui, rd, qa, sc, design)`);
  }
  if (!REQUEST_ID_PATTERN.test(options.requestId)) {
    throw new Error(
      `Invalid request id: ${options.requestId} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
}

async function resolveCreateSessionId(options: CreateRequestArtifactOptions): Promise<string> {
  const sessionId = options.sessionId ?? (await ensureSession(options.projectRoot));
  // Sid axis. The rid axis is guarded three times above (`REQUEST_ID_PATTERN`
  // at :110, and again in the numbered-filename path); the session id was
  // never checked, so `--session-id ../../x` wrote the artifact outside the
  // project root under an `ok: true` envelope.
  if (isUnsafePathInput(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId} (must be a single path segment)`);
  }
  await assertSessionDirExists(options.projectRoot, sessionId);
  return sessionId;
}

/**
 * looks like a real session id (matches the date+session prefix)
 * but does NOT correspond to an actual session dir under
 * `.peaks/_runtime/`. Pre-F21 a sub-agent with a typo or stale
 * to write to a non-existent path. The check is intentionally
 * scoped to "looks like a real session id" — a sid like
 * `test-session` or `s` (no date prefix) is allowed through so
 * the existing F3 / slice-007 back-compat flows (e.g. the
 * `peaks request init --session-id <arbitrary-scope>` tests)
 * can still create the dir on demand via the writer's
 * `mkdir(..., { recursive: true })`.
 */
async function assertSessionDirExists(projectRoot: string, sessionId: string): Promise<void> {
  if (!LOOKS_LIKE_SESSION_ID.test(sessionId)) return;
  const sessionDir = runtimeRoot(projectRoot).join(guardRuntimeSegment(sessionId, 'session id'));
  if (await isDirectory(sessionDir)) return;
  const canonicalSid = getSessionIdCanonical(projectRoot);
  const hint =
    canonicalSid !== null
      ? `Use --session-id ${canonicalSid} or run 'peaks workspace init' to create a new session.`
      : `Run 'peaks workspace init' to create a new session.`;
  throw new Error(
    `session id '${sessionId}' does not exist in _runtime/. Current canonical binding is '${canonicalSid ?? '<none>'}'. ${hint}`
  );
}

/** Check if a file with this requestId already exists (regardless of number prefix). */
async function assertNoExistingRequest(requestsDir: string, requestId: string): Promise<void> {
  if (!(await isDirectory(requestsDir))) return;
  const existingFiles = await listMarkdownFiles(requestsDir);
  // The writer lowercases the request id into a kebab slug
  // (`buildNumberedFilename`), so the duplicate check compares against the SAME
  // slug — read off each filename by the one reader that owns the naming rule.
  const slug = slugifyDescription(requestId);
  const alreadyExists = existingFiles.some((file) => {
    if (file === `${requestId}.md`) return true;
    if (requestIdFromFileName(file) === slug) return true;
    return false;
  });
  if (alreadyExists) {
    throw new Error(
      `A request artifact with id "${requestId}" already exists in ${requestsDir}. Remove it before re-running peaks request init.`
    );
  }
}

function buildCreateResult(input: {
  options: CreateRequestArtifactOptions;
  sessionId: string;
  path: string;
  content: string;
  applied: boolean;
}): CreateRequestArtifactResult {
  const { options, sessionId, path, content, applied } = input;
  // session-axis dir (`.peaks/_runtime/<sid>/`). Pre-resolved here
  // so dry-run output reports the canonical scope location.
  const scopeDir = runtimeRoot(options.projectRoot).join(
    guardRuntimeSegment(sessionId, 'session id')
  );
  return {
    role: options.role,
    requestId: options.requestId,
    sessionId,
    path,
    content,
    applied,
    scopeDir,
    ...(options.callerId !== undefined ? { callerId: options.callerId } : {})
  };
}
