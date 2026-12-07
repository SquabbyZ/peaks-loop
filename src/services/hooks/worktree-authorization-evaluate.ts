// src/services/hooks/worktree-authorization-evaluate.ts
//
// The gate's decision entry point. Reads the grant file, decides, consumes a
// single-use grant when a call is allowed, and falls back to the lease paths
// when no grant matches. Fail-closed: any internal error becomes a deny.

import {
  readDispatchProvenance,
  type DispatchProvenance
} from '../worktree/dispatch-provenance.js';
import { classifyToolCall } from './worktree-authorization-classify.js';
import {
  WorktreeAuthFileInvalidError,
  markConsumed,
  readAuthorization,
  syntheticAllow
} from './worktree-authorization-file.js';
import { decideFromContainerLease, decideFromLease } from './worktree-authorization-lease.js';
import {
  consumedGrantsDenial,
  expiredGrantsDenial,
  noAuthorizationDenial,
  noGrantForOperationDenial,
  requestMismatchDenial
} from './worktree-refusal-messages.js';
import type {
  AuthorizationFile,
  OperationType,
  WorktreeAuthCheckInput,
  WorktreeAuthDecision
} from './worktree-authorization-types.js';

/** True when a lease id was supplied and is non-empty. */
function hasId(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && value.length > 0;
}

/**
 * Core gate decision. Pure: takes a `WorktreeAuthCheckInput` + the parsed
 * `AuthorizationFile`, returns `WorktreeAuthDecision`. Side effects (consume /
 * file rewrite) are NOT performed here — see `evaluateWorktreeAuth` for the
 * write-then-evaluate pattern that `peaks gate enforce` uses.
 */
export function decideFromAuthorization(
  input: WorktreeAuthCheckInput,
  operation: OperationType,
  file: AuthorizationFile | null
): WorktreeAuthDecision {
  if (file === null) {
    return noAuthorizationDenial(operation, input.sessionId);
  }
  const now = Date.now();
  // First try to find a requestId-matched, non-consumed, unexpired grant. If
  // none is found, drop the requestId filter and look again — that gives a
  // clean two-tier distinction between "this rid is scoped to a different rid"
  // and "all grants are stale/expired".
  const requestMatched = file.grants
    .filter((g) => g.operation === operation)
    .filter((g) => !g.consumed)
    .filter((g) => Date.parse(g.expiresAt) > now)
    .find((g) => g.requestId === null || g.requestId === input.requestId);
  if (requestMatched !== undefined) {
    return {
      allow: true,
      authorization: requestMatched,
      remaining: file.grants.length,
      viaLease: null
    };
  }
  // No live grant matched the current rid (or the caller's rid is null). Diagnose why.
  const sameOpAnyState = file.grants.filter((g) => g.operation === operation);
  if (sameOpAnyState.length === 0) {
    return noGrantForOperationDenial(operation);
  }
  const ridScoped = sameOpAnyState.find((g) => g.requestId !== null);
  const ridMatchesScope =
    ridScoped !== undefined &&
    (input.requestId === null || ridScoped.requestId === input.requestId);
  if (ridScoped !== undefined && !ridMatchesScope) {
    return requestMismatchDenial(operation, ridScoped.requestId, input.requestId);
  }
  // Otherwise: every grant for the operation is either consumed or expired.
  const hasUnexpired = sameOpAnyState.some((g) => Date.parse(g.expiresAt) > now);
  if (!hasUnexpired) {
    return expiredGrantsDenial(operation);
  }
  // Grants exist and at least one is unexpired, but every non-expired one is consumed.
  return consumedGrantsDenial(operation);
}

/** The provenance record for this call, or `null` when no token was supplied. */
function readProvenance(input: WorktreeAuthCheckInput): DispatchProvenance | null {
  const token = input.dispatchProvenanceToken ?? '';
  return token.length > 0
    ? readDispatchProvenance({
        projectRoot: input.projectRoot,
        sessionId: input.sessionId,
        token
      })
    : null;
}

/**
 * The host Agent/Task path is allowed only when a Peaks provenance record
 * matches the canonical lease and the current rid.
 */
function provenanceMatches(
  input: WorktreeAuthCheckInput,
  provenance: DispatchProvenance | null
): provenance is DispatchProvenance {
  return (
    provenance !== null &&
    input.leaseId !== null &&
    provenance.leaseId === input.leaseId &&
    (input.requestId === null || provenance.requestId === input.requestId)
  );
}

