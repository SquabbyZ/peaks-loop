// src/services/hooks/worktree-authorization-types.ts
//
// The shapes the worktree authorization gate reads and returns. The file IO,
// the tool-call classifier, the lease paths and the decision entry point are
// siblings.

import type { WorktreeLease } from 'peaks-loop-workspace-runtime';
import type { ContainerLease } from '../container/container-lease.js';

export const WORKTREE_AUTH_FILE = 'worktree-auth.json';

/** The narrow surface the gate actually inspects. Keep this list in lock-step with the regex matchers. */
export type OperationType =
  /** `git worktree add` / `git worktree remove` / `git worktree prune` — any Bash command matching the gate's allow-list. */
  | 'git-worktree'
  /** Claude Code `Agent` sub-agent dispatched with `isolation: "worktree"`. */
  | 'agent-isolation-worktree'
  /** Bash command starting with `git stash` (push / pop / create / drop / store). Excludes `git stash list` / `git stash show`. */
  | 'git-stash-mutating'
  /** Bash command that calls the `git` CLI in any other worktree-mutating form (rare; explicit escape hatch). */
  | 'git-worktree-other';

/** Structured shape of the on-disk authorization record. Always has a `grants` array; older shapes were single-grant. */
export type AuthorizationFile = {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly createdAt: string;
  readonly grants: ReadonlyArray<WorktreeAuthorization>;
};

export type WorktreeAuthorization = {
  readonly operation: OperationType;
  readonly reason: string;
  /** 16-hex SHA-1 prefix of the prompt at grant time. Optional; the gate may match by operation only. */
  readonly promptHash: string | null;
  /** Optional rid scope — when set, the gate will only honor the grant for tool calls whose transcript carries this rid. */
  readonly requestId: string | null;
  readonly issuedAt: string;
  readonly expiresAt: string;
  /** `true` = single-use (consumed on first match), `false` = multi-use (only bounded by `expiresAt`). */
  readonly consume: boolean;
  /** `true` after the gate's `consume()` call. Exposed for status; gate sets it. */
  readonly consumed: boolean;
};

/** Result of a gate check. `allow` permits the tool call; `deny` blocks it. */
export type WorktreeAuthDecision =
  | {
      readonly allow: true;
      readonly authorization: WorktreeAuthorization;
      readonly remaining: number;
      readonly viaLease: null;
    }
  | {
      readonly allow: true;
      readonly authorization: null;
      readonly remaining: 0;
      readonly viaLease: WorktreeLease | ContainerLease;
    }
  | {
      readonly allow: false;
      readonly reason: string;
      readonly code: WorktreeAuthDenyCode;
      readonly remediation: string;
    };

export type WorktreeAuthDenyCode =
  /** No current-task grant for the operation. */
  | 'WORKTREE_USER_AUTH_REQUIRED'
  /** Grant exists but `expiresAt` has passed. */
  | 'WORKTREE_USER_AUTH_EXPIRED'
  /** Grant exists but is for a different requestId (current tool call's rid does not match). */
  | 'WORKTREE_USER_AUTH_REQUEST_MISMATCH'
  /** Grant exists but was already consumed and the operation is single-use. */
  | 'WORKTREE_USER_AUTH_CONSUMED'
  /** The grant file is unreadable / malformed — fail-closed, never fail-open. */
  | 'WORKTREE_USER_AUTH_FILE_INVALID'
  /** Lease file referenced by the tool call is unreadable / malformed. */
  | 'WORKTREE_LEASE_FILE_INVALID'
  /** Lease exists but is not active (status != 'active' OR past expiresAt). */
  | 'WORKTREE_LEASE_NOT_ACTIVE'
  /** Lease exists but its rid does not match the current peaks request. */
  | 'WORKTREE_LEASE_REQUEST_MISMATCH'
  /** Container lease id is set but the lease file is unreadable / malformed. */
  | 'CONTAINER_LEASE_FILE_INVALID'
  /** Host Agent/Task worktree isolation was not issued by Peaks dispatch. */
  | 'HOST_AGENT_ISOLATION_UNMANAGED'
  /** Container lease exists but is not active (status != 'active' OR past expiresAt). */
  | 'CONTAINER_LEASE_NOT_ACTIVE'
  /** Container lease exists but its rid does not match the current peaks request. */
  | 'CONTAINER_LEASE_REQUEST_MISMATCH';

export type ToolCallKind = 'Bash' | 'Agent' | 'EnterWorktree' | 'Workflow' | 'Other';

/** What the gate receives from the hook payload. Only fields it inspects. */
export type WorktreeAuthCheckInput = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly toolName: ToolCallKind;
  /** `Bash` → `command`; `Agent` → `prompt` (irrelevant for gate; pass through) and `isolation`. */
  readonly command: string | null;
  /** `Agent` tool calls. The gate only blocks when this is `'worktree'`. */
  readonly isolation: string | null;
  /** Optional rid scope from the calling peaks request artifact. */
  readonly requestId: string | null;
  /**
   * Optional lease id consulted as a SECOND authorization path when no
   * `peaks worktree auth grant` token is on file. When set, the gate reads
   * `.peaks/_runtime/<sid>/worktree-leases/<leaseId>.json` and permits the
   * operation iff the lease is `isLeaseActive` and its `rid` matches the
   * current peaks request. `PEAKS_WORKTREE_LEASE_ID` env is the canonical
   * source (dispatch injects it; the hook reads it). When null, the lease
   * fallback is skipped.
   */
  readonly leaseId: string | null;
  /**
   * Container lease id (parallel to `leaseId` for container isolation).
   * `PEAKS_CONTAINER_LEASE_ID` env is the canonical source. Permits
   * docker / podman tool calls when the container lease is active and its rid
   * matches.
   */
  readonly containerLeaseId: string | null;
  /** Peaks-issued provenance token required for host Agent/Task worktree isolation. */
  readonly dispatchProvenanceToken?: string | null;
};
