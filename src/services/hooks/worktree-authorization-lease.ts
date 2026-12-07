// src/services/hooks/worktree-authorization-lease.ts
//
// The two lease fallbacks consulted when no grant matches: the L2 worktree
// lease and the L4 container lease. Both fail closed on a malformed file, a
// rid mismatch, or a non-active lease.

import { existsSync, readFileSync } from 'node:fs';
import {
  deserializeLease,
  isLeaseActive,
  leaseFilePath,
  type WorktreeLease
} from 'peaks-loop-workspace-runtime';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import {
  containerLeaseFilePath,
  deserializeContainerLease,
  isContainerLeaseActive,
  type ContainerLease
} from '../container/container-lease.js';
import type {
  WorktreeAuthCheckInput,
  WorktreeAuthDecision
} from './worktree-authorization-types.js';

/**
 * L4 container lease fallback. Reads the container lease file at
 * `.peaks/_runtime/<sid>/container-leases/<id>.json` and permits the operation
 * iff the lease is `isContainerLeaseActive` and its `rid` matches the current
 * peaks request. Mirrors `decideFromLease` for the L4 container surface.
 *
 * On malformed file / non-active / rid mismatch the function fails closed.
 */
export function decideFromContainerLease(input: WorktreeAuthCheckInput): WorktreeAuthDecision {
  const containerLeaseId = input.containerLeaseId ?? '';
  // Total: a bad id is "no lease" — this function's existing fail-closed branch.
  const sessionDir = tryGetSessionDir(input.projectRoot, input.sessionId);
  const file = sessionDir.ok ? containerLeaseFilePath(sessionDir.dir, containerLeaseId) : null;
  if (file === null || !existsSync(file)) {
    return {
      allow: false,
      code: 'CONTAINER_LEASE_FILE_INVALID',
      reason: `No container lease at ${file ?? 'an unresolved session directory'} (leaseId=${containerLeaseId}).`,
      remediation: `Run \`peaks container spawn --rid <rid> --role <role> --purpose "<why>"\` to create the lease, then re-run. The PEAKS_CONTAINER_LEASE_ID env is the source of truth (dispatch injects it).`
    };
  }
  let lease: ContainerLease;
  try {
    lease = deserializeContainerLease(readFileSync(file, 'utf8'));
  } catch (err) {
    return {
      allow: false,
      code: 'CONTAINER_LEASE_FILE_INVALID',
      reason: `Container lease at ${file} is unreadable / malformed: ${(err as Error).message}`,
      remediation: `Delete the malformed lease file (\`rm ${file}\`) and re-spawn. The gate never fails open on a malformed lease.`
    };
  }
  if (input.requestId !== null && lease.rid !== input.requestId) {
    return {
      allow: false,
      code: 'CONTAINER_LEASE_REQUEST_MISMATCH',
      reason: `Container lease rid=${lease.rid} does not match current requestId=${input.requestId}.`,
      remediation: `Either re-spawn a container lease for the current rid, or operate under the lease's own rid.`
    };
  }
  if (!isContainerLeaseActive(lease)) {
    return {
      allow: false,
      code: 'CONTAINER_LEASE_NOT_ACTIVE',
      reason: `Container lease ${lease.leaseId} is not active (status=${lease.status}, remainingMs=${lease.expiresAt - Date.now()}).`,
      remediation: `Run \`peaks container release --lease-id ${lease.leaseId}\` to clean up, then \`peaks container spawn ...\` to create a new lease.`
    };
  }
  return { allow: true, authorization: null, remaining: 0, viaLease: lease };
}

/**
 * Pure: consult the lease file referenced by `input.leaseId` and decide
 * whether the operation may proceed under the lease. Malformed lease →
 * fail-closed; rid mismatch → deny; non-active lease → deny.
 */
export function decideFromLease(input: WorktreeAuthCheckInput): WorktreeAuthDecision {
  const leaseId = input.leaseId ?? '';
  // `leaseFilePath` expects the per-session runtime dir as its first argument,
  // NOT the project root. Total: a bad id resolves to "no lease", the same
  // fail-closed branch as a missing file.
  const sessionDir = tryGetSessionDir(input.projectRoot, input.sessionId);
  const file = sessionDir.ok ? leaseFilePath(sessionDir.dir, leaseId) : null;
  if (file === null || !existsSync(file)) {
    return {
      allow: false,
      code: 'WORKTREE_USER_AUTH_REQUIRED',
      reason: `No worktree auth grant AND no lease at ${file ?? 'an unresolved session directory'} (leaseId=${leaseId}).`,
      remediation:
        `Either run \`peaks worktree auth grant --operation <op> --reason "<why>"\` or ` +
        `run \`peaks worktree spawn --rid <rid> --role <role> --purpose "<why>"\` to create the lease.`
    };
  }
  let lease: WorktreeLease;
  try {
    lease = deserializeLease(readFileSync(file, 'utf8'));
  } catch (error) {
    return {
      allow: false,
      code: 'WORKTREE_LEASE_FILE_INVALID',
      reason: `Lease file at ${file} is unreadable/malformed: ${(error as Error).message}`,
      remediation: `Delete the malformed lease (\`rm ${file}\`) and re-spawn. The gate never fails open on a malformed lease.`
    };
  }
  if (input.requestId !== null && lease.rid !== input.requestId) {
    return {
      allow: false,
      code: 'WORKTREE_LEASE_REQUEST_MISMATCH',
      reason: `Lease rid=${lease.rid} does not match current requestId=${input.requestId}.`,
      remediation: `Either re-spawn a lease for the current rid, or operate under the lease's own rid.`
    };
  }
  if (!isLeaseActive(lease)) {
    return {
      allow: false,
      code: 'WORKTREE_LEASE_NOT_ACTIVE',
      reason: `Lease ${lease.leaseId} is not active (status=${lease.status}, remainingMs=${lease.expiresAt - Date.now()}).`,
      remediation: `Run \`peaks worktree renew --lease-id ${lease.leaseId}\` to extend, or \`peaks worktree spawn ...\` to create a new lease.`
    };
  }
  return { allow: true, authorization: null, remaining: 0, viaLease: lease };
}
