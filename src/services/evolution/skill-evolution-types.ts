/**
 * Shared types and constants for the stage-B skill failure-repair validator.
 *
 * The CLI surface is `peaks evolution skill-hash` and
 * `peaks evolution skill-validate`; the record contract lives in
 * `skills/peaks-maker/references/skill-evolution-loop.md`.
 */

export const SKILL_EVOLUTION_SCHEMA_VERSION = 1;

export const SKILL_EVOLUTION_CASE_SOURCES = [
  'real-failure',
  'eval-failure',
  'golden',
  'user'
] as const;
export const SKILL_EVOLUTION_OUTCOMES = ['kept', 'reverted'] as const;
export const SKILL_EVOLUTION_CANDIDATE_STATUSES = ['selected', 'rejected'] as const;

export const SKILL_EVOLUTION_DEFAULT_MIN_SCORE = 92;

export interface SkillEvolutionHashOptions {
  readonly projectRoot: string;
  readonly paths: readonly string[];
}

export interface SkillEvolutionHashResult {
  readonly ok: boolean;
  readonly project: string;
  readonly hashes: Record<string, string>;
  readonly errors: string[];
}

export interface SkillEvolutionValidateOptions {
  readonly projectRoot: string;
  readonly skill: string;
  readonly minScore: number;
}

export interface SkillEvolutionValidationResult {
  readonly ok: boolean;
  readonly project: string;
  readonly skill: string;
  readonly minScore: number;
  readonly caseCount: number;
  readonly decisionCount: number;
  readonly errors: string[];
  readonly warnings: string[];
}

export interface FrozenAsset {
  readonly rel: string;
  readonly sha256: string;
}
