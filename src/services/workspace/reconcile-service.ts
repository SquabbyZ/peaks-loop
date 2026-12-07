/**
 * Reconcile service for `.peaks/2026-MM-DD-session-<6hex>/` directories.
 *
 * Reconcile scans the project root's `.peaks/` directory, identifies a
 * canonical session via a 4-tier heuristic, re-points
 * `.peaks/_runtime/session.json` (the canonical new home of the
 * binding; legacy `.peaks/.session.json` is read-only back-compat),
 * and (optionally, with apply === true) deletes empty / abandoned
 * session dirs older than olderThanMs.
 *
 * also runs `migrateOldRuntimeState` at the start so pre-migration
 * trees have their `.peaks/.session.json` / `.peaks/.active-skill.json`
 * / `.peaks/sop-state/` files moved into `.peaks/_runtime/`.
 *
 * The implementation is split by role beside this file: discovery +
 * canonical selection (`reconcile-discovery.ts`), binding and deletion
 * (`reconcile-lifecycle.ts`), the live marker (`reconcile-marker.ts`),
 * presence leases (`reconcile-presence.ts`), and the orchestrator
 * (`reconcile-orchestrator.ts`). Re-exports below keep every existing
 * import path working.
 */

export { discoverSessions, pickCanonicalSession } from './reconcile-discovery.js';
export {
  applyDeletions,
  findDeletionCandidates,
  repointSessionJson
} from './reconcile-lifecycle.js';
export { syncChangeMarker } from './reconcile-marker.js';
export { reconcileWorkspace } from './reconcile-orchestrator.js';
export { reconcilePresenceLeases } from './reconcile-presence.js';
