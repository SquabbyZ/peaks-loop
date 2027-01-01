/**
 * Request-artifact reads: summaries, list, and show.
 *
 * Split out of `request-artifact-service.ts`. The one-axis layout is
 * `.peaks/_runtime/<sid>/<role>/requests/`; lookups fall back to the legacy
 * `${requestId}.md` filename and otherwise use the slug rule that owns the
 * numbered-filename prefix.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory, listDirectories } from 'peaks-loop-shared/fs';

import { requestIdFromFileName, slugifyDescription } from '../../shared/incrementing-number.js';
import { runtimeRoot } from '../../shared/runtime-root.js';
import type { RequestType } from './artifact-prerequisites.js';
import { extractMetadata, type RequestTypeSource } from './request-artifact-metadata.js';
import { REQUEST_ID_PATTERN } from './request-id.js';
import type { RequestArtifactRole } from './artifact-templates.js';
import {
  VALID_ROLES,
  listMarkdownFiles,
  requestArtifactRequestsDir
} from './request-artifact-shared.js';

export type RequestArtifactSummary = {
  role: RequestArtifactRole;
  /**
   * Durable scope of the artifact: the top-level `.peaks/_runtime/<sessionId>/`
   * the prerequisite gate resolves paths under this dir (not the body
   * `- session:` line), so the file body and the on-disk path agree.
   */
  sessionId: string;
  /**
   * Session binding (which developer's local session wrote the file).
   * Read from the file body's `- session:` line. Falls back to `sessionId`
   * when the body is missing the line. For back-compat with legacy
   * session-id dirs, this may equal the dir name.
   */
  writerSessionId?: string;
  requestId: string;
  path: string;
  state: string;
  requestType: RequestType;
  /** Whether `requestType` was recorded in the body or substituted. See `RequestTypeSource`. */
  requestTypeSource: RequestTypeSource;
  createdAt?: string;
};

export type ListRequestArtifactsOptions = {
  projectRoot: string;
  sessionId?: string;
  role?: RequestArtifactRole;
};

export type ShowRequestArtifactOptions = {
  projectRoot: string;
  role: RequestArtifactRole;
  requestId: string;
  sessionId?: string;
};

export type ShowRequestArtifactResult = RequestArtifactSummary & {
  content: string;
};

async function readSummary(
  dir: string,
  role: RequestArtifactRole,
  fileName: string,
  sessionId: string
): Promise<RequestArtifactSummary> {
  const path = join(dir, fileName);
  const body = await readFile(path, 'utf8');
  const {
    state,
    createdAt,
    requestType,
    requestTypeSource,
    sessionId: bodySessionId
  } = extractMetadata(body);
  // The id, stripped by the rule that writes the prefix (see `buildNumberedFilename`).
  const requestId = requestIdFromFileName(fileName) ?? fileName.replace(/\.md$/, '');
  // Repair R5: this used to take the *scope* path fragment (`_runtime/<sid>`)
  // and re-join it onto the project root, then strip the prefix back off to
  // recover the bare session id. The round-trip was the escape's carrier — an
  // unsafe id rode it into `path` unguarded. The directory now arrives already
  // resolved and already guarded (`requestArtifactRequestsDir`), and the bare
  // session id arrives as itself, so neither is re-derived here.
  const summary: RequestArtifactSummary = {
    role,
    sessionId,
    requestId,
    path,
    state,
    requestType,
    requestTypeSource,
    writerSessionId: bodySessionId ?? sessionId
  };
  if (createdAt !== undefined) {
    summary.createdAt = createdAt;
  }
  return summary;
}