function hostAgentIsolationDenial(): WorktreeAuthDecision {
  return {
    allow: false,
    code: 'HOST_AGENT_ISOLATION_UNMANAGED',
    reason:
      'Host Agent/Task worktree isolation lacks a matching Peaks dispatch provenance record and canonical lease.',
    remediation:
      'Route the work through Peaks sub-agent dispatch with worktree isolation. Existing leaked host worktrees must be reconciled or adopted before cleanup.'
  };
}

function evaluateAgentIsolation(input: WorktreeAuthCheckInput): WorktreeAuthDecision {
  const provenance = readProvenance(input);
  if (!provenanceMatches(input, provenance)) return hostAgentIsolationDenial();
  return decideFromLease({ ...input, requestId: provenance.requestId });
}

function authorizationReadDenial(error: unknown, operation: OperationType): WorktreeAuthDecision {
  if (error instanceof WorktreeAuthFileInvalidError) {
    return {
      allow: false,
      code: 'WORKTREE_USER_AUTH_FILE_INVALID',
      reason: `worktree-auth.json present but invalid: ${error.message}`,
      remediation:
        `Delete the malformed file (\`rm ${error.path}\`) and re-run \`peaks worktree auth grant --operation ${operation} --reason "<why>"\`. ` +
        `For security, the gate never fails open on a malformed grant file.`
    };
  }
  return {
    allow: false,
    code: 'WORKTREE_USER_AUTH_FILE_INVALID',
    reason: `worktree-auth.json IO error: ${(error as Error).message}`,
    remediation: `Re-run \`peaks worktree auth grant --operation ${operation} --reason "<why>"\` and retry.`
  };
}

type AuthorizationRead =
  { readonly file: AuthorizationFile | null } | { readonly denial: WorktreeAuthDecision };

function readAuthorizationOutcome(
  input: WorktreeAuthCheckInput,
  operation: OperationType
): AuthorizationRead {
  try {
    return { file: readAuthorization(input.projectRoot, input.sessionId) };
  } catch (error) {
    return { denial: authorizationReadDenial(error, operation) };
  }
}

function consumeIfSingleUse(
  input: WorktreeAuthCheckInput,
  decision: WorktreeAuthDecision
): WorktreeAuthDecision {
  if (!decision.allow) return decision;
  if (decision.authorization === null || !decision.authorization.consume) return decision;
  try {
    markConsumed(input.projectRoot, input.sessionId, decision.authorization);
    return decision;
  } catch {
    // Best-effort: the gate already issued an allow. We do NOT revoke; the
    // next call sees the un-consumed grant and tries again. That is preferable
    // to denying a legitimate operation because of a write failure.
    return {
      allow: true,
      authorization: decision.authorization,
      remaining: 0,
      viaLease: null
    };
  }
}

/**
 * Auth denied — try the lease fallback. The lease is a SECOND authorization
 * path that sub-agents using the spawn/release CLI take; sub-agents relying on
 * `peaks worktree auth grant` are unaffected because their grants allowed
 * above.
 */
function leaseFallback(
  input: WorktreeAuthCheckInput,
  denial: WorktreeAuthDecision
): WorktreeAuthDecision {
  const hasContainer = hasId(input.containerLeaseId);
  if (!hasId(input.leaseId)) {
    return hasContainer ? decideFromContainerLease(input) : denial;
  }
  const leaseResult = decideFromLease(input);
  if (leaseResult.allow) return leaseResult;
  return hasContainer ? decideFromContainerLease(input) : leaseResult;
}

function evaluateAuthorizedOperation(
  input: WorktreeAuthCheckInput,
  operation: OperationType
): WorktreeAuthDecision {
  const read = readAuthorizationOutcome(input, operation);
  if ('denial' in read) return read.denial;
  const decision = decideFromAuthorization(input, operation, read.file);
  if (!decision.allow) return leaseFallback(input, decision);
  return consumeIfSingleUse(input, decision);
}

/**
 * Public entry point used by `peaks gate enforce`. Reads the auth file,
 * decides, and (when consume=true and the call is allowed) atomically rewrites
 * the file with `consumed: true` on the matching grant.
 *
 * Returns `deny` on any internal error: malformed file, IO failure, missing
 * session binding, etc. The gate is fail-closed — never allow on error.
 */
export function evaluateWorktreeAuth(input: WorktreeAuthCheckInput): WorktreeAuthDecision {
  const operation = classifyToolCall(input);
  if (operation === 'agent-isolation-worktree') {
    return evaluateAgentIsolation(input);
  }
  if (operation === null) {
    // Pass-through (Read, Glob, etc., and any Bash that isn't worktree-mutating).
    return {
      allow: true,
      authorization: syntheticAllow(),
      remaining: 0,
      viaLease: null
    };
  }
  return evaluateAuthorizedOperation(input, operation);
}
