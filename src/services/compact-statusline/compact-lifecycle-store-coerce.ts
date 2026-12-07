/**
 * Stage enum + record builders for the compact-lifecycle store.
 *
 * Extracted from `compact-lifecycle-store.ts` to keep that module under the
 * 300-line cap; validation order and returned key order are unchanged.
 */
import type { CompactLifecycleRecord, CompactLifecycleStage } from './compact-lifecycle-types.js';

export const ALL_STAGES: ReadonlyArray<CompactLifecycleStage> = [
  'queued',
  'preparing',
  'compacting',
  'armed',
  'verifying',
  'completed',
  'failed'
];

export function isStage(v: unknown): v is CompactLifecycleStage {
  return typeof v === 'string' && (ALL_STAGES as ReadonlyArray<string>).includes(v);
}

export function buildFailedRecord(
  raw: Record<string, unknown>,
  stage: 'failed'
): CompactLifecycleRecord {
  const failedAt = raw['failedAt'];
  if (!isStage(failedAt) || failedAt === 'failed' || failedAt === 'completed') {
    throw new Error(
      `compact-lifecycle: failedAt must be one of the active stages (got ${JSON.stringify(failedAt)})`
    );
  }
  const errorSummary = raw['errorSummary'];
  if (errorSummary !== undefined && typeof errorSummary !== 'string') {
    throw new Error(
      `compact-lifecycle: errorSummary must be a string when provided (got ${JSON.stringify(errorSummary)})`
    );
  }
  return {
    schemaVersion: 1,
    runId: raw['runId'] as string,
    stage,
    updatedAt: raw['updatedAt'] as string,
    triggerRatio: raw['triggerRatio'] as number,
    redLine: raw['redLine'] as boolean,
    failedAt: failedAt,
    ...(raw['afterRatio'] !== undefined ? { afterRatio: raw['afterRatio'] as number } : {}),
    ...(errorSummary !== undefined ? { errorSummary: errorSummary } : {})
  };
}

export function buildCompletedRecord(
  raw: Record<string, unknown>,
  stage: Exclude<CompactLifecycleStage, 'failed'>
): CompactLifecycleRecord {
  // Non-failed records must NOT carry a failedAt or errorSummary.
  if (raw['failedAt'] !== undefined) {
    throw new Error('compact-lifecycle: failedAt is only allowed when stage="failed"');
  }
  if (raw['errorSummary'] !== undefined) {
    throw new Error('compact-lifecycle: errorSummary is only allowed when stage="failed"');
  }
  return {
    schemaVersion: 1,
    runId: raw['runId'] as string,
    stage,
    updatedAt: raw['updatedAt'] as string,
    triggerRatio: raw['triggerRatio'] as number,
    redLine: raw['redLine'] as boolean,
    ...(raw['afterRatio'] !== undefined ? { afterRatio: raw['afterRatio'] as number } : {})
  };
}
