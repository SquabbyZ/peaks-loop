/**
 * IO layer for bounded-subtask borders: merge observed usage into a record,
 * evaluate the pure budget rules, stamp a violation trace, force the failed
 * terminal state, and guard later transitions. No automatic re-dispatch.
 */
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { writeAtomic } from './dispatch-record-atomic-write.js';
import { applyStopSideEffects } from './borders-stop-side-effects.js';
import { isCancelledRecord } from './cancel-guard.js';
import { readRecord } from './dispatch-record-read.js';
import { buildBorderViolation, evaluateBorders } from './borders-evaluator.js';
import {
  FAILURE_EXIT_REF,
  type BorderEvaluation,
  type BorderKind,
  type BorderViolation
} from './borders-types.js';
import type {
  DispatchOutcome,
  DispatchRecord,
  DispatchRecordStatus
} from './dispatch-record-types.js';
export interface BorderUpdate {
  readonly steps?: number;
  readonly costUsd?: number;
  readonly at: string;
  readonly recordPath?: string;
  readonly evidence?: string;
}

export interface BorderUpdateResult {
  readonly record: DispatchRecord;
  readonly evaluation: BorderEvaluation | null;
  readonly violation: BorderViolation | null;
}

export interface RecordBorderViolationInput {
  readonly recordPath: string;
  readonly violation: BorderViolation;
  readonly now?: () => Date;
  readonly projectRoot?: string;
}

function borderStoppedError(recordPath: string): Error & { code: string } {
  const err = new Error(
    `dispatch record is stopped by a border violation: ${recordPath}`
  ) as Error & { code: string };
  err.code = 'BORDER_STOPPED';
  return err;
}

/** Cost usage observation: finite non-negative `tokenUsage.totalCostUsd`, else null. */
export function readObservedCostUsd(record: DispatchRecord): number | null {
  const cost = record.tokenUsage?.totalCostUsd;
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return null;
  return cost;
}

function foldTokenUsage(
  existing: DispatchRecord['tokenUsage'],
  costUsd: number
): DispatchRecord['tokenUsage'] {
  if (existing === null) return { promptTokens: 0, completionTokens: 0, totalCostUsd: costUsd };
  return {
    promptTokens: existing.promptTokens,
    completionTokens: existing.completionTokens,
    totalCostUsd: costUsd
  };
}

function mergeUsage(existing: DispatchRecord, update: BorderUpdate): DispatchRecord {
  let next = existing;
  if (update.steps !== undefined) {
    if (!Number.isInteger(update.steps) || update.steps < 0) {
      const err = new Error(
        `steps must be a non-negative integer (got ${update.steps})`
      ) as Error & {
        code: string;
      };
      err.code = 'INVALID_STEPS';
      throw err;
    }
    next = { ...next, observedSteps: update.steps };
  }
  if (update.costUsd !== undefined) {
    if (!Number.isFinite(update.costUsd) || update.costUsd < 0) {
      const err = new Error(`costUsd must be finite and >= 0 (got ${update.costUsd})`) as Error & {
        code: string;
      };
      err.code = 'INVALID_COST_USD';
      throw err;
    }
    next = { ...next, tokenUsage: foldTokenUsage(existing.tokenUsage, update.costUsd) };
  }
  return next;
}

function makeViolation(input: {
  readonly role: string;
  readonly evaluation: BorderEvaluation;
  readonly border: BorderKind;
  readonly at: string;
  readonly recordPath?: string;
  readonly evidence?: string;
}): BorderViolation {
  const skeleton = buildBorderViolation(
    input.border,
    input.role,
    input.evaluation.limit,
    input.evaluation.observed,
    input.evaluation.message
  );
  return {
    ...skeleton,
    at: input.at,
    ...(input.recordPath !== undefined ? { recordPath: input.recordPath } : {}),
    ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
    failureExit: { ...FAILURE_EXIT_REF }
  };
}

function appendViolation(
  existing: readonly BorderViolation[] | undefined,
  violation: BorderViolation
): readonly BorderViolation[] {
  const list = existing ?? [];
  if (list.some((entry) => entry.id === violation.id)) return list;
  return [...list, violation];
}

function hasBorderViolations(record: DispatchRecord): boolean {
  const list = record.borderViolations;
  return list !== undefined && list.length > 0;
}

function buildViolatedUpdate(input: {
  readonly existing: DispatchRecord;
  readonly merged: DispatchRecord;
  readonly evaluation: BorderEvaluation;
  readonly border: BorderKind;
  readonly update: BorderUpdate;
}): BorderUpdateResult {
  const { existing, merged, evaluation, border, update } = input;
  const violation = makeViolation({
    role: existing.role,
    evaluation,
    border,
    at: update.at,
    ...(update.recordPath !== undefined ? { recordPath: update.recordPath } : {}),
    ...(update.evidence !== undefined ? { evidence: update.evidence } : {})
  });
  const record: DispatchRecord = {
    ...merged,
    status: 'failed',
    outcome: 'failed',
    completedAt: existing.completedAt ?? update.at,
    borderViolations: appendViolation(existing.borderViolations, violation)
  };
  return { record, evaluation, violation };
}

