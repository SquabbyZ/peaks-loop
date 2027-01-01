/**
 * Session × binding-store × outer-session bridge layer.
 *
 * v2.18.0: extracted from `session-manager.ts` to keep that file under
 * the Karpathy 800 LOC cap while the binding-store D2 sub-slice work
 * adds ~65 LOC over the next slice. The 4 blocks that moved here are
 * the natural "bridge" concern: the lower-level session-manager
 * primitives (read / write the project-level session binding, get /
 * rotate, etc.) are wired up here into the user-facing `ensureSession`
 * and the outer-session-aware `ensureSessionWithRotation`.
 *
 * `session-manager.ts` re-exports the two functions and the two result
 * types so the 5 external callers (`request-artifact-service.ts`,
 * `upgrade-commands.ts`, `init-command.ts`, plus 2 test files) keep
 * their import path.
 * Body of every function moved verbatim per Karpathy #3 (Surgical Changes).
 *
 * The filesystem helpers, outer-session resolution and per-caller binding
 * lookup live in the `-io`, `session-outer-resolution` and `session-ensure-support`
 * siblings; every public symbol is re-exported here.
 */

import { initWorkspace } from '../workspace/workspace-service.js';
import type { CallerBinding } from './caller-id-types.js';
import { setCallerBinding } from './caller-binding-service.js';
import { resolveCallerProjection } from './resolve-caller-id.js';
import {
  getSessionId,
  getSessionIdCanonical,
  getSessionMeta,
  rotateSessionBinding,
  setSessionMeta
} from './session-manager.js';
import {
  generateSessionId,
  readSessionFile,
  writeSessionFile,
  writeSessionMeta
} from './session-binding-bridge-io.js';
import { getCurrentOuterSessionId, getLastResolvedOuterValue } from './session-outer-resolution.js';
import {
  resolveCallerBindingForEnsure,
  type EnsureSessionOptions,
  type EnsureSessionResult
} from './session-ensure-support.js';

/**
 * (1) per-caller binding (caller-keyed, primary), (2) legacy
 * `session.json`, (3) fresh-generate. The per-caller lookup is
 * preferred when `resolveCallerProjection` succeeds AND the
 * per-caller file exists. When `resolveCallerProjection` throws
 * `PEAKS_CALLER_NOT_RESOLVED` we fall through to the session.json
 * path; the legacy fallback preserves existing CLI behaviour for
 * projects without an active IDE adapter.
 */
/** Stamp the current outer-session-id onto a bound session's meta (G3). */
function stampBoundSession(projectRoot: string, sessionId: string): void {
  const outerSessionId = getCurrentOuterSessionId(projectRoot);
  if (outerSessionId !== undefined) {
    setSessionMeta(projectRoot, sessionId, { outerSessionId });
  }
}

/** Regenerate the legacy `session.json` cache from the per-caller file. */
function ensureLegacySessionFile(
  projectRoot: string,
  binding: { sessionId: string; createdAt: string }
): void {
  if (readSessionFile(projectRoot) === null) {
    writeSessionFile(projectRoot, {
      sessionId: binding.sessionId,
      createdAt: binding.createdAt,
      projectRoot
    });
  }
}

