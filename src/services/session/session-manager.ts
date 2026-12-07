/**
 * Session management service for Peaks artifact storage.
 *
 * Manages session lifecycle: creation, retrieval, and directory
 * initialization. Sessions are automatically created when any skill is
 * invoked; each session gets a unique directory under `.peaks/_runtime/`.
 *
 * The implementation is split into siblings: the shapes, the project-level
 * binding file, the per-session metadata store, directory listing, session
 * resolution, rotation, and the path helpers. This entry point re-exports the
 * complete public surface, so every existing importer keeps its path.
 */

export type { SessionInfo, SessionMeta } from './session-manager-types.js';

export { setCurrentSessionBinding } from './session-binding-file.js';

export { getSessionMeta, setSessionMeta, setSessionTitle } from './session-meta-store.js';

export { listSessionMetas, listSessions } from './session-listing.js';

export {
  getSessionId,
  getSessionIdCanonical,
  resolveCallerBoundSession,
  type CallerBoundSession
} from './session-resolution.js';

export { rotateSessionBinding } from './session-rotation.js';

export {
  getCurrentSessionDir,
  getProjectScanPath,
  hasProjectScan
} from './session-path-service.js';

// `ensureSession` and `ensureSessionWithRotation` (plus the
// `EnsureSessionOptions` / `EnsureSessionResult` types) live in the binding
// bridge. The re-export preserves the public import path for its external
// callers. Do NOT add new logic here.
export {
  ensureSession,
  ensureSessionWithRotation,
  type EnsureSessionOptions,
  type EnsureSessionResult
} from './session-binding-bridge.js';