/**
 * Merge usage updates and evaluate the bounds inside a record update. Throws
 * `BORDER_STOPPED` when the record already carries a violation; a record with
 * no border declaration keeps its existing behavior (no evaluation).
 */
export function applyBorderUpdateToRecord(
  existing: DispatchRecord,
  update: BorderUpdate
): BorderUpdateResult {
  if (hasBorderViolations(existing)) {
    throw borderStoppedError(update.recordPath ?? '');
  }
  if (existing.borders === undefined) {
    return { record: existing, evaluation: null, violation: null };
  }
  const merged = mergeUsage(existing, update);
  const evaluation = evaluateBorders({
    role: existing.role,
    borders: existing.borders,
    observedSteps: merged.observedSteps ?? 0,
    observedCostUsd: readObservedCostUsd(merged)
  });
  if (!evaluation.violated || evaluation.border === null) {
    return { record: merged, evaluation, violation: null };
  }
  return buildViolatedUpdate({
    existing,
    merged,
    evaluation,
    border: evaluation.border,
    update
  });
}

/**
 * Record one border violation under the record lock: append the stamped trace
 * (idempotent by id), force `failed` / `failed` + `completedAt`, then run the
 * best-effort stop side effects outside the lock.
 */
export function recordBorderViolation(input: RecordBorderViolationInput): {
  record: DispatchRecord;
  violation: BorderViolation;
} {
  const now = input.now ?? (() => new Date());
  const locked = withFileLockSync(input.recordPath, () => {
    const existing = readRecord(input.recordPath);
    const at = input.violation.at.length > 0 ? input.violation.at : now().toISOString();
    const stamped: BorderViolation = {
      ...input.violation,
      at,
      recordPath: input.violation.recordPath ?? input.recordPath,
      failureExit: input.violation.failureExit ?? { ...FAILURE_EXIT_REF }
    };
    if (isCancelledRecord(existing)) {
      return { record: existing, violation: stamped };
    }
    const next: DispatchRecord = {
      ...existing,
      status: 'failed',
      outcome: 'failed',
      completedAt: existing.completedAt ?? at,
      borderViolations: appendViolation(existing.borderViolations, stamped)
    };
    writeAtomic(input.recordPath, next);
    return { record: next, violation: stamped };
  });
  if (!isCancelledRecord(locked.record)) {
    applyStopSideEffects({
      record: locked.record,
      recordPath: input.recordPath,
      ...(input.projectRoot !== undefined ? { projectRoot: input.projectRoot } : {})
    });
  }
  return locked;
}

/** Guard `markCompleted`: never overwrite a stopped/over-budget record as success. */
export function applyCompletionBorderGuard(
  existing: DispatchRecord,
  request: {
    readonly status: DispatchRecordStatus;
    readonly outcome: DispatchOutcome;
    readonly artifactPaths?: readonly string[];
  },
  at: string,
  recordPath: string
): DispatchRecord {
  const base: DispatchRecord = {
    ...existing,
    completedAt: at,
    outcome: request.outcome,
    status: request.status,
    artifactPaths: request.artifactPaths ?? existing.artifactPaths
  };
  if (hasBorderViolations(existing)) {
    return {
      ...base,
      status: 'failed',
      outcome: 'failed',
      completedAt: existing.completedAt ?? at
    };
  }
  if (existing.borders === undefined) return base;
  const evaluation = evaluateBorders({
    role: existing.role,
    borders: existing.borders,
    observedSteps: existing.observedSteps ?? 0,
    observedCostUsd: readObservedCostUsd(existing)
  });
  if (!evaluation.violated || evaluation.border === null) return base;
  const violation = makeViolation({
    role: existing.role,
    evaluation,
    border: evaluation.border,
    at,
    recordPath,
    evidence: 'completion'
  });
  return {
    ...base,
    status: 'failed',
    outcome: 'failed',
    completedAt: existing.completedAt ?? at,
    borderViolations: appendViolation(existing.borderViolations, violation)
  };
}

/** Throw `BORDER_STOPPED` when a record already carries a violation trace. */
export function assertNotBorderStopped(existing: DispatchRecord, recordPath: string): void {
  if (hasBorderViolations(existing)) throw borderStoppedError(recordPath);
}

export {
  applyStopSideEffects,
  terminateDetachedChild,
  type TerminateDetachedInput
} from './borders-stop-side-effects.js';
