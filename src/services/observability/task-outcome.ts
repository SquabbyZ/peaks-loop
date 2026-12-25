/**
 * `src/services/observability/task-outcome.ts`
 *
 * Task-level local usage telemetry: one `task-outcome` event per finished
 * task (bug fix, feature, refactor, generation), written by
 * `peaks observability task record`. The events reuse the local session
 * metrics stream, so they are read and exported with the same tooling as
 * every other observability category and never leave the project machine.
 *
 * Why a separate category: slice-transition events only exist when a full
 * peaks workflow runs, while real bug batches are often fixed directly in a
 * race-code session. This detail is deliberately small and string/number
 * based so it can be recorded from a CLI without hand-authored JSON.
 */

import { OBSERVABILITY_SCHEMA_VERSION } from './observability-schema.js';
import { emitObservabilityEvent, type EmitResult } from './observability-service.js';

export const TASK_KINDS = ['bugfix', 'feature', 'refactor', 'generation', 'other'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_METHODS = [
  'direct',
  'template-generator',
  'scratch-generator',
  'codemod',
  'unknown'
] as const;
export type TaskMethod = (typeof TASK_METHODS)[number];

export const TASK_OUTCOMES = ['pass', 'fail', 'not-run'] as const;
export type TaskOutcome = (typeof TASK_OUTCOMES)[number];

export const TASK_USER_DECISIONS = ['accepted', 'reworked', 'false-stop', 'unknown'] as const;
export type TaskUserDecision = (typeof TASK_USER_DECISIONS)[number];

export interface TaskOutcomeDetail {
  readonly taskKind: TaskKind;
  readonly method: TaskMethod;
  readonly taskId?: string;
  readonly templateId?: string;
  readonly templateVersion?: string;
  readonly scopes?: readonly string[];
  readonly subApps?: readonly string[];
  readonly sharedPackages?: readonly string[];
  readonly pathPatterns?: readonly string[];
  readonly filesChanged?: number;
  readonly insertions?: number;
  readonly deletions?: number;
  readonly testChanged?: boolean;
  readonly durationMs?: number;
  readonly fixIterations?: number;
  readonly turns?: number;
  readonly testOutcome?: TaskOutcome;
  readonly typecheckOutcome?: TaskOutcome;
  readonly userDecision?: TaskUserDecision;
  readonly humanInterventions?: number;
  readonly commit?: string;
}

export interface EmitTaskOutcomeOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly detail: TaskOutcomeDetail;
  readonly now?: string;
}

export interface TaskOutcomeRecord {
  readonly sessionId: string;
  readonly ts: string;
  readonly detail: Record<string, unknown>;
}

export interface TaskOutcomeReport {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly scope: { readonly allSessions: boolean; readonly sessionId: string | null };
  readonly counts: {
    readonly total: number;
    readonly byKind: Record<string, number>;
    readonly byMethod: Record<string, number>;
    readonly byTestOutcome: Record<string, number>;
    readonly byTypecheckOutcome: Record<string, number>;
    readonly byUserDecision: Record<string, number>;
    readonly byTemplateId: Record<string, number>;
  };
  readonly totals: {
    readonly filesChanged: number;
    readonly insertions: number;
    readonly deletions: number;
    readonly durationMs: number;
    readonly fixIterations: number;
    readonly turns: number;
    readonly humanInterventions: number;
    readonly tasksWithDuration: number;
    readonly tasksWithFixIterations: number;
    readonly tasksWithTurns: number;
    readonly tasksWithHumanInterventions: number;
  };
  readonly tasks: readonly TaskOutcomeRecord[];
  readonly warnings: readonly string[];
}

function cleanList(values: readonly string[] | undefined): string[] | undefined {
  if (values === undefined) return undefined;
  const cleaned = [...new Set(values.map((value) => value.trim()).filter((value) => value !== ''))];
  return cleaned.length === 0 ? undefined : cleaned;
}

function cleanOptional(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function cleanCount(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

function cleanUserDecision(value: string | undefined): TaskUserDecision | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return (TASK_USER_DECISIONS as readonly string[]).includes(trimmed)
    ? (trimmed as TaskUserDecision)
    : undefined;
}

/** Flatten one detail object, dropping undefined values and trimming lists. */
export function normalizeTaskOutcomeDetail(detail: TaskOutcomeDetail): Record<string, unknown> {
  const out: Record<string, unknown> = {
    taskKind: detail.taskKind,
    method: detail.method
  };
  const optionalStrings: readonly [string, string | undefined][] = [
    ['taskId', cleanOptional(detail.taskId)],
    ['templateId', cleanOptional(detail.templateId)],
    ['templateVersion', cleanOptional(detail.templateVersion)],
    ['commit', cleanOptional(detail.commit)]
  ];
  for (const [key, value] of optionalStrings) {
    if (value !== undefined) out[key] = value;
  }
  const lists: readonly [string, string[] | undefined][] = [
    ['scopes', cleanList(detail.scopes)],
    ['subApps', cleanList(detail.subApps)],
    ['sharedPackages', cleanList(detail.sharedPackages)],
    ['pathPatterns', cleanList(detail.pathPatterns)]
  ];
  for (const [key, value] of lists) {
    if (value !== undefined) out[key] = value;
  }
  const numbers: readonly [string, number | undefined][] = [
    ['filesChanged', cleanCount(detail.filesChanged)],
    ['insertions', cleanCount(detail.insertions)],
    ['deletions', cleanCount(detail.deletions)],
    ['durationMs', cleanCount(detail.durationMs)],
    ['fixIterations', cleanCount(detail.fixIterations)],
    ['turns', cleanCount(detail.turns)],
    ['humanInterventions', cleanCount(detail.humanInterventions)]
  ];
  for (const [key, value] of numbers) {
    if (value !== undefined) out[key] = value;
  }
  const passthrough: readonly [string, unknown][] = [
    ['userDecision', cleanUserDecision(detail.userDecision)],
    ['testChanged', detail.testChanged],
    ['testOutcome', detail.testOutcome],
    ['typecheckOutcome', detail.typecheckOutcome]
  ];
  for (const [key, value] of passthrough) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Append one task-outcome event to the session stream; never throws. */
export function emitTaskOutcomeEvent(options: EmitTaskOutcomeOptions): EmitResult {
  return emitObservabilityEvent(
    {
      schemaVersion: OBSERVABILITY_SCHEMA_VERSION,
      ts: options.now ?? new Date().toISOString(),
      sessionId: options.sessionId,
      category: 'task-outcome',
      detail: normalizeTaskOutcomeDetail(options.detail)
    },
    { projectRoot: options.projectRoot }
  );
}