export async function listRequestArtifacts(
  options: ListRequestArtifactsOptions
): Promise<RequestArtifactSummary[]> {
  const peaksRoot = join(options.projectRoot, '.peaks');
  if (!(await isDirectory(peaksRoot))) {
    return [];
  }
  // One-axis (session-id-only) layout: the canonical on-disk root for
  // request artifacts is `.peaks/_runtime/<sid>/<role>/requests/`. The
  // pre-F3 `.peaks/_runtime/<sid>/<role>/requests/` legacy home is no longer
  // scanned. The user has forbidden the `.peaks/_runtime/<id>/` root layout —
  // the CLI guarantees no such dirs are created. See
  // `.peaks/memory/2026-06-21-peaks-request-session-id-leaks-into-change-id.md`.
  // Repair R5: `scopes` holds bare session ids. It used to hold the joined
  // fragment `_runtime/<sid>` so that `readSummary` could re-join it to the
  // project root; the directory is built once, below, by the guard.
  const scopes: string[] = [];
  if (options.sessionId !== undefined) {
    scopes.push(options.sessionId);
  } else {
    // Read-only enumeration of the root itself, so `dir()` and not `join()`.
    const runtimeDir = runtimeRoot(options.projectRoot).dir();
    if (await isDirectory(runtimeDir)) {
      scopes.push(...(await listDirectories(runtimeDir)));
    }
  }
  const roles = options.role !== undefined ? [options.role] : Array.from(VALID_ROLES);
  const summaries: RequestArtifactSummary[] = [];
  for (const scope of scopes) {
    for (const role of roles) {
      const dir = requestArtifactRequestsDir(options.projectRoot, scope, role);
      const fileNames = await listMarkdownFiles(dir);
      for (const fileName of fileNames) {
        summaries.push(await readSummary(dir, role, fileName, scope));
      }
    }
  }
  return summaries;
}

export async function showRequestArtifact(
  options: ShowRequestArtifactOptions
): Promise<ShowRequestArtifactResult | null> {
  if (!VALID_ROLES.has(options.role)) {
    throw new Error(`Invalid role: ${String(options.role)} (expected prd, ui, rd, qa, sc, design)`);
  }
  if (!REQUEST_ID_PATTERN.test(options.requestId)) {
    throw new Error(
      `Invalid request id: ${options.requestId} (expected letters, digits, dots, underscores, or dashes)`
    );
  }

  // Search for files matching the requestId (supports both legacy and numbered formats)
  // The numbered format lowercases the request id into a kebab slug
  // (`buildNumberedFilename`), so the endsWith must compare against the SAME
  // `...-split-batcha.md` and must still resolve here.
  const slug = slugifyDescription(options.requestId);
  const findFileInDir = async (dir: string): Promise<{ fileName: string; path: string } | null> => {
    const files = await listMarkdownFiles(dir);
    for (const file of files) {
      // Match legacy format: ${requestId}.md
      if (file === `${options.requestId}.md`) {
        return { fileName: file, path: join(dir, file) };
      }
      // Match the id this filename carries, by the ONE rule that owns it
      if (requestIdFromFileName(file) === slug) {
        return { fileName: file, path: join(dir, file) };
      }
    }
    return null;
  };

  // One-axis (session-id-only) layout: the canonical on-disk root is
  // `.peaks/_runtime/<sid>/<role>/requests/`. The pre-F3
  // `.peaks/_runtime/<sid>/<role>/requests/` legacy home is no longer
  // scanned. The user has forbidden the `.peaks/_runtime/<id>/` root layout.
  if (options.sessionId !== undefined) {
    const dir = requestArtifactRequestsDir(options.projectRoot, options.sessionId, options.role);
    const found = await findFileInDir(dir);
    if (found === null) {
      return null;
    }
    return await readRequestArtifact(dir, options.role, found, options.sessionId);
  }

  const runtimeDir = runtimeRoot(options.projectRoot).dir();
  if (!(await isDirectory(runtimeDir))) {
    return null;
  }
  for (const sid of await listDirectories(runtimeDir)) {
    const dir = requestArtifactRequestsDir(options.projectRoot, sid, options.role);
    const found = await findFileInDir(dir);
    if (found !== null) {
      return await readRequestArtifact(dir, options.role, found, sid);
    }
  }
  return null;
}

/** Read the summary + content for a found request file; treat a read
 * error on the content as "not found" so the caller can fall through
 * to the next candidate (the on-disk file may be partially written). */
async function readRequestArtifact(
  dir: string,
  role: RequestArtifactRole,
  found: { fileName: string; path: string },
  sessionId: string
): Promise<ShowRequestArtifactResult | null> {
  const summary = await readSummary(dir, role, found.fileName, sessionId);
  let content: string | null = null;
  try {
    content = await readFile(found.path, 'utf8');
  } catch (error: unknown) {
    // Unreadable artifact content: leave it absent.
    void error;
    content = null;
  }
  return content === null ? null : { ...summary, content };
}