/** Create a brand-new session (per-caller binding + legacy file + workspace). */
async function createFreshSession(projectRoot: string): Promise<string> {
  const sessionId = generateSessionId();
  const now = new Date().toISOString();
  const info = {
    sessionId,
    createdAt: now,
    projectRoot
  };

  // The per-caller file is the 4.0.8 source of truth; the legacy
  // `session.json` is a denormalized cache for consumers that have
  // not migrated to `getCallerBinding`. Per-caller file is written
  // FIRST; on partial-write failure of either file, the next
  // `ensureSession` will re-derive `session.json` from the
  // per-caller file via the tier-1 read path above.
  const newCallerId = (() => {
    try {
      return resolveCallerProjection({ projectRoot, env: process.env }).callerId;
    } catch (error: unknown) {
      void error; // Caller projection unavailable: fall back to no new caller id.
      return null;
    }
  })();
  if (newCallerId !== null) {
    const payload: CallerBinding = {
      callerId: newCallerId,
      peakSessionId: sessionId,
      projectRoot,
      createdAt: now,
      skill: 'peaks-code',
      mode: 'unknown',
      gate: 'startup'
    };
    try {
      setCallerBinding(projectRoot, newCallerId, payload);
    } catch (error: unknown) {
      // best effort; session.json write below is the legacy fallback
      void error;
    }
  }

  writeSessionFile(projectRoot, info);

  await initWorkspace({ projectRoot, sessionId });

  // Initialize session metadata inside the session directory.
  // the env → file-cache → undefined resolution chain also reads the
  // SessionStart-written cache on first bind.
  const outerSessionId = getCurrentOuterSessionId(projectRoot);
  writeSessionMeta(projectRoot, sessionId, {
    sessionId,
    projectRoot,
    createdAt: now,
    ...(outerSessionId !== undefined ? { outerSessionId } : {})
  });

  return sessionId;
}

export async function ensureSession(projectRoot: string): Promise<string> {
  const callerBinding = resolveCallerBindingForEnsure(projectRoot);
  if (callerBinding !== null) {
    // Already-bound path via caller-binding (primary). Stamp the
    // current outer-session-id onto the bound session's meta (G3), then
    // regenerate the legacy `session.json` cache when it is missing.
    stampBoundSession(projectRoot, callerBinding.sessionId);
    ensureLegacySessionFile(projectRoot, callerBinding);
    return callerBinding.sessionId;
  }

  const existing = readSessionFile(projectRoot);
  if (existing) {
    // already-bound invocation, stamp the current outer-session-id
    // onto the bound session's meta so the on-disk
    // `.peaks/_runtime/<sid>/session.json` always reflects the latest
    // outer signal — not a stale value captured at session creation
    // time.
    stampBoundSession(projectRoot, existing.sessionId);
    return existing.sessionId;
  }

  // read returns null (e.g. the binding was written with the relative
  // form "." from inside the project dir, but the caller passes the
  // absolute realpath), fall through to the canonical-fallback read.
  // `ensureSession` is a session-creating primitive — its caller
  // wants the existing binding if one exists, even if the projectRoot
  // forms differ. Without this fallback, a sub-agent that anchors via
  // `cd <repo> && peaks skill presence:set` and then runs
  // `peaks request init --project <abs-path>` would auto-generate a
  // new session and create an orphan dir.
  //
  // The strict-equality read is preserved for modules that depend on
  // the "no session bound" code path. The canonical-fallback is opt-in
  // for `ensureSession` only.
  const canonical = getSessionIdCanonical(projectRoot);
  if (canonical !== null) {
    return canonical;
  }

  return createFreshSession(projectRoot);
}

