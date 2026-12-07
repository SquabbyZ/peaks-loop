/**
 * Terminal transitions for a presence lease: mark lost / terminalized, and the
 * fail-soft caller-index tombstone that follows a terminal lease.
 */
import { existsSync } from 'node:fs';
import { type PresenceIndex, type SkillPresenceLease } from './presence-lease-types.js';
import {
  callerIndexPath,
  leaseFilePath,
  presenceError,
  readJsonStrict,
  writeAtomic
} from './presence-lease-store.js';
import {
  PEAKS_CALLER_NOT_RESOLVED,
  PEAKS_GRAPH_REF_BROKEN
} from '../workflow/workflow-graph-store.js';
import type { TerminalReason } from '../workflow/workflow-graph-types.js';
import {
  validateCallerId,
  validateSessionId,
  validateWorkflowId
} from './presence-lease-validate.js';
import type { MarkPresenceLostInput } from './presence-lease-inputs.js';

/**
 * Clear the caller index on a terminal lease by writing an empty-leaseRef
 * tombstone, but only when it still points at this workflow/caller. Fail-soft:
 * a best-effort tombstone must never fail the mark-lost call.
 */
function clearCallerIndexForTerminal(args: {
  projectRoot: string;
  sessionId: string;
  callerId: string;
  workflowId: string;
  now: string;
}): void {
  const indexPath = callerIndexPath(args.projectRoot, args.sessionId, args.callerId);
  try {
    if (existsSync(indexPath)) {
      const idx = readJsonStrict<PresenceIndex>(indexPath, PEAKS_GRAPH_REF_BROKEN);
      if (idx.workflowId === args.workflowId && idx.callerId === args.callerId) {
        // Clear by writing a tombstone with an empty leaseRef.
        writeAtomic(
          indexPath,
          JSON.stringify(
            {
              ...idx,
              leaseRef: '',
              workflowId: '',
              graphRef: '',
              updatedAt: args.now
            } satisfies PresenceIndex,
            null,
            2
          )
        );
      }
    }
  } catch (err) {
    // A best-effort tombstone must never fail the mark-lost call.
    void err;
  }
}

function assertExpectedCaller(expectedCallerId: string | undefined, callerId: string): void {
  if (expectedCallerId !== undefined && expectedCallerId !== callerId) {
    throw presenceError(
      PEAKS_CALLER_NOT_RESOLVED,
      `callerId ${callerId} != expected ${expectedCallerId}`
    );
  }
}

/**
 * Derive the terminal target status purely from `reason`: 'success' |
 * 'aborted' => terminalized; anything else => lost. `input.status` on the
 * mark-lost call describes the CURRENT lease status, not the target.
 */
function resolveLeaseTargetStatus(reason: TerminalReason): 'terminalized' | 'lost' {
  const targetStatus: 'terminalized' | 'lost' =
    reason === 'success' || reason === 'aborted' ? 'terminalized' : 'lost';
  if (targetStatus === 'terminalized' && reason !== 'success') {
    throw presenceError(
      'PEAKS_TERMINAL_REASON_INVALID',
      `terminalized requires success; got ${reason}`
    );
  }
  return targetStatus;
}

export function markPresenceLost(input: MarkPresenceLostInput): SkillPresenceLease {
  const sessionId = validateSessionId(input.sessionId ?? null);
  const callerId = validateCallerId(input.callerId);
  const workflowId = validateWorkflowId(input.workflowId);
  if (input.graphRef !== `graphs/${workflowId}.json`) {
    throw presenceError(PEAKS_GRAPH_REF_BROKEN, `graphRef mismatch in markPresenceLost`);
  }
  assertExpectedCaller(input.expectedCallerId, callerId);
  const leasePath = leaseFilePath(input.projectRoot, sessionId, callerId, workflowId);
  if (!existsSync(leasePath)) {
    throw presenceError('PEAKS_LEASE_NOT_FOUND', `lease not found: ${leasePath}`);
  }
  const existing = readJsonStrict<SkillPresenceLease>(leasePath, PEAKS_GRAPH_REF_BROKEN);
  const now = input.now ?? new Date().toISOString();
  // input.status here represents the CURRENT lease status (test seam: the
  // test passes `{ status: 'running', reason: 'sub-agent-crashed' }` to
  // mark a running lease lost). We ignore it for the target status.
  const targetStatus = resolveLeaseTargetStatus(input.reason);
  const next: SkillPresenceLease = {
    ...existing,
    status: targetStatus,
    terminalAt: now,
    terminalReason: input.reason,
    lastHeartbeat: now
  };
  writeAtomic(leasePath, JSON.stringify(next, null, 2));
  // Caller index only cleared when terminal reason is success or aborted
  // (D3 + DR). For `lost`, we keep the index so doctor / hooks can
  // still find the diagnostic surface.
  if (targetStatus === 'terminalized') {
    clearCallerIndexForTerminal({
      projectRoot: input.projectRoot,
      sessionId,
      callerId,
      workflowId,
      now
    });
  }
  return next;
}
