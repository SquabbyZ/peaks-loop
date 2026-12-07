import { mkdir } from 'node:fs/promises';
import { lstatSync, readdirSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import {
  getSessionIdCanonical,
  setCurrentSessionBinding,
  setSessionMeta
} from '../session/session-manager.js';
import { updateCallerBindingSessionId } from '../session/caller-binding-service.js';
import { getSessionDir, tryGetSessionDir } from '../session/getSessionDir.js';
import { resolveCallerProjection } from '../session/resolve-caller-id.js';
import { normalizePath } from '../../shared/path-utils.js';
import { assertWritableProjectRoot } from '../config/config-safety.js';
import { seedBackCompatAcceptance } from '../artifacts/backcompat-acceptance.js';
import { detectMissingProjectStandards } from '../standards/missing-standards-detector.js';
import {
  detectLanguage,
  executeProjectStandardsInit,
  type StandardsLanguage
} from '../standards/project-standards-service.js';
import { materializeClaudeSettingsLocal } from './workspace-claude-settings-materializer.js';
import { writeGeneratedArtifactsStamp } from './generated-artifacts-stamp.js';
import {
  isDateStampedSiblingId,
  listPeaksRuntimeSiblings,
  WRITER_ALLOWED_RELATIVE_PATTERNS
} from './workspace-init-guards.js';
import {
  ConflictingSessionError,
  LegacyChangeIdSiblingError,
  validateSessionId
} from './workspace-session-id.js';
import type { WorkspaceInitOptions, WorkspaceInitReport } from './workspace-init-types.js';

/**
 * Repoint the calling process's own per-caller binding at the session id this
 * init just bound. `getSessionIdCanonical` reads `callers/<callerId>.json` FIRST,
 * so a binding left behind by an earlier session shadows every explicit rebind.
 *
 * Best-effort: an unresolvable callerId (`PEAKS_CALLER_NOT_RESOLVED`, e.g. a
 * stock shell with no IDE adapter) means there is no binding file to repoint, and
 * `session.json` alone answers both resolvers.
 *
 * @returns `true` when a binding file existed and was repointed.
 */
function rebindCurrentCallerBinding(projectRoot: string, sessionId: string): boolean {
  let callerId: string;
  try {
    callerId = resolveCallerProjection({ projectRoot, env: process.env }).callerId;
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    return false;
  }
  return updateCallerBindingSessionId(projectRoot, callerId, sessionId);
}

export async function initWorkspace(options: WorkspaceInitOptions): Promise<WorkspaceInitReport> {
  validateSessionId(options.sessionId);
  // Before anything is created: a project tree must never be materialized into
  // the user's home directory (`--project .` from a fresh terminal did exactly
  // that). Enforced here as well as at the CLI so a non-CLI caller cannot reach
  // the same write by another door.
  assertWritableProjectRoot(options.projectRoot);

  // Reviewable artifacts are created lazily by writers; this dir holds only
  // the canonical `session.json`. The session id IS the binding.
  const sessionRoot = getSessionDir(options.projectRoot, options.sessionId);
  const created: string[] = [];
  const alreadyExisted: string[] = [];

  // 1. Create the session dir (canonical location `.peaks/_runtime/<sid>/`)
  //    with NO subdirs. The session dir is gitignored.
  if (await isDirectory(sessionRoot)) {
    alreadyExisted.push('.');
  } else {
    await mkdir(sessionRoot, { recursive: true });
    created.push('.');
  }
  // Write `.peaks/_runtime/<sid>/session.json`, the durable session metadata
  // (the body's source of truth and the `peaks workspace reconcile` discovery
  // source). Idempotent: created on first init, refreshed on every later one.
  setSessionMeta(options.projectRoot, options.sessionId, {});

  // Pre-flight guard: refuse a date-stamped sibling dir at the `.peaks/` top
  // level. `lstatSync` distinguishes file/dir/symlink; ENOENT is legitimate.
  // Writer-shaped content is silently tolerated.
  for (const entry of listPeaksRuntimeSiblings(options.projectRoot)) {
    if (entry === '_runtime') continue; // canonical session dir layer
    if (!isDateStampedSiblingId(entry)) continue;
    const legacySiblingDir = join(options.projectRoot, '.peaks', entry);
    let legacyStat: Stats;
    try {
      legacyStat = lstatSync(legacySiblingDir);
    } catch {
      // ENOENT or transient — accept.
      continue;
    }
    if (!legacyStat.isDirectory()) continue;
    if (legacyStat.isSymbolicLink()) {
      // A symlink AT a date-stamped sibling path is unambiguous
      // evasion — even if the target is writer-shaped, refuse.
      throw new LegacyChangeIdSiblingError(entry, legacySiblingDir);
    }
    const shapeOk = isWriterCreatedSiblingShape(legacySiblingDir);
    if (!shapeOk) {
      throw new LegacyChangeIdSiblingError(entry, legacySiblingDir);
    }
  }

  // 4. Bind this session as the project current one. Conflict rule: a different
  // real session refuses the bind ("strict" mode) unless a rebind was authorised.
  // The canonicalize-on-read variant tolerates a different project-root spelling.
  const existingSessionId = getSessionIdCanonical(options.projectRoot);
  let previousSessionId: string | null = null;
  let bound = false;
  if (existingSessionId === null) {
    // No prior binding — adopt the requested id.
    setCurrentSessionBinding(options.projectRoot, options.sessionId);
    bound = true;
  } else if (existingSessionId === options.sessionId) {
    // Already bound to the same id — idempotent.
    bound = true;
  } else {
    // Different id already bound. The existing session is "real" if its
    // directory is non-empty — that holds the user's data regardless of
    // whether the per-session metadata file is present.
    previousSessionId = existingSessionId;
    const existingDir = tryGetSessionDir(options.projectRoot, existingSessionId);
    if (existingDir.ok && (await isDirectory(existingDir.dir)) && !options.allowSessionRebind) {
      const { readdirSync } = await import('node:fs');
      const entries = readdirSync(existingDir.dir);
      if (entries.length > 0) {
        throw new ConflictingSessionError(
          `Project is already bound to session "${existingSessionId}". ` +
            `Cannot start session "${options.sessionId}" without closing the previous one. ` +
            `Either finish/abandon the prior session first, or pass --allow-session-rebind to override.`,
          existingSessionId,
          options.sessionId
        );
      }
    }
    // Either the existing session dir is empty (a true leftover, no user data)
    // or the caller explicitly authorised a rebind. Overwrite.
    setCurrentSessionBinding(options.projectRoot, options.sessionId);
    // An explicit rebind must ALSO repoint this caller's per-caller binding:
    // `getSessionIdCanonical` prefers `callers/<callerId>.json`, so leaving it
    // untouched shadowed the rebind for every command resolving through it.
    // Only THIS caller's binding is repointed — a second caller keeps its own
    // session by design.
    rebindCurrentCallerBinding(options.projectRoot, options.sessionId);
    bound = true;
  }

  // Always run the detector and surface the descriptor so the CLI can put it on
  // stderr + into the JSON envelope's `data.standardsMissing`. When
  // `initStandards: true` AND the detector reports missing, auto-apply.
  const detectedLanguage: StandardsLanguage =
    options.language ?? detectLanguage(options.projectRoot);
  const standardsMissing = detectMissingProjectStandards(options.projectRoot, detectedLanguage);
  let standardsApplied: WorkspaceInitReport['standardsApplied'];
  if (options.initStandards === true && standardsMissing.missing) {
    const initResult = executeProjectStandardsInit({
      projectRoot: options.projectRoot,
      apply: true
    });
    standardsApplied = {
      language: initResult.language,
      writtenFiles: initResult.writtenFiles,
      skippedFiles: initResult.plannedWrites
        .filter((write) => write.status === 'existing')
        .map((write) => write.relativePath)
    };
  }

  const claudeSettings = await materializeClaudeSettingsLocal(
    options.projectRoot,
    options.noClaudeHooks === true
  );

  // G4 (2026-09-15): record which release generated this config so a LATER
  // release can answer "is this config behind the installed peaks-loop?" on
  // every init, including no-op ones. The expiry gate is opt-in via this seed.
  writeGeneratedArtifactsStamp(options.projectRoot);
  seedBackCompatAcceptance(options.projectRoot);

  return {
    sessionId: options.sessionId,
    sessionRoot,
    created,
    alreadyExisted,
    bound,
    previousSessionId,
    claudeSettings,
    standardsMissing,
    ...(standardsApplied !== undefined ? { standardsApplied } : {})
  };
}

/**
 * True for the legacy sibling `.peaks/_runtime/<sessionId>/`: returns `true`
 * ONLY when every leaf path under the sibling matches one of
 * `WRITER_ALLOWED_RELATIVE_PATTERNS` AND no entry is a symlink (anywhere in the
 * tree). One mismatched leaf ⇒ `false`; the whole-dir check is conservative on
 * purpose, because accepting legacy residue is worse than rejecting
 * writer-shaped content (which the user can fix by deleting the sibling dir).
 *
 * Symlink rejection: any symlinked entry — at the root or nested — returns
 * `false` immediately, so a symlinked `.peaks/_runtime/<sessionId>/qa/foo.png`
 * cannot bypass the file-extension check by resolving to user content outside
 * the project. Synchronous `lstatSync` lets the caller decide inline; tree
 * depth is bounded by the writer's mkdir pattern, with an 8-level cap as a
 * defense-in-depth limit.
 */
export function isWriterCreatedSiblingShape(siblingDir: string): boolean {
  const MAX_DEPTH = 8;
  const stack: Array<{ abs: string; rel: string; depth: number }> = [
    { abs: siblingDir, rel: '', depth: 0 }
  ];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (node.depth > MAX_DEPTH) {
      // Pathological depth — reject. The writer never goes this deep.
      return false;
    }
    let stat: Stats;
    try {
      stat = lstatSync(node.abs);
    } catch {
      // Any lstat failure (broken symlink, EACCES, etc.) ⇒ not
      // writer-shaped. Be conservative.
      return false;
    }
    if (stat.isSymbolicLink()) {
      // Symlink anywhere — reject.
      return false;
    }
    if (stat.isDirectory()) {
      let entries: string[];
      try {
        entries = readdirSync(node.abs);
      } catch {
        return false;
      }
      if (entries.length === 0) {
        if (node.depth === 0) {
          // The top-level sibling dir is empty — no writer output.
          // Reject: an empty `.peaks/<YYYY-MM-DD-*>/` dir is the most
          // common legacy residue shape (the user mkdir'd it then
          // forgot). The writer never creates an empty top-level
          // dir; it always writes at least one file.
          return false;
        }
        // Nested empty subdir under the sibling is fine — writer
        // creates parent dirs lazily and may leave a placeholder
        // behind. Skip.
        continue;
      }
      for (const entry of entries) {
        stack.push({
          abs: join(node.abs, entry),
          rel: node.rel.length > 0 ? `${node.rel}/${entry}` : entry,
          depth: node.depth + 1
        });
      }
      continue;
    }
    if (stat.isFile()) {
      const rel = normalizePath(node.rel);
      const matches = WRITER_ALLOWED_RELATIVE_PATTERNS.some((re) => re.test(rel));
      if (!matches) {
        return false;
      }
      continue;
    }
    // Sockets, FIFOs, devices, etc. — not writer-shaped.
    return false;
  }
  return true;
}

export { materializeClaudeSettingsLocal } from './workspace-claude-settings-materializer.js';

export type { WorkspaceInitOptions, WorkspaceInitReport } from './workspace-init-types.js';

export { WRITER_ALLOWED_RELATIVE_PATTERNS } from './workspace-init-guards.js';

export {
  ConflictingSessionError,
  InvalidSessionIdError,
  LegacyChangeIdSiblingError,
  validateSessionId
} from './workspace-session-id.js';
