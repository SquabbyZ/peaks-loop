import type { SkillPresenceMode } from '../skills/skill-presence-service.js';
import type { CodeMode } from './mode-gate.js';

export type PostCompactResumeReason =
  | 'post-compact-match'
  | 'sid-unbound'
  | 'runtime-dir-missing'
  | 'no-checkpoint-today'
  | 'no-mode-field'
  | 'stale-checkpoint'
  | 'multiple-checkpoints-ambiguous'
  | 'active-skill-mismatch'
  | 'checkpoint-read-failed';

export const POST_COMPACT_RESUME_REASONS: readonly PostCompactResumeReason[] = [
  'post-compact-match',
  'sid-unbound',
  'runtime-dir-missing',
  'no-checkpoint-today',
  'no-mode-field',
  'stale-checkpoint',
  'multiple-checkpoints-ambiguous',
  'active-skill-mismatch',
  'checkpoint-read-failed'
] as const;

export interface PostCompactResumeProbe {
  readonly shouldAutoResume: boolean;
  readonly reason: PostCompactResumeReason;
  readonly mode?: CodeMode;
  readonly checkpointPath?: string;
  readonly checkpointMtime?: string;
  readonly task?: string;
  readonly openQuestions?: readonly string[];
  readonly recentDecisions?: readonly string[];
  readonly warnings: readonly string[];
}

export interface DetectPostCompactResumeOptions {
  readonly sessionId: string;
  readonly projectRoot: string;
  /** Injectable clock for deterministic tests; defaults to `new Date()`. */
  readonly now?: (() => Date) | undefined;
  /** Override the active-skill check (test seam; defaults to read presence). */
  readonly activeSkill?: string | undefined;
  /** Override mode read from presence (test seam). */
  readonly presenceModeOverride?: SkillPresenceMode | undefined;
}
