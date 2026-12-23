// src/services/session/session-resolution.ts
//
// Resolves the active session id for a project. The caller binding outranks
// the project-global binding; the canonical variant uses the
// canonicalize-on-read comparison for both sides.

import { resolveCallerBinding } from './caller-binding-service.js';
import { resolveCallerProjection } from './resolve-caller-id.js';
import { readSessionFile, readSessionFileCanonical } from './session-binding-file.js';

/**
 * Get the current session ID without creating a new one. Returns null if no
 * session exists.
 *
 * Read order is (1) the per-caller binding when `resolveCallerProjection`
 * succeeds and that binding is still usable, (2) the project-level
 * `session.json`, (3) null. `PEAKS_CALLER_NOT_RESOLVED` falls through to the
 * `session.json` path, so no caller-facing exit changes.
 */
export function getSessionId(projectRoot: string): string | null {
  const { sessionId } = resolveCallerBoundSession(projectRoot);
  if (sessionId !== null) return sessionId;
  const info = readSessionFile(projectRoot);
  return info?.sessionId ?? null;
}

/**
 * Resolve the current session id with canonicalize-on-read semantics. The
 * progress subcommands use this variant because `getSessionId` returns null
 * any time the stored `projectRoot` form differs from the caller-passed form
 * (e.g. stored is "." from inside the project dir; caller is the absolute
 * realpath). When `getSessionId` returns null, callers like `ensureSession`
 * create a brand-new session and overwrite the binding.
 */
export function getSessionIdCanonical(
  projectRoot: string,
  callerIdOverride?: string | null
): string | null {
  const { sessionId } = resolveCallerBoundSession(projectRoot, callerIdOverride);
  if (sessionId !== null) return sessionId;
  const info = readSessionFileCanonical(projectRoot);
  return info?.sessionId ?? null;
}

/**
 * Outcome of the caller-binding half of session resolution.
 *
 * `staleSessionId` is the id of a per-caller binding that was skipped because
 * its session tree is gone. It exists so the fall-through is observable: a
 * caller can tell "this caller has no binding" apart from "this caller's
 * binding pointed at a session tree that is gone".
 */
export type CallerBoundSession = {
  sessionId: string | null;
  staleSessionId: string | null;
};

/**
 * The caller-first lookup. This caller's binding outranks the project-global
 * `session.json`. A binding whose bound session directory is gone is stale, is
 * not trusted, and is reported through `staleSessionId` instead of being
 * returned as if it were live.
 *
 * Returns `{ sessionId: null, staleSessionId: null }` when caller-id
 * resolution fails, when no per-caller file exists, or when the file is
 * malformed.
 */
export function resolveCallerBoundSession(
  projectRoot: string,
  callerIdOverride?: string | null
): CallerBoundSession {
  try {
    const callerId =
      typeof callerIdOverride === 'string' && callerIdOverride.length > 0
        ? callerIdOverride
        : resolveCallerProjection({ projectRoot, env: process.env }).callerId;
    const resolution = resolveCallerBinding(projectRoot, callerId);
    if (resolution.status === 'bound') {
      return { sessionId: resolution.binding.peakSessionId, staleSessionId: null };
    }
    if (resolution.status === 'stale') {
      return { sessionId: null, staleSessionId: resolution.binding.peakSessionId };
    }
    return { sessionId: null, staleSessionId: null };
  } catch {
    // Caller-id resolution failed (for example PEAKS_CALLER_NOT_RESOLVED):
    // there is no per-caller binding to trust, so the caller falls through to
    // the project-level file.
    return { sessionId: null, staleSessionId: null };
  }
}
