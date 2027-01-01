/**
 * Session binding bridge — per-caller binding resolution for `ensureSession`.
 *
 * The result shapes and the caller-projection lookup used by the session bridge.
 * Extracted from `session-binding-bridge.ts` so that module stays under the
 * raw-line cap; the public types are re-exported from the parent module.
 */

import { resolveCallerBinding } from './caller-binding-service.js';
import { resolveCallerProjection } from './resolve-caller-id.js';

export type EnsureSessionOptions = {
  /**
   * When `true`, suppress the outer-session-mismatch auto-rotation.
   * The caller wants today's "stamp the field, do not rotate" behaviour
   * even when the outer session id has changed. Used by
   * `peaks workspace init --no-rotate-on-outer-mismatch`.
   */
  skipRotateOnOuterMismatch?: boolean;
};

/**
 * Result of `ensureSessionWithRotation`. When the bound session was
 * rotated because the outer session id had changed, `previousSessionId`
 * is the id of the unbound session and `rotationReason` is the structured
 * reason code the CLI surfaces in its JSON envelope.
 */
export type EnsureSessionResult = {
  sessionId: string;
  previousSessionId: string | null;
  rotationReason: 'outer-session-mismatch' | null;
};

/**
 * (if any) and look up the per-caller binding. Returns the bound
 * sessionId + creation timestamp, or `null` when caller-id
 * resolution fails (`PEAKS_CALLER_NOT_RESOLVED`) or no per-caller
 * file exists. The per-caller file is the 4.0.8 source of truth;
 * `ensureSession` consults it BEFORE `readSessionFile` so a binding
 * written by a previous call from the same caller is preferred over
 * a stale `session.json` (the legacy single-file binding).
 *
 * usable when its bound session directory still exists
 * (`resolveCallerBinding`). A binding pointing at a deleted session
 * directory is treated as absent, so `ensureSession` falls through and
 * rolls a fresh session instead of returning an id whose tree is gone.
 */
export function resolveCallerBindingForEnsure(
  projectRoot: string
): { sessionId: string; createdAt: string; callerId: string } | null {
  let projection;
  try {
    projection = resolveCallerProjection({ projectRoot, env: process.env });
  } catch (error: unknown) {
    // Unresolvable caller projection: report no ensured session.
    void error;
    return null;
  }
  try {
    const resolution = resolveCallerBinding(projectRoot, projection.callerId);
    if (resolution.status !== 'bound') return null;
    return {
      sessionId: resolution.binding.peakSessionId,
      createdAt: resolution.binding.createdAt,
      callerId: projection.callerId
    };
  } catch (error: unknown) {
    // Unreadable caller binding: report no ensured session.
    void error;
    return null;
  }
}
