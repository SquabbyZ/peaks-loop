/**
 * v2.11.0 Group F (Tier 9) — D7: post-compact auto-resume detector.
 *
 * Per `.peaks/memory/2026-06-26-v2-11-post-compact-resume.md` §D7.a,
 * post-compact auto-resume triggers when ALL of the following hold:
 *
 *   1. `.peaks/_runtime/<sessionId>/` is bound
 *   2. Latest checkpoint mtime is from today (UTC date)
 *   3. Latest checkpoint has a parseable `mode` field
 *   4. The peak-code skill is the active skill
 *   5. Exactly one session has a today's checkpoint (no ambiguity)
 *
 * On a hit, the LLM MUST auto-resume (D7.b override of "never silently
 * auto-resume") and emit a one-line log entry. On any miss, fall
 * through to the normal Step 0.7 flow.
 *
 * Karpathy §3: the detector is the only place that decides "is this
 * a post-compact resume?" — no inline `isPostCompact()` checks
 * scattered across SKILL.md or other services.
 *
 * IO: readdir + readFile on `.peaks/_runtime/<sid>/checkpoints/`.
 * No writes (caller logs the decision via the auto-decisions channel).
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { getSkillPresence } from '../skills/skill-presence-service.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import { isExpectedFsMiss } from '../../shared/fs-utils.js';

import { emitObservabilityEvent } from '../observability/observability-service.js';

import {
  CHECKPOINT_EXT,
  CHECKPOINTS_DIR,
  type CheckpointFile,
  isToday,
  safeReadCheckpoint
} from './post-compact-checkpoint.js';
import type {
  DetectPostCompactResumeOptions,
  PostCompactResumeProbe
} from './post-compact-detector-types.js';
import {
  activeSkillRefusal,
  buildSuccessProbe,
  noModeRefusal,
  resolveMode
} from './post-compact-detector-probe.js';

export type {
  DetectPostCompactResumeOptions,
  PostCompactResumeProbe,
  PostCompactResumeReason
} from './post-compact-detector-types.js';
export { POST_COMPACT_RESUME_REASONS } from './post-compact-detector-types.js';

type TodayCheckpointLookup =
  | { found: 'none' }
  | { found: 'today'; file: CheckpointFile }
  | { found: 'multiple'; files: readonly CheckpointFile[] };

function collectTodayCheckpoints(dir: string, now: Date): CheckpointFile[] {
  const todayFiles: CheckpointFile[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(CHECKPOINT_EXT)) continue;
    const file = safeReadCheckpoint(join(dir, entry));
    if (file === null) continue;
    if (isToday(file.mtime, now)) {
      todayFiles.push(file);
    }
  }
  return todayFiles;
}

function summarizeTodayCheckpoints(todayFiles: CheckpointFile[]): TodayCheckpointLookup {
  if (todayFiles.length === 0) {
    return { found: 'none' };
  }
  if (todayFiles.length > 1) {
    todayFiles.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    const newest = todayFiles[0];
    if (newest === undefined) {
      return { found: 'none' };
    }
    const tieCount = todayFiles.filter((f) => f.mtime.getTime() === newest.mtime.getTime()).length;
    if (tieCount > 1) {
      return { found: 'multiple', files: todayFiles };
    }
    return { found: 'today', file: newest };
  }
  const only = todayFiles[0];
  if (only === undefined) {
    return { found: 'none' };
  }
  return { found: 'today', file: only };
}

function readLatestTodayCheckpoint(runtimeDir: string, now: Date): TodayCheckpointLookup {
  const dir = join(runtimeDir, CHECKPOINTS_DIR);
  if (!existsSync(dir)) {
    return { found: 'none' };
  }
  return summarizeTodayCheckpoints(collectTodayCheckpoints(dir, now));
}

/**
 * Detect whether the current invocation is a same-day post-compact
 * resume. The LLM-side caller invokes this in Step 0.7 / Step 0.75
 * after anchoring. Pure-ish: only filesystem reads of the checkpoint
 * dir; no LLM calls.
 */
/**
 * The session runtime dir, or `null` when the id cannot name one or the
 * directory does not exist — the same answer `existsSync` gives for an absent
 * directory. The TOTAL entry: this probe reports its own misses as reasons.
 */
function resolveRuntimeDir(opts: DetectPostCompactResumeOptions): string | null {
  const sessionDir = tryGetSessionDir(opts.projectRoot, opts.sessionId);
  if (!sessionDir.ok) return null;
  return existsSync(sessionDir.dir) ? sessionDir.dir : null;
}

