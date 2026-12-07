/**
 * Project-level red line: no autonomous LLM path is allowed to create a Git
 * worktree, switch Claude Code's Agent isolation to "worktree", or fabricate a
 * clean-tree baseline via `git stash` — unless the user has, in the current
 * task / current session, explicitly authorized that exact operation.
 *
 * Authorization is recorded by `peaks worktree auth grant` and is scoped to:
 *
 *   - sessionId: the active peaks session at grant time
 *   - requestId: the active peaks request at grant time (if any)
 *   - operation: one of the OperationType values
 *   - expiresAt: hard deadline (default +5 min from grant)
 *   - consumed: single-use vs multi-use (gate calls the consume path on use)
 *
 * The gate is invoked from `peaks gate enforce` (the PreToolUse hook command)
 * for every Bash / Agent / EnterWorktree tool call. It is fail-closed: a
 * malformed grant file, a missing scope, an expired token, or any other
 * evaluation error denies with a structured `WORKTREE_USER_AUTH_REQUIRED`
 * reason.
 *
 * Why this is a service, not just a regex: a regex can match the command but
 * cannot check "did the current user just say so". The user-originated
 * authorization is a current-task file artifact; the gate is its consumer.
 *
 * Why single-use by default: an LLM can pass the gate once per authorized
 * intent. If the same LLM needs to run a second `git worktree add` later, it
 * must grant again — which is exactly the moment the user can say no. Multi-use
 * is a deliberate opt-in.
 *
 * The implementation is split into siblings: the shapes, the file record, the
 * tool-call classifier, the lease fallbacks and the decision entry point. This
 * entry point re-exports the complete public surface.
 */

export {
  WORKTREE_AUTH_FILE,
  type OperationType,
  type AuthorizationFile,
  type WorktreeAuthorization,
  type WorktreeAuthDecision,
  type WorktreeAuthDenyCode,
  type ToolCallKind,
  type WorktreeAuthCheckInput
} from './worktree-authorization-types.js';

export {
  currentAuthFingerprint,
  worktreeAuthFilePath,
  readAuthorization,
  WorktreeAuthFileInvalidError,
  writeAuthorization,
  clearAllGrants
} from './worktree-authorization-file.js';

export { classifyToolCall } from './worktree-authorization-classify.js';

export { decideFromLease, decideFromContainerLease } from './worktree-authorization-lease.js';

export {
  decideFromAuthorization,
  evaluateWorktreeAuth
} from './worktree-authorization-evaluate.js';