/**
 * Outer-session-aware wrapper around `ensureSession`.
 *
 * session id (sourced from `PEAKS_OUTER_SESSION_ID` with
 * `CLAUDE_CODE_SESSION_ID` as the Claude-Code fallback) differs from
 * the outer session id recorded on the *bound* peaks session's
 * `.peaks/_runtime/<sid>/session.json`, the project-level session
 * binding is rotated before `ensureSession` is called. The old
 * session dir is preserved on disk (data is never wiped) — only the
 * binding changes — and the rotation is surfaced in the return value
 * so the CLI can include it in the JSON envelope.
 *
 * Rotation is suppressed in four cases (all false-positive guards):
 *
 *   1. The current outer session id is undefined (no env var set) —
 *      there is no signal to compare against, defaulting to "do not
 *      rotate" avoids orphaning the session.
 *   2. The bound session has no recorded `outerSessionId` (legacy
 *      session predating the outer-session contract) — there is no
 *      signal on the other side either.
 *   3. The bound session's recorded outer session id matches the
 *      current one (reconnect within the same Claude session) — this
 *      is the common case, not a swap.
 *      `lastResolvedOuter.value` was already set to `currentOuterSessionId`
 *      in this process and `boundOuter` equals that same value. Long-
 *      running presence-lease writers that re-resolve within a single
 *      process must not rotate on every CLI heartbeat. The module-scoped
 *      state is per-process; each fresh CLI invocation starts with
 *      `lastResolvedOuter === null`, so this guard cannot leak across
 *      processes. The 4th guard ONLY fires when `lastResolvedOuter.value`
 *      is a defined string (an undefined last-resolved value still
 *      falls through to the legacy comparison path).
 *
 * When `options.skipRotateOnOuterMismatch === true`, the rotation
 * check is short-circuited and the binding is preserved (opt-out for
 * `peaks workspace init --no-rotate-on-outer-mismatch`). The wrapper
 * still delegates to `ensureSession` so the caller gets the existing
 * binding on a reconnect and a fresh id on a first run.
 *
 * Existing public surface is preserved: `ensureSession` is unchanged.
 * This wrapper is the new entry point the CLI uses.
 */
export async function ensureSessionWithRotation(
  projectRoot: string,
  options?: EnsureSessionOptions
): Promise<EnsureSessionResult> {
  const skipRotate = options?.skipRotateOnOuterMismatch === true;
  // the rotation-decision comparison sees the SessionStart cache
  // when the env vars are unset (sub-process / nested invocation).
  const currentOuterSessionId = getCurrentOuterSessionId(projectRoot);

  // Compute the rotation decision up front. We only rotate when ALL
  // three pre-conditions hold: (a) the current outer session id is
  // defined, (b) the bound session has a recorded outer session id,
  // and (c) the two differ. The bound session id is the *first*
  // read so we can use it both for the comparison and for the
  // rotation result.
  const boundSessionId = getSessionId(projectRoot);
  let rotated: string | null = null;
  let rotationReason: 'outer-session-mismatch' | null = null;
  if (boundSessionId !== null && currentOuterSessionId !== undefined) {
    const boundMeta = getSessionMeta(projectRoot, boundSessionId);
    const boundOuter = boundMeta?.outerSessionId;
    // re-resolve. When `lastResolvedOuter` was already set to the
    // current outer AND the bound session's recorded outer equals
    // the same value, the rotation decision was already evaluated
    // in this process. Without this short-circuit, a long-running
    // presence-lease writer would rotate on every heartbeat within
    // the same process. Skipping only fires when `lastResolvedOuter`
    // is a defined string (undefined last-resolved values fall
    // through to the legacy comparison path so the first-ever
    // resolve still works).
    const lastResolved = getLastResolvedOuterValue();
    if (
      lastResolved !== undefined &&
      lastResolved === currentOuterSessionId &&
      lastResolved === boundOuter
    ) {
      const sessionId = await ensureSession(projectRoot);
      return {
        sessionId,
        previousSessionId: null,
        rotationReason: null
      };
    }
    if (
      typeof boundOuter === 'string' &&
      boundOuter.length > 0 &&
      boundOuter !== currentOuterSessionId &&
      !skipRotate
    ) {
      rotated = rotateSessionBinding(projectRoot);
      rotationReason = 'outer-session-mismatch';
    }
  }

  // After the rotation, `ensureSession` will either reuse the
  // canonical-fallback binding (when one still exists, e.g. a sibling
  // projectRoot form) or auto-generate a fresh id. We pass through.
  void rotated; // rotated is the *previous* session id; preserved for the caller via the return value
  const sessionId = await ensureSession(projectRoot);

  return {
    sessionId,
    previousSessionId: rotated,
    rotationReason
  };
}

export { _resetLastResolvedOuterForTest } from './session-outer-resolution.js';

export type { EnsureSessionOptions, EnsureSessionResult } from './session-ensure-support.js';
