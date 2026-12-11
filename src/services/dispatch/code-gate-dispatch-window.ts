/**
 * The code-gate's dispatch window: is an implementer dispatch active for the
 * canonical session?
 *
 * The gate is a DISCIPLINE gate, not a security boundary. A dispatched sub-agent
 * inherits the orchestrator's caller id, so the tool-side gate cannot tell the
 * two apart; opening the hard-blocked families while an implementer dispatch is
 * live is the deliberate trade. It is also a deliberate weakening: during the
 * window the ORCHESTRATOR can edit those families too. The window is narrow
 * (three roles, three non-terminal statuses, one session) and closes when the
 * dispatch finishes.
 *
 * This module owns the only filesystem read for that decision. The pure
 * `decideGateAction` takes the resulting boolean and reads nothing itself.
 */

import { readActiveDispatchIndex, type ActiveDispatchEntry } from './active-dispatch-index.js';

/**
 * Roles whose dispatch may write source. A future role that must write source
 * needs an explicit addition here; the window is never "any dispatch".
 */
const IMPLEMENTER_ROLES: ReadonlySet<string> = new Set(['rd', 'qa', 'ui']);

/** The non-terminal statuses that mean the dispatch is still working. */
const OPEN_DISPATCH_STATUSES: ReadonlySet<ActiveDispatchEntry['status']> = new Set([
  'queued',
  'running',
  'finalizing'
]);

/**
 * `true` only while the canonical session's index holds at least one
 * implementer dispatch in `queued`, `running` or `finalizing`.
 *
 * A missing, corrupt or unreadable index — and a session that cannot be
 * resolved — is `false` (the window stays closed), never a throw.
 * `readActiveDispatchIndex` owns that contract: its reader collapses a missing
 * or corrupt file to the empty map, so an empty map is the closed window. A
 * terminal status and a non-implementer role are `false` as well.
 */
export function isDispatchWindowOpen(projectRoot: string, sessionId: string | null): boolean {
  if (sessionId === null || sessionId.length === 0) return false;
  const index = readActiveDispatchIndex(projectRoot, sessionId);
  return Object.values(index).some(
    (entry) => IMPLEMENTER_ROLES.has(entry.role) && OPEN_DISPATCH_STATUSES.has(entry.status)
  );
}
