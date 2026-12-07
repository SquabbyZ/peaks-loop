/**
 * Top-level `.peaks/<sid>/` → `.peaks/_runtime/<sid>/` consolidation for
 * `peaks workspace migrate --to-runtime`.
 *
 * Split out of `migrate-service.ts`. Idempotent: a target that already
 * exists is reported as `skipped-already-canonical` unless the F15
 * `rd/project-scan.md` carve-out records a conflict instead.
 */
import { type Dirent } from 'node:fs';
import { mkdir, readFile, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory, pathExists } from 'peaks-loop-shared/fs';

import { isLegacySessionDirEntry } from './migrate-shared.js';
import type { MigrateToRuntimeFilePlan } from './migrate-types.js';

type RuntimeConflict = { from: string; to: string; reason: string };

type RuntimeAccumulator = {
  plans: MigrateToRuntimeFilePlan[];
  moved: string[];
  skipped: string[];
  conflicts: RuntimeConflict[];
};

type RuntimeContext = RuntimeAccumulator & {
  peaksRoot: string;
  runtimeRoot: string;
  apply: boolean;
};

export async function migrateToRuntime(
  peaksRoot: string,
  apply: boolean
): Promise<{
  plans: MigrateToRuntimeFilePlan[];
  moved: string[];
  skipped: string[];
  conflicts: RuntimeConflict[];
}> {
  const context: RuntimeContext = {
    plans: [],
    moved: [],
    skipped: [],
    conflicts: [],
    peaksRoot,
    runtimeRoot: join(peaksRoot, '_runtime'),
    apply
  };

  let topLevelEntries: Dirent[];
  try {
    topLevelEntries = await readdir(peaksRoot, { withFileTypes: true });
  } catch {
    return context;
  }

  for (const entry of topLevelEntries) {
    if (!isLegacySessionDirEntry(entry)) continue;
    await planSessionDir(entry.name, context);
  }

  return context;
}

async function planSessionDir(sessionId: string, context: RuntimeContext): Promise<void> {
  const fromPath = join(context.peaksRoot, sessionId);
  const toPath = join(context.runtimeRoot, sessionId);

  if (await isDirectory(toPath)) {
    if (await planF15Conflict(sessionId, fromPath, toPath, context)) return;
    context.plans.push({
      from: fromPath,
      to: toPath,
      sessionId,
      action: 'skipped-already-canonical',
      reason: 'target _runtime/<sid>/ already exists'
    });
    context.skipped.push(sessionId);
    return;
  }

  context.plans.push({
    from: fromPath,
    to: toPath,
    sessionId,
    action: 'moved',
    reason: 'top-level session dir will be moved to _runtime/'
  });
  if (!context.apply) return;
  try {
    await mkdir(context.runtimeRoot, { recursive: true });
    await rename(fromPath, toPath);
    context.moved.push(sessionId);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    context.conflicts.push({
      from: fromPath,
      to: toPath,
      reason: `rename failed: ${msg}`
    });
  }
}

/** F15 carve-out: record a conflict when the scan files exist and differ. */
async function planF15Conflict(
  sessionId: string,
  fromPath: string,
  toPath: string,
  context: RuntimeAccumulator
): Promise<boolean> {
  const fromScan = join(fromPath, 'rd', 'project-scan.md');
  const toScan = join(toPath, 'rd', 'project-scan.md');
  if (!(await pathExists(fromScan)) || !(await pathExists(toScan))) {
    return false;
  }
  const fromContent = await readFile(fromScan, 'utf8').catch(() => null);
  const toContent = await readFile(toScan, 'utf8').catch(() => null);
  if (fromContent === null || toContent === null || fromContent === toContent) {
    return false;
  }
  context.plans.push({
    from: fromPath,
    to: toPath,
    sessionId,
    action: 'f15-conflict-project-scan',
    reason: 'F15 carve-out: top-level rd/project-scan.md differs from runtime copy; left in place.'
  });
  context.conflicts.push({
    from: fromScan,
    to: toScan,
    reason: 'f15-conflict-project-scan'
  });
  return true;
}
