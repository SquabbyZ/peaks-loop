/**
 * Cross-session active-skill resolution for one caller.
 *
 * The canonical presence read looks across every session tree, so the hook and
 * gate resolvers ask the shared cross-session selector for the lease owned by
 * this caller. An unowned caller gets null; another window's lease is never
 * borrowed.
 */

import { findActivePresenceLeaseForCaller } from '../../skills/presence-lease-resolver.js';
import { normalizeSkillPresenceMode } from '../../skills/skill-presence-service.js';
import type { ActiveSkillResolution } from './active-skill-resolver.js';

export function resolveActiveSkillAcrossSessions(
  projectRoot: string,
  callerId: string
): ActiveSkillResolution | null {
  if (callerId.length === 0) return null;
  let selection: ReturnType<typeof findActivePresenceLeaseForCaller> = null;
  try {
    selection = findActivePresenceLeaseForCaller(projectRoot, callerId);
  } catch {
    selection = null;
  }
  if (selection === null) return null;
  const lease = selection.lease;
  if (typeof lease.skill !== 'string' || lease.skill.length === 0) return null;
  return {
    skill: lease.skill,
    callerId,
    sessionId: selection.sessionId,
    mode: normalizeSkillPresenceMode(typeof lease.mode === 'string' ? lease.mode : null) ?? null,
    source: 'canonical'
  };
}
