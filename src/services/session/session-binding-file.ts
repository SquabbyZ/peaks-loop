// src/services/session/session-binding-file.ts
//
// The project-level session binding (`.peaks/_runtime/session.json`) and the
// read-only legacy fallback (`.peaks/.session.json`). Resolution and rotation
// are siblings.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { projectRootsMatch, stableRealPath } from '../../shared/path-utils.js';
import { tryParseJson } from '../../shared/json-parse.js';
import { SessionBindingSchema, type SessionBinding } from './session-file-schema.js';
import type { SessionInfo } from './session-manager-types.js';

// The canonical home is `.peaks/_runtime/session.json`. The legacy
// `.peaks/.session.json` path is preserved as a read-only fallback so older
// CLI versions keep working without a forced re-init.
const SESSION_FILE = 'session.json';
const LEGACY_SESSION_FILE = '.session.json';

export function getLegacySessionFilePath(projectRoot: string): string {
  return join(projectRoot, '.peaks', LEGACY_SESSION_FILE);
}

/**
 * Canonicalize a project root path. Returns the realpath (resolving symlinks),
 * or the `resolve()`d absolute form when the path does not exist, so the
 * function NEVER throws.
 */
function canonicalizeProjectRoot(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/**
 * Resolve a stored `projectRoot` value against the caller-passed
 * `projectRoot`, then canonicalize. Handles a relative stored form by
 * resolving it against the caller, and a non-canonical absolute form by
 * canonicalizing both sides to the same realpath.
 */
function resolveStoredAgainstCaller(stored: string, caller: string): string {
  const resolved = resolve(caller, stored);
  return canonicalizeProjectRoot(resolved);
}

/**
 * Get the path to the session file for a project. The canonical home is
 * `.peaks/_runtime/session.json`; the legacy `.peaks/.session.json` is a
 * read-only fallback.
 */
export function getSessionFilePath(projectRoot: string): string {
  return join(defaultStateRoot(projectRoot), SESSION_FILE);
}

/**
 * Which file a read should open: the canonical path when it exists, the legacy
 * path otherwise, and `null` when neither exists.
 */
function sessionFilePathToRead(projectRoot: string): string | null {
  const sessionFile = getSessionFilePath(projectRoot);
  const legacyFile = getLegacySessionFilePath(projectRoot);
  const pathToRead = existsSync(sessionFile) ? sessionFile : legacyFile;
  return existsSync(pathToRead) ? pathToRead : null;
}

type BindingRead = { readonly binding: SessionBinding | null };

/** Read a binding at `path` and keep it only when it names this project. */
function readBinding(path: string, projectRoot: string): BindingRead {
  try {
    const parsed = tryParseJson(readFileSync(path, 'utf8'), SessionBindingSchema);
    return {
      binding:
        parsed.ok && projectRootsMatch(parsed.value.projectRoot, projectRoot) ? parsed.value : null
    };
  } catch {
    return { binding: null };
  }
}

/** The canonicalize-on-read variant: both sides are canonicalized first. */
function readBindingCanonical(path: string, projectRoot: string): BindingRead {
  try {
    const parsed = tryParseJson(readFileSync(path, 'utf8'), SessionBindingSchema);
    return {
      binding:
        parsed.ok &&
        resolveStoredAgainstCaller(parsed.value.projectRoot, projectRoot) ===
          resolveStoredAgainstCaller(projectRoot, projectRoot)
          ? parsed.value
          : null
    };
  } catch {
    return { binding: null };
  }
}

/**
 * Read existing session info from disk. Returns null if no session file exists
 * or if it's invalid.
 *
 * The `projectRoot` comparison is canonicalized (separator, symlink, and — on
 * Windows only — case) via `projectRootsMatch`, so a stored form that differs
 * cosmetically from the caller-passed form still matches.
 */
export function readSessionFile(projectRoot: string): SessionBinding | null {
  const pathToRead = sessionFilePathToRead(projectRoot);
  if (pathToRead === null) return null;
  return readBinding(pathToRead, projectRoot).binding;
}

/**
 * Same as `readSessionFile` but canonicalizes BOTH the caller-passed and
 * stored `projectRoot` before comparing. Used by the canonical variant of
 * `getSessionId`.
 */
export function readSessionFileCanonical(projectRoot: string): SessionBinding | null {
  const pathToRead = sessionFilePathToRead(projectRoot);
  if (pathToRead === null) return null;
  return readBindingCanonical(pathToRead, projectRoot).binding;
}

/**
 * Write session info to disk at the canonical path. The runtime directory is
 * created on demand; the legacy file is not written.
 *
 * The persisted `projectRoot` is passed through `stableRealPath` so the stored
 * form is symlink-resolved and stable across callers. Reads tolerate either
 * form via `projectRootsMatch`, so bindings written by older versions keep
 * resolving.
 */
function writeSessionFile(projectRoot: string, info: SessionInfo): void {
  const sessionFile = getSessionFilePath(projectRoot);
  const dir = dirname(sessionFile);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  let canonicalProjectRoot: string;
  try {
    canonicalProjectRoot = stableRealPath(info.projectRoot);
  } catch {
    // Never block a write on canonicalization: if the path cannot be
    // realpath'd, persist the caller's form unchanged. Reads canonicalize
    // both sides anyway, so a non-canonical stored value still matches.
    canonicalProjectRoot = info.projectRoot;
  }
  const canonicalInfo: SessionInfo = { ...info, projectRoot: canonicalProjectRoot };
  writeFileSync(sessionFile, JSON.stringify(canonicalInfo, null, 2), 'utf8');
}

/**
 * Bind the project's current session to the given session id by writing the
 * project-level binding. This does not touch the per-session `session.json`
 * inside the runtime directory; that file is owned by `setSessionMeta`.
 */
export function setCurrentSessionBinding(projectRoot: string, sessionId: string): SessionInfo {
  const info: SessionInfo = {
    sessionId,
    createdAt: new Date().toISOString(),
    projectRoot
  };
  writeSessionFile(projectRoot, info);
  return info;
}
