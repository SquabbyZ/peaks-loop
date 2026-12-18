/**
 * Heartbeat refresh for the canonical presence lease.
 *
 * The 1h heartbeat window exists to let a lease left behind by a finished
 * session expire. A live skill, however, reads `peaks skill presence --json`
 * on every turn: that read is the liveness signal, so it refreshes the stored
 * `lastHeartbeat` of the lease it selected. A lease that already crossed the
 * stale window is NOT revived — the read answers inactive and the skill
 * re-anchors through `presence:set`.
 */
import type { SkillPresence } from './skill-presence-model.js';
import { resolvePresenceLease, resolveProjectRoot } from './presence-lease-resolver.js';
import { touchPresenceLeaseHeartbeat } from './presence-lease-service.js';
import { readSkillPresenceFromLease } from './skill-presence-read.js';

/**
 * Refresh the on-disk heartbeat of the lease currently driving peaks and
 * return its updated projection, or `null` when no eligible lease exists.
 */
export function refreshActivePresenceHeartbeat(projectRootOverride?: string): SkillPresence | null {
  const projectRoot = resolveProjectRoot(projectRootOverride);
  const selection = resolvePresenceLease(projectRoot);
  if (selection === null) return null;
  const touched = touchPresenceLeaseHeartbeat({
    projectRoot,
    sessionId: selection.sessionId,
    callerId: selection.lease.callerId,
    workflowId: selection.lease.workflowId,
    now: new Date().toISOString()
  });
  if (touched === null) return null;
  return readSkillPresenceFromLease(projectRoot);
}
