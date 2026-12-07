/**
 * `peaks workspace migrate` entry point.
 *
 * Split out of `migrate-service.ts`: collects per-session plans, applies
 * (or previews) the reviewable-content moves, removes sessions that became
 * empty, and optionally consolidates top-level session dirs into
 * `.peaks/_runtime/`.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory, pathExists } from 'peaks-loop-shared/fs';

import { isPathInsideArtifactRoot } from '../../shared/path-safety.js';
import { planSession } from './migrate-plan.js';
import { migrateToRuntime } from './migrate-runtime.js';
import { LEGACY_SESSION_DIR_RE, isLegacySessionDirEntry } from './migrate-shared.js';
import type {
  MigrateFilePlan,
  MigrateOptions,
  MigrateResult,
  MigrateSessionPlan
} from './migrate-types.js';

type MoveConflict = { from: string; to: string; reason: string };

type MovePass = {
  wouldMove: MigrateFilePlan[];
  moved: MigrateFilePlan[];
  conflicts: MoveConflict[];
  willDeleteAfter: string[];
};

export async function migrateWorkspace(options: MigrateOptions): Promise<MigrateResult> {
  const peaksRoot = join(options.projectRoot, '.peaks');
  if (!(await isDirectory(peaksRoot))) {
    return emptyMigrateResult(options);
  }

  const sessionPlans = await collectSessionPlans(peaksRoot);
  const movePass = await applySessionPlans(sessionPlans, options);
  const wouldDeleteSessions = options.apply ? [] : movePass.willDeleteAfter;
  const deletedSessions = options.apply
    ? await removeMigratedSessions(sessionPlans, movePass.willDeleteAfter, peaksRoot)
    : [];
  const toRuntime =
    options.toRuntime === true
      ? await migrateToRuntime(peaksRoot, options.apply)
      : { plans: [], moved: [], skipped: [], conflicts: [] };

  return {
    projectRoot: options.projectRoot,
    sessions: sessionPlans,
    wouldMove: movePass.wouldMove,
    moved: options.apply ? movePass.moved : [],
    deletedSessions: options.apply ? deletedSessions : [],
    wouldDeleteSessions: wouldDeleteSessions,
    conflicts: movePass.conflicts,
    apply: options.apply,
    totalFilesMoved: options.apply ? movePass.moved.length : 0,
    toRuntimePlans: toRuntime.plans,
    toRuntimeMoved: toRuntime.moved,
    toRuntimeSkipped: toRuntime.skipped,
    toRuntimeConflicts: toRuntime.conflicts
  };
}

function emptyMigrateResult(options: MigrateOptions): MigrateResult {
  return {
    projectRoot: options.projectRoot,
    sessions: [],
    wouldMove: [],
    moved: [],
    deletedSessions: [],
    wouldDeleteSessions: [],
    conflicts: [],
    apply: options.apply,
    totalFilesMoved: 0
  };
}

async function collectSessionPlans(peaksRoot: string): Promise<MigrateSessionPlan[]> {
  const sessionPlans: MigrateSessionPlan[] = [];
  const discoveredSessions = new Set<string>();

  // Only treat dirs matching the legacy session pattern as sessions.
  const topLevel = await readdir(peaksRoot, { withFileTypes: true });
  for (const entry of topLevel) {
    if (!isLegacySessionDirEntry(entry)) continue;
    const sessionPath = join(peaksRoot, entry.name);
    sessionPlans.push(await planSession(entry.name, sessionPath, peaksRoot));
    discoveredSessions.add(entry.name);
  }

  // The pre-canonical legacy walker above already handles legacy layouts;
  // this branch handles the post-canonical layout where every session
  // lives under `_runtime/`. We dedupe by session id so a session that
  // exists in both locations is only planned once (legacy takes
  // precedence — `_runtime/` is the canonical form, and the legacy
  // tree is the migration source).
  const runtimeRoot = join(peaksRoot, '_runtime');
  if (await isDirectory(runtimeRoot)) {
    const runtimeEntries = await readdir(runtimeRoot, { withFileTypes: true });
    for (const entry of runtimeEntries) {
      if (!entry.isDirectory()) continue;
      if (discoveredSessions.has(entry.name)) continue;
      if (!LEGACY_SESSION_DIR_RE.test(entry.name)) continue;
      const sessionPath = join(runtimeRoot, entry.name);
      sessionPlans.push(await planSession(entry.name, sessionPath, peaksRoot));
      discoveredSessions.add(entry.name);
    }
  }
  return sessionPlans;
}

/** Dry-run pass: compute the moves, detect collisions, and bucket. */
async function applySessionPlans(
  sessionPlans: MigrateSessionPlan[],
  options: MigrateOptions
): Promise<MovePass> {
  const wouldMove: MigrateFilePlan[] = [];
  const moved: MigrateFilePlan[] = [];
  const conflicts: MoveConflict[] = [];
  const willDeleteAfter: string[] = [];

  for (const session of sessionPlans) {
    for (const file of session.files) {
      if (file.skipped) continue;
      wouldMove.push(file);
      if (options.apply) {
        await movePlannedFile(file, options.projectRoot, moved, conflicts);
      }
    }
    // After the move, count remaining files (excluding session.json
    // and the dirs we kept). If the session is empty, schedule deletion.
    const remaining = await countRemainingFiles(session.files, options.apply);
    if (remaining === 0) {
      willDeleteAfter.push(session.sessionId);
    }
  }

  return { wouldMove, moved, conflicts, willDeleteAfter };
}

