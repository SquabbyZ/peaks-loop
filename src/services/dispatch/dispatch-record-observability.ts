/**
 * Dispatch-observability fields added by slice v0.5: the handoff metadata a
 * `--from-handoff` dispatch carried, the duration derived at finalize, and the
 * observed token counts `finalize` writes onto an in-process record.
 */
import type { DispatchRecord } from './dispatch-record-types.js';

/** Handoff prompt metadata persisted on a dispatch record. */
export interface DispatchHandoffMeta {
  readonly path: string;
  readonly bytes: number;
  readonly sections: readonly string[];
}

/** Observed token counts reported by `finalize --prompt-tokens/--completion-tokens`. */
export interface CompletionTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

/** Parse handoff metadata from input or disk; anything malformed reads as null. */
export function parseHandoffField(value: unknown): DispatchHandoffMeta | null {
  if (typeof value !== 'object' || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.path !== 'string' || obj.path.length === 0) return null;
  if (typeof obj.bytes !== 'number' || !Number.isFinite(obj.bytes) || obj.bytes < 0) return null;
  if (!Array.isArray(obj.sections)) return null;
  return {
    path: obj.path,
    bytes: obj.bytes,
    sections: obj.sections.filter((s): s is string => typeof s === 'string')
  };
}

/** A duration is a non-negative integer of milliseconds, or null when unreadable. */
export function parseDurationMsField(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Derive `completedAt - createdAt` in non-negative integer ms; null when unreadable. */
export function deriveDurationMs(createdAt: string, completedAt: string | null): number | null {
  if (completedAt === null) return null;
  const start = Date.parse(createdAt);
  const end = Date.parse(completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round(end - start));
}

/** Merge observed token counts onto existing usage, preserving any recorded cost. */
export function mergeTokenUsage(
  existing: DispatchRecord['tokenUsage'],
  observed: CompletionTokenUsage
): NonNullable<DispatchRecord['tokenUsage']> {
  return {
    promptTokens: observed.promptTokens,
    completionTokens: observed.completionTokens,
    ...(existing?.totalCostUsd !== undefined ? { totalCostUsd: existing.totalCostUsd } : {})
  };
}

/** Stamp the derived duration and any reported token usage on a completed record. */
export function withCompletionObservability(
  record: DispatchRecord,
  tokenUsage?: CompletionTokenUsage
): DispatchRecord {
  return {
    ...record,
    durationMs: deriveDurationMs(record.createdAt, record.completedAt),
    ...(tokenUsage !== undefined
      ? { tokenUsage: mergeTokenUsage(record.tokenUsage, tokenUsage) }
      : {})
  };
}
