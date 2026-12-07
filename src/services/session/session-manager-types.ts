// src/services/session/session-manager-types.ts
//
// The two shapes the session manager reads and writes. Kept in their own
// module so every sibling can name them without importing the service entry.

export type SessionInfo = {
  sessionId: string;
  createdAt: string;
  projectRoot: string;
};

// The optional members carry an explicit `| undefined`.
// `SessionFileSchema` is what produces this shape now, and a zod `.optional()`
// field infers as `T | undefined`; under `exactOptionalPropertyTypes` that is
// not assignable to `title?: string`. The widening is type-only and strictly
// more permissive — no caller changes behaviour — and it is what lets the
// readers return the validated value instead of asserting it with `as`.
export type SessionMeta = {
  sessionId: string;
  title?: string | undefined;
  skill?: string | undefined;
  mode?: string | undefined;
  gate?: string | undefined;
  createdAt: string;
  lastActivity?: string | undefined;
  projectRoot: string;
  /**
   * The outer (harness / IDE / plugin) session id that `ensureSession` was
   * called from. Sourced from `PEAKS_OUTER_SESSION_ID` env var, with
   * `CLAUDE_CODE_SESSION_ID` as a Claude-Code fallback. Stamped once at
   * session creation; later presence writes can compare against this to detect
   * an outer-session swap. Sessions predating the field simply have it
   * undefined; presence-mismatch detection skips those (no false positives on
   * legacy data).
   */
  outerSessionId?: string | undefined;
};
