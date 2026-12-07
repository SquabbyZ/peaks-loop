// src/services/session/session-rotation.ts
//
// Drops the project-level binding (and the rotating caller's own binding) so
// the next `ensureSession` call generates a fresh session id. The on-disk
// session directory is left intact — rotation does not delete user data.

import { existsSync, unlinkSync } from 'node:fs';
import { getCallerBinding, getCallerBindingFile } from './caller-binding-service.js';
import { resolveCallerProjection } from './resolve-caller-id.js';
import {
  getLegacySessionFilePath,
  getSessionFilePath,
  readSessionFileCanonical
} from './session-binding-file.js';

/** Remove a file, reporting whether it was removed. A missing file is not an error. */
function tryRemoveFile(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

type CallerIdResult = { readonly ok: true; readonly callerId: string } | { readonly ok: false };

/** The rotating caller's id, or a tagged failure when none resolves. */
function resolveCallerId(projectRoot: string): CallerIdResult {
  try {
    return {
      ok: true,
      callerId: resolveCallerProjection({ projectRoot, env: process.env }).callerId
    };
  } catch {
    return { ok: false };
  }
}

/**
 * Drop the ROTATING caller's per-caller binding when it points at the session
 * being rotated out.
 *
 * Only that caller is affected: every other caller holds its own session on
 * purpose, so a second IDE window must not lose its binding because a sibling
 * window rotated. When no caller id is resolvable (CI / plain shell), there is
 * no per-caller binding to clear and this is a no-op.
 */
function clearRotatedCallerBinding(projectRoot: string, rotatedOutSessionId: string): void {
  const caller = resolveCallerId(projectRoot);
  if (!caller.ok) return;
  const binding = getCallerBinding(projectRoot, caller.callerId);
  if (binding === null || binding.peakSessionId !== rotatedOutSessionId) {
    return;
  }
  tryRemoveFile(getCallerBindingFile(projectRoot, caller.callerId));
}

/**
 * Drop the project-level session binding so the next `ensureSession()` call
 * auto-generates a fresh session id. Drops the legacy binding too, so a stale
 * read from another tool cannot re-bind the project after rotation.
 *
 * Returns the id of the session that was unbound, or `null` if no binding was
 * present. The caller is expected to surface that id so the user can find the
 * directory again.
 */
export function rotateSessionBinding(projectRoot: string): string | null {
  const previous = readSessionFileCanonical(projectRoot);
  if (previous === null) {
    return null;
  }
  const sessionFile = getSessionFilePath(projectRoot);
  if (existsSync(sessionFile)) {
    unlinkSync(sessionFile);
  }
  // A stale legacy binding is not blocking; best-effort removal.
  tryRemoveFile(getLegacySessionFilePath(projectRoot));
  // The project-global files are only half the rotation. Without clearing
  // this caller's binding, the next resolution still finds the session it
  // just rotated out of and reuses that id.
  clearRotatedCallerBinding(projectRoot, previous.sessionId);
  return previous.sessionId;
}