/**
 * Move one planned file, or record why it stayed. The "remaining" counter
 * later reads the disk, so a collision simply leaves the source in place.
 */
async function movePlannedFile(
  file: MigrateFilePlan,
  projectRoot: string,
  moved: MigrateFilePlan[],
  conflicts: MoveConflict[]
): Promise<void> {
  if (await pathExists(file.to)) {
    // Collision: target already exists. Compare content; if
    // identical, skip; otherwise warn and skip (refuse to
    // overwrite without --force).
    const sourceContent = await readFile(file.from, 'utf8').catch(() => null);
    const targetContent = await readFile(file.to, 'utf8').catch(() => null);
    if (sourceContent === targetContent) {
      conflicts.push({
        from: file.from,
        to: file.to,
        reason: 'identical-content-already-migrated'
      });
      return;
    }
    conflicts.push({
      from: file.from,
      to: file.to,
      reason: 'target-exists-with-different-content'
    });
    return;
  }
  await gitMv(file.from, file.to, projectRoot);
  moved.push(file);
}

/**
 * The "remaining" counter is the number of files that are STILL on
 * disk under the session dir post-migration: that includes transient
 * skipped files (session.json, system/) AND conflict files whose
 * source remains because the target was already taken.
 */
async function countRemainingFiles(files: MigrateFilePlan[], apply: boolean): Promise<number> {
  let remaining = 0;
  for (const file of files) {
    if (file.skipped) {
      // Skipped files (transient / cross-cutting) remain on disk.
      remaining++;
      continue;
    }
    if (!apply) {
      // dry-run: every planned file is "remaining" in the session
      // (it hasn't been moved yet).
      remaining++;
      continue;
    }
    // The target exists, so the source EITHER moved successfully
    // (file is gone from session) OR was a conflict (source is
    // still in session, which the existence-of-target proves the
    // source was NOT moved to that target). Distinguish by
    // checking the source path: if the source is still on disk,
    // the move was a conflict and the file remains in the session.
    if (await pathExists(file.to)) {
      if (await pathExists(file.from)) {
        remaining++;
      }
      continue;
    }
    // Target doesn't exist; move must have failed (shouldn't
    // happen but be defensive). Count as remaining.
    remaining++;
  }
  return remaining;
}

async function removeMigratedSessions(
  sessionPlans: MigrateSessionPlan[],
  willDeleteAfter: string[],
  peaksRoot: string
): Promise<string[]> {
  const deletedSessions: string[] = [];
  for (const session of sessionPlans) {
    if (!willDeleteAfter.includes(session.sessionId)) continue;
    // Only remove the session dir if every reviewable file was actually
    // moved (or the dir was already empty). Use isPathInsideArtifactRoot
    // as a safety check: never `rm -rf` a dir that isn't under the
    // project's .peaks/ tree.
    const sessionPath = session.path;
    if (!isPathInsideArtifactRoot(sessionPath, peaksRoot)) continue;
    // Remove the empty session dir (including its session.json +
    // system/ subdirs that we explicitly skipped).
    await rm(sessionPath, { recursive: true, force: true });
    deletedSessions.push(session.sessionId);
  }
  return deletedSessions;
}

async function gitMv(from: string, to: string, projectRoot: string): Promise<void> {
  const parentDir = join(to, '..');
  await mkdir(parentDir, { recursive: true });
  // Prefer plain fs.rename: it works regardless of git state, including
  // for untracked files (which is the common case during a migrate).
  // For tracked files in a real git repo, `git mv` would record the
  // rename, but `git status` will still pick up the rename correctly
  // because git auto-detects content-hash-matched renames at add time.
  // Plain rename is sufficient for the migrate use case.
  const { rename } = await import('node:fs/promises');
  try {
    await rename(from, to);
  } catch (error) {
    // Last-resort: try git mv with the project's git cwd. The git
    // command must be run from inside the project so it can locate
    // .git/ (the migrate target may be a temp dir created by tests).
    try {
      execFileSync('git', ['mv', from, to], { cwd: projectRoot, stdio: 'pipe', windowsHide: true });
    } catch {
      throw error;
    }
  }
}
