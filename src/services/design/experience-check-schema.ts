/**
 * Contract constants and shared shapes for the P1 experience-evaluation artifact.
 */

export const EXPERIENCE_STAGES = ['pre-concept', 'prototype-usability', 'post-launch'] as const;
export const EXPERIENCE_HEART = [
  'happiness',
  'engagement',
  'adoption',
  'retention',
  'task-success'
] as const;
export const EXPERIENCE_EVIDENCE_KINDS = ['quantitative', 'qualitative', 'expert'] as const;
export const EXPERIENCE_PRINCIPLES = [
  'alignment',
  'balance',
  'hierarchy',
  'proximity',
  'contrast',
  'repetition',
  'whitespace',
  'color'
] as const;
export const EXPERIENCE_STATES = [
  'empty',
  'loading',
  'error',
  'disabled',
  'hover-focus',
  'permission',
  'offline',
  'long-content'
] as const;
export const EXPERIENCE_VERDICTS = ['pass', 'pass-with-findings', 'iterate', 'blocked'] as const;

export const MAX_EXPERIENCE_SEVERITY = 4;
export const EXPERIENCE_HIGH_SEVERITY = 3;
export const EXPERIENCE_THREE_KINDS = 3;
export const EXPERIENCE_MIN_METRICS = 2;
export const EXPERIENCE_MAX_METRICS = 4;
export const EXPERIENCE_PRINCIPLE_VALUES = ['ok', 'finding', 'not-applicable'] as const;
export const EXPERIENCE_STATE_VALUES = ['covered', 'missing', 'not-applicable'] as const;
export const EXPERIENCE_NO_BASELINE = 'no baseline yet';

export type ExperienceRecord = Record<string, unknown>;

export class ExperienceCheckInputError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExperienceCheckInputError';
    this.code = code;
  }
}

export interface ExperienceCheckOutcome {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly data: {
    readonly advisory: true;
    readonly verdict: string | null;
    readonly stage: string | null;
    readonly surface: string | null;
    readonly metricCount: number;
    readonly evidenceKinds: readonly string[];
    readonly findingCount: number;
    readonly proxyEvidence: boolean;
    readonly highStakes: boolean;
  };
}

export function isRecord(value: unknown): value is ExperienceRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isOneOf(value: unknown, allowed: readonly string[]): value is string {
  return typeof value === 'string' && allowed.includes(value);
}