/** Today's checkpoint, or the refusal probe when none / several exist. */
function locateCheckpoint(
  runtimeDir: string,
  now: Date,
  warnings: string[]
):
  | { readonly ok: true; readonly file: CheckpointFile }
  | {
      readonly ok: false;
      readonly probe: PostCompactResumeProbe;
    } {
  const probe = readLatestTodayCheckpoint(runtimeDir, now);
  if (probe.found === 'multiple') {
    return {
      ok: false,
      probe: {
        shouldAutoResume: false,
        reason: 'multiple-checkpoints-ambiguous',
        warnings: [`${probe.files.length} sessions have today's checkpoint; ambiguous`]
      }
    };
  }
  if (probe.found === 'none') {
    return {
      ok: false,
      probe: { shouldAutoResume: false, reason: 'no-checkpoint-today', warnings }
    };
  }
  return { ok: true, file: probe.file };
}

export async function detectPostCompactResume(
  opts: DetectPostCompactResumeOptions
): Promise<PostCompactResumeProbe> {
  const now = opts.now ?? ((): Date => new Date());
  const warnings: string[] = [];

  if (!opts.sessionId || opts.sessionId.trim().length === 0) {
    return { shouldAutoResume: false, reason: 'sid-unbound', warnings };
  }

  const runtimeDir = resolveRuntimeDir(opts);
  if (runtimeDir === null) {
    return { shouldAutoResume: false, reason: 'runtime-dir-missing', warnings };
  }

  const located = locateCheckpoint(runtimeDir, now(), warnings);
  if (!located.ok) return located.probe;
  const file = located.file;
  const checkpointMode = file.content.mode;
  if (checkpointMode === undefined) {
    return noModeRefusal(file, warnings);
  }

  // Active skill check (D7.a.4). Defaults to reading from skill presence.
  const expectedActiveSkill = 'peaks-code';
  const observedActiveSkill = opts.activeSkill ?? readActiveSkillName(opts.projectRoot);
  if (observedActiveSkill !== expectedActiveSkill) {
    return activeSkillRefusal(file, observedActiveSkill);
  }

  const mode = resolveMode(opts, checkpointMode, warnings);
  if (mode === undefined) {
    return noModeRefusal(file, warnings);
  }

  const successProbe = buildSuccessProbe(file, mode, warnings);
  emitPostCompactEvent({
    projectRoot: opts.projectRoot,
    sessionId: opts.sessionId,
    probe: successProbe
  });
  return successProbe;
}

// Slice C of v2.11.1 — observability hook #6/7. Fire-and-forget per
// PRD Q4. The synchronous emit never throws and never blocks the
// detector return value.
function emitPostCompactEvent(opts: {
  projectRoot: string;
  sessionId: string;
  probe: PostCompactResumeProbe;
}): void {
  emitObservabilityEvent(
    {
      schemaVersion: 1,
      ts: new Date().toISOString(),
      sessionId: opts.sessionId,
      category: 'post-compact',
      detail: {
        shouldAutoResume: opts.probe.shouldAutoResume,
        reason: opts.probe.reason,
        ...(opts.probe.mode !== undefined ? { mode: opts.probe.mode } : {}),
        ...(opts.probe.checkpointPath !== undefined
          ? { checkpointPath: opts.probe.checkpointPath }
          : {})
      }
    },
    { projectRoot: opts.projectRoot }
  );
}

function readActiveSkillName(projectRoot: string): string | undefined {
  try {
    const presence = getSkillPresence(projectRoot);
    return presence?.skill;
  } catch (err) {
    // P1 site (S6, 2026-09-15) — same correction as `safeReadCheckpoint`
    // above: a non-fs-miss failure reading the active skill is a bug, not an
    // absence, and no longer resolves to `undefined` (i.e. to "no skill").
    if (!isExpectedFsMiss(err)) throw err;
    return undefined;
  }
}

/**
 * One-line auto-decisions log entry. Pure formatter; no IO. The LLM
 * appends to `.peaks/_runtime/<sessionId>/txt/auto-decisions.md` so
 * the existing audit channel picks it up (D7.e).
 */
export function formatPostCompactResumeLogLine(probe: PostCompactResumeProbe): string {
  if (!probe.shouldAutoResume) {
    return `post-compact skip: reason=${probe.reason}`;
  }
  return `post-compact resume: ${probe.task ?? 'unspecified'} mode=${probe.mode ?? 'unknown'} checkpoint=${probe.checkpointPath ?? 'unknown'}`;
}
