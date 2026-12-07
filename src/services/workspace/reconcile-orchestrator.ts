/**
 * Top-level orchestrator for `peaks workspace reconcile`.
 *
 * Split out of `reconcile-service.ts`. Wires runtime migration, session
 * discovery, canonical binding, deletion, the live change marker, and the
 * per-session `system/` cleanup into one result.
 */
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { getSessionIdCanonical } from '../session/session-manager.js';
import {
  discoverSessions,
  pickCanonicalSession,
  type CanonicalPick
} from './reconcile-discovery.js';
import {
  applyDeletions,
  findDeletionCandidates,
  readActiveSkillSessionId,
  repointSessionJson
} from './reconcile-lifecycle.js';
import { syncChangeMarker } from './reconcile-marker.js';
import { migrateOldRuntimeState, migrateSubAgentState } from './reconcile-migrate.js';
import type { ReconcileOptions, ReconcileResult, SessionEntry } from './reconcile-types.js';

/**
 * Top-level orchestrator. Wires migration (added in slice
 * deletion-candidate selection, and deletion into a single result.
 */
export function reconcileWorkspace(options: ReconcileOptions): ReconcileResult {
  const projectRoot = resolve(options.projectRoot);
  const apply = options.apply === true;
  const ageThresholdMs = options.olderThanMs;

  const { migration, subAgentMigration, migrateErrors } = runRuntimeMigrations(projectRoot);
  const sessions = discoverSessions(projectRoot);
  const activeSkillSessionId = readActiveSkillSessionId(projectRoot);
  const canonical = pickCanonicalSession(sessions, activeSkillSessionId);
  const binding = repointCanonicalBinding(projectRoot, canonical);
  const deletionCandidates = findDeletionCandidates(sessions, ageThresholdMs);
  const deletionResult = applyDeletions(deletionCandidates, apply);
  const changeMarker = syncCanonicalChangeMarker(projectRoot, canonical);
  const systemCleaned = cleanSystemDirs(sessions);

  return {
    projectRoot,
    sessions,
    canonicalSessionId: canonical === null ? null : canonical.sessionId,
    canonicalSource: canonical === null ? null : canonical.source,
    repointedFrom: binding.repointedFrom,
    repointedTo: binding.repointedTo,
    deletionCandidates,
    deleted: deletionResult.deleted,
    wouldDelete: deletionResult.wouldDelete,
    ageThresholdMs,
    apply,
    repointed: binding.repointed,
    migratedFiles: migration.migratedFiles,
    subAgentStateMigrated: subAgentMigration.migratedFiles.length,
    errors: [...migrateErrors, ...deletionResult.errors],
    changeMarker,
    systemCleaned
  };
}

function runRuntimeMigrations(projectRoot: string): {
  migration: ReturnType<typeof migrateOldRuntimeState>;
  subAgentMigration: ReturnType<typeof migrateSubAgentState>;
  migrateErrors: Array<{ kind: 'migrate'; path: string; message: string }>;
} {
  // Migration runs FIRST. The canonical-session logic still consults
  // the session-manager helper which already reads the new path first
  // and falls back to the old path; moving the old file out of the way
  // before that read means the new path is the only path observed by
  // `getSessionIdCanonical` after this call returns.
  const migration = migrateOldRuntimeState(projectRoot);
  const subAgentMigration = migrateSubAgentState(projectRoot);
  const migrateErrors: Array<{ kind: 'migrate'; path: string; message: string }> = [
    ...migration.errors.map((e) => ({
      kind: 'migrate' as const,
      path: e.path,
      message: e.message
    })),
    ...subAgentMigration.errors.map((e) => ({
      kind: 'migrate' as const,
      path: e.path,
      message: e.message
    }))
  ];
  return { migration, subAgentMigration, migrateErrors };
}

function repointCanonicalBinding(
  projectRoot: string,
  canonical: CanonicalPick | null
): { repointedFrom: string | null; repointedTo: string | null; repointed: boolean } {
  const previousBinding = getSessionIdCanonical(projectRoot);
  let repointedFrom: string | null = previousBinding;
  let repointedTo: string | null = null;
  let repointed = false;

  if (canonical !== null) {
    if (previousBinding !== canonical.sessionId) {
      const repoint = repointSessionJson(projectRoot, canonical.sessionId, previousBinding);
      repointedFrom = repoint.repointedFrom;
      repointedTo = repoint.repointedTo;
      repointed = true;
    } else {
      // No-op: re-point the same binding so lastActivity is refreshed
      const repoint = repointSessionJson(projectRoot, canonical.sessionId, previousBinding);
      repointedFrom = repoint.repointedFrom;
      repointedTo = repoint.repointedTo;
    }
  }
  return { repointedFrom, repointedTo, repointed };
}

function syncCanonicalChangeMarker(
  projectRoot: string,
  canonical: CanonicalPick | null
): { removed: string[]; created: string | null; error: string | null } {
  // marker (replaces the F3 per-change-id symlink layer). The marker
  // is an empty dir; the function removes every other entry under
  // `.peaks/_runtime/change/`. Idempotent. This step is independent
  // of the apply flag — syncing the marker is a derived-state write,
  // not a destructive side effect.
  return canonical === null
    ? {
        removed: [] as string[],
        created: null as string | null,
        error: 'no canonical session'
      }
    : syncChangeMarker(projectRoot, canonical.sessionId);
}

function cleanSystemDirs(sessions: SessionEntry[]): string[] {
  // subdir under EVERY session dir (not just the canonical one). The
  // subdir was created eagerly by `initWorkspace` (F3) but was never
  // used. The cleanup is idempotent: re-running on a tree without the
  // subdir is a no-op. We walk every discovered session, not just the
  // canonical one, because the user has 6 F3 sessions with the cruft
  // and the spec says all of them must be removed. Logged in the
  // systemCleaned array.
  const systemCleaned: string[] = [];
  for (const session of sessions) {
    const systemDir = join(session.path, 'system');
    if (existsSync(systemDir)) {
      try {
        rmSync(systemDir, { recursive: true, force: true });
        systemCleaned.push(systemDir);
      } catch {
        // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
        // Best-effort: a locked subdir does not block the rest of reconcile.
      }
    }
  }
  return systemCleaned;
}
