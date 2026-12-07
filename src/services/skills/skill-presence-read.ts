/**
 * Read the canonical sid-scoped lease projection into the legacy
 * `SkillPresence` shape the public consumers expect.
 *
 * The projection is lossy: the lease does not carry `outerSessionId`, `setAt`
 * maps to `startedAt`, and `lastHeartbeat` is reused as `lastHeartbeat`. The read
 * spans EVERY session tree of the project and selects the lease actually driving
 * peaks; terminalized and stale leases are ignored.
 */

import { normalizeSkillPresenceMode, type SkillPresence } from './skill-presence-model.js';
import { resolvePresenceLease, resolveProjectRoot } from './presence-lease-resolver.js';
import { readPresenceGate } from './presence-gate.js';
import { presenceRoleTier } from './presence-role.js';

export function readSkillPresenceFromLease(projectRootOverride?: string): SkillPresence | null {
  const selection = resolvePresenceLease(resolveProjectRoot(projectRootOverride));
  if (selection === null) return null;
  const lease = selection.lease;
  // The lease carries `callerId` (the adapter / harness session id), not the
  // legacy `outerSessionId` field. Project it for back-compat with the
  // outer-mismatch check. Normalize on read so a legacy `'swarm'` lease surfaces
  // as `'full-auto'`.
  const leaseMode = normalizeSkillPresenceMode(lease.mode);
  // The gate is the machine fact behind the status header's middle cell.
  const gate = readPresenceGate(lease.gate);
  return {
    skill: lease.skill,
    ...(leaseMode !== undefined ? { mode: leaseMode } : {}),
    ...(gate !== undefined ? { gate } : {}),
    role: presenceRoleTier(lease.skill),
    sessionId: selection.sessionId,
    outerSessionId: lease.callerId,
    setAt: lease.startedAt,
    lastHeartbeat: lease.lastHeartbeat
  };
}

/**
 * The outer session id recorded on the presence that is about to be
 * overwritten. It powers the informational `outerSessionMismatch` field: when
 * the recorded id differs from the one about to be stamped, the harness probably
 * opened a fresh session.
 */
export function getPreviousOuterSessionId(projectRootOverride?: string): string | undefined {
  const result = readSkillPresenceFromLease(projectRootOverride);
  if (result === null) return undefined;
  if (typeof result.outerSessionId === 'string' && result.outerSessionId.length > 0) {
    return result.outerSessionId;
  }
  return undefined;
}
