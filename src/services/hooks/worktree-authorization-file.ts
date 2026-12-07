// src/services/hooks/worktree-authorization-file.ts
//
// The on-disk authorization record: read, validate, append, consume and
// revoke. Every writer goes through the same temp + rename helper so diffs and
// recovery tools see one shape.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { getSessionDir } from '../session/getSessionDir.js';
import {
  WORKTREE_AUTH_FILE,
  type AuthorizationFile,
  type OperationType,
  type WorktreeAuthCheckInput,
  type WorktreeAuthorization
} from './worktree-authorization-types.js';

/** 16 hex chars is enough for tie-breaking; the gate never uses this as a security boundary. */
const AUTH_FINGERPRINT_LENGTH = 16;

/** The scalar fields every grant must carry as a string. */
const REQUIRED_STRING_FIELDS = ['reason', 'issuedAt', 'expiresAt'] as const;

/** The scalar fields that may be `null` but otherwise must be strings. */
const OPTIONAL_STRING_FIELDS = ['promptHash', 'requestId'] as const;

/** The two boolean flags every grant carries. */
const REQUIRED_BOOLEAN_FIELDS = ['consume', 'consumed'] as const;

/** Stable identifier of the current "user authorization" — derived from session + tool + key args. */
export function currentAuthFingerprint(input: WorktreeAuthCheckInput): string {
  const seed = `${input.sessionId}|${input.toolName}|${input.command ?? ''}|${input.isolation ?? ''}`;
  return createHash('sha1').update(seed).digest('hex').slice(0, AUTH_FINGERPRINT_LENGTH);
}

/** The file the gate reads. Default location: `.peaks/_runtime/<sessionId>/worktree-auth.json`. */
export function worktreeAuthFilePath(projectRoot: string, sessionId: string): string {
  return join(getSessionDir(projectRoot, sessionId), WORKTREE_AUTH_FILE);
}

export class WorktreeAuthFileInvalidError extends Error {
  readonly path: string;
  constructor(message: string, opts: { path: string }) {
    super(message);
    this.name = 'WorktreeAuthFileInvalidError';
    this.path = opts.path;
  }
}

function isOperationType(value: string): value is OperationType {
  return (
    value === 'git-worktree' ||
    value === 'agent-isolation-worktree' ||
    value === 'git-stash-mutating' ||
    value === 'git-worktree-other'
  );
}

function isWorktreeAuthorization(value: unknown): value is WorktreeAuthorization {
  if (value === null || typeof value !== 'object') return false;
  const g = value as Record<string, unknown>;
  if (typeof g.operation !== 'string' || !isOperationType(g.operation)) return false;
  if (!REQUIRED_STRING_FIELDS.every((key) => typeof g[key] === 'string')) return false;
  if (!OPTIONAL_STRING_FIELDS.every((key) => g[key] === null || typeof g[key] === 'string')) {
    return false;
  }
  if (!REQUIRED_BOOLEAN_FIELDS.every((key) => typeof g[key] === 'boolean')) return false;
  return true;
}

function isAuthorizationFile(value: unknown): value is AuthorizationFile {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.schemaVersion !== 1) return false;
  if (typeof v.sessionId !== 'string') return false;
  if (typeof v.createdAt !== 'string') return false;
  if (!Array.isArray(v.grants)) return false;
  return v.grants.every(isWorktreeAuthorization);
}

/**
 * Read + validate the on-disk grant file. Returns `null` for "no file" (not an
 * error — just no auth recorded yet). Throws `WorktreeAuthFileInvalidError`
 * for malformed JSON / wrong shape / wrong sessionId — the gate treats this as
 * deny, not allow. We never silently fail open.
 */
export function readAuthorization(
  projectRoot: string,
  sessionId: string
): AuthorizationFile | null {
  const path = worktreeAuthFilePath(projectRoot, sessionId);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new WorktreeAuthFileInvalidError(
      `worktree-auth.json: invalid JSON (${(error as Error).message})`,
      { path }
    );
  }
  if (!isAuthorizationFile(parsed)) {
    throw new WorktreeAuthFileInvalidError(
      'worktree-auth.json: shape does not match AuthorizationFile',
      { path }
    );
  }
  if (parsed.sessionId !== sessionId) {
    throw new WorktreeAuthFileInvalidError(
      `worktree-auth.json: sessionId mismatch (file=${parsed.sessionId}, caller=${sessionId})`,
      { path }
    );
  }
  return parsed;
}

function isSameGrant(a: WorktreeAuthorization, b: WorktreeAuthorization): boolean {
  return (
    a.operation === b.operation &&
    a.issuedAt === b.issuedAt &&
    a.expiresAt === b.expiresAt &&
    a.reason === b.reason
  );
}

function writeAuthorizationAtomic(path: string, file: AuthorizationFile): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  renameSync(tmp, path);
}

/** A synthetic "allow" decision returned for tool calls the gate does not inspect. */
export function syntheticAllow(): WorktreeAuthorization {
  return {
    operation: 'git-worktree',
    reason: 'passthrough',
    promptHash: null,
    requestId: null,
    issuedAt: '1970-01-01T00:00:00.000Z',
    expiresAt: '9999-12-31T23:59:59.999Z',
    consume: false,
    consumed: true
  };
}

/** Mark a single-use grant as consumed. Writes the whole file back atomically. */
export function markConsumed(
  projectRoot: string,
  sessionId: string,
  consumed: WorktreeAuthorization
): void {
  const path = worktreeAuthFilePath(projectRoot, sessionId);
  if (!existsSync(path)) {
    // Race: the file vanished between read and write. Treat as "already
    // consumed" — re-running the grant command is the recovery path; we do not
    // write a partial file.
    return;
  }
  const file = readAuthorization(projectRoot, sessionId);
  if (file === null) return;
  const next: AuthorizationFile = {
    ...file,
    grants: file.grants.map((g) =>
      g === consumed || isSameGrant(g, consumed) ? { ...g, consumed: true } : g
    )
  };
  writeAuthorizationAtomic(path, next);
}

/** CLI writer used by `peaks worktree auth grant`. Appends to the grant list. */
export function writeAuthorization(
  projectRoot: string,
  sessionId: string,
  authorization: WorktreeAuthorization
): void {
  const existing = readAuthorization(projectRoot, sessionId);
  const next: AuthorizationFile = {
    schemaVersion: 1,
    sessionId,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    grants: [...(existing?.grants ?? []), authorization]
  };
  const path = worktreeAuthFilePath(projectRoot, sessionId);
  writeAuthorizationAtomic(path, next);
}

/** Revoke (delete) every unconsumed grant in the file. Used by `peaks worktree auth revoke`. */
export function clearAllGrants(projectRoot: string, sessionId: string): { removed: number } {
  const file = readAuthorization(projectRoot, sessionId);
  if (file === null) return { removed: 0 };
  const remaining = file.grants.filter((g) => g.consumed);
  const removed = file.grants.length - remaining.length;
  if (remaining.length === 0) {
    const path = worktreeAuthFilePath(projectRoot, sessionId);
    if (existsSync(path)) {
      unlinkSync(path);
    }
    return { removed };
  }
  writeAuthorizationAtomic(worktreeAuthFilePath(projectRoot, sessionId), {
    ...file,
    grants: remaining
  });
  return { removed };
}
