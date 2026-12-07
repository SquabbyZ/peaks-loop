import { getSkillPresence } from '../skills/skill-presence-service.js';
import type { CheckpointFile } from './post-compact-checkpoint.js';
import { isCodeMode, type CodeMode } from './mode-gate.js';
import type {
  DetectPostCompactResumeOptions,
  PostCompactResumeProbe
} from './post-compact-detector-types.js';

/** The `no-mode-field` refusal, carrying the checkpoint it could not classify. */
export function noModeRefusal(file: CheckpointFile, warnings: string[]): PostCompactResumeProbe {
  return {
    shouldAutoResume: false,
    reason: 'no-mode-field',
    checkpointPath: file.path,
    checkpointMtime: file.mtime.toISOString(),
    warnings
  };
}

/** The `active-skill-mismatch` refusal. */
export function activeSkillRefusal(
  file: CheckpointFile,
  observedActiveSkill: string | undefined
): PostCompactResumeProbe {
  return {
    shouldAutoResume: false,
    reason: 'active-skill-mismatch',
    checkpointPath: file.path,
    checkpointMtime: file.mtime.toISOString(),
    warnings: [`active skill "${observedActiveSkill ?? 'unset'}" is not peaks-code`]
  };
}

/**
 * Mode: prefer the checkpoint's mode; fall back to the presence override (test
 * seam) or to a fresh skill-presence read.
 */
export function resolveMode(
  opts: DetectPostCompactResumeOptions,
  checkpointMode: string,
  warnings: string[]
): CodeMode | undefined {
  if (isCodeMode(checkpointMode)) return checkpointMode;
  if (opts.presenceModeOverride !== undefined) return opts.presenceModeOverride;
  try {
    const presence = getSkillPresence(opts.projectRoot);
    const presenceMode = presence?.mode;
    if (presenceMode !== undefined && isCodeMode(presenceMode)) return presenceMode;
  } catch (err) {
    warnings.push(`presence read failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return undefined;
}

/** The successful resume probe, carrying the checkpoint's continuation facts. */
export function buildSuccessProbe(
  file: CheckpointFile,
  mode: CodeMode,
  warnings: string[]
): PostCompactResumeProbe {
  return {
    shouldAutoResume: true,
    reason: 'post-compact-match',
    mode,
    checkpointPath: file.path,
    checkpointMtime: file.mtime.toISOString(),
    ...(file.content.currentPlan !== undefined ? { task: file.content.currentPlan } : {}),
    ...(file.content.openQuestions !== undefined
      ? { openQuestions: file.content.openQuestions }
      : {}),
    ...(file.content.recentDecisions !== undefined
      ? { recentDecisions: file.content.recentDecisions }
      : {}),
    warnings
  };
}
