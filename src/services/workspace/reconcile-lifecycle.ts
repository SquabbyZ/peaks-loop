/**
 * Session binding, active-skill lookup, and deletion for
 * `peaks workspace reconcile`.
 *
 * Split out of `reconcile-service.ts`. The binding write and the deletion
 * pass are independent of discovery and of the presence-lease migration.
 */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { setCurrentSessionBinding } from '../session/session-manager.js';
import type { SessionEntry } from './reconcile-types.js';

/**
 * Write `.peaks/.session.json` to bind the project to `canonicalSessionId`.
 * Preserves the projectRoot. The previous binding is returned so the CLI
 * can surface the re-point delta.
 */
export function repointSessionJson(
  projectRoot: string,
  canonicalSessionId: string,
  repointedFrom: string | null
): { repointedFrom: string | null; repointedTo: string } {
  setCurrentSessionBinding(projectRoot, canonicalSessionId);
  return { repointedFrom, repointedTo: canonicalSessionId };
}

/**
 * Identify deletion candidates. A session is a candidate when:
 *   - the resolved `lastActivity` is older than `ageThresholdMs`, AND
 *   - the dir is "empty or auto-only" (artifactCount === 0, OR the
 *     only file is `session.json` which is auto-generated).
 *
 * If `lastActivity` is null (no `session.json` inside), the session's
 * own dir mtime is used as a fallback so empty dirs without inner
 * metadata are still fair-game.
 */
export function findDeletionCandidates(
  entries: SessionEntry[],
  ageThresholdMs: number
): SessionEntry[] {
  const now = Date.now();
  const candidates: SessionEntry[] = [];
  for (const e of entries) {
    const isEmptyOrAutoOnly = e.artifactCount === 0;
    if (!isEmptyOrAutoOnly) continue;
    const mtime = e.lastActivity !== null ? e.lastActivity : readDirMtime(e.path);
    if (mtime === null) continue;
    if (now - mtime < ageThresholdMs) continue;
    candidates.push(e);
  }
  return candidates;
}

function readDirMtime(dirPath: string): number | null {
  let mtime: number | null = null;
  try {
    mtime = statSync(dirPath).mtimeMs;
  } catch (error: unknown) {
    // Missing or unreadable directory: report no mtime.
    void error;
    mtime = null;
  }
  return mtime;
}

/**
 * Apply or report deletion of the given candidates. When `apply` is
 * false, just return `wouldDelete` and do not touch disk. When `apply`
 * is true, actually `rm -rf` each dir and accumulate any per-dir
 * errors in the result.
 */
export function applyDeletions(
  candidates: SessionEntry[],
  apply: boolean
): {
  deleted: string[];
  wouldDelete: string[];
  errors: Array<{ sessionId: string; message: string }>;
} {
  if (!apply) {
    return {
      deleted: [],
      wouldDelete: candidates.map((c) => c.sessionId),
      errors: []
    };
  }

  const deleted: string[] = [];
  const errors: Array<{ sessionId: string; message: string }> = [];
  for (const c of candidates) {
    try {
      rmSync(c.path, { recursive: true, force: true });
      deleted.push(c.sessionId);
    } catch (error) {
      errors.push({
        sessionId: c.sessionId,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return { deleted, wouldDelete: [], errors };
}

/**
 * Read the orchestrator's active-skill marker and extract the
 * canonical home is `.peaks/_runtime/active-skill.json`; the legacy
 * `.peaks/.active-skill.json` is consulted as a one-minor-release
 * back-compat fallback (the new path wins when both exist).
 *
 * Returns null when the file is missing or malformed.
 */
export function readActiveSkillSessionId(projectRoot: string): string | null {
  const newPath = join(defaultStateRoot(projectRoot), 'active-skill.json');
  const legacyPath = join(projectRoot, '.peaks', '.active-skill.json');
  const pathToRead = existsSync(newPath) ? newPath : legacyPath;
  if (!existsSync(pathToRead)) return null;
  let raw: string | null = null;
  try {
    // Sync read: tiny file, no I/O benefit from async
    raw = readFileSync(pathToRead, 'utf8');
  } catch (error: unknown) {
    // Missing or unreadable session file: treat as absent.
    void error;
    raw = null;
  }
  return raw === null ? null : parseActiveSkillSessionId(raw);
}

function parseActiveSkillSessionId(raw: string): string | null {
  let sessionId: string | null = null;
  try {
    const parsed = JSON.parse(raw) as { sessionId?: unknown };
    if (typeof parsed?.sessionId === 'string' && parsed.sessionId.length > 0) {
      sessionId = parsed.sessionId;
    }
  } catch (error: unknown) {
    // Missing or malformed session file: report no session id.
    void error;
    sessionId = null;
  }
  return sessionId;
}
