/**
 * Field builders for the initial dispatch record.
 *
 * Extracted from `dispatch-record-writer.ts` to keep that module under the
 * 300-line cap; the emitted keys and the order they are spread in are
 * unchanged.
 */
import type { DispatchRecord, WriteInitialDispatchInput } from './dispatch-record-types.js';
import { parseHandoffField } from './dispatch-record-observability.js';

export type InitialRecord = Omit<DispatchRecord, 'auditPlan'>;

export function buildIsolationFields(
  input: WriteInitialDispatchInput
): Pick<InitialRecord, 'leaseId' | 'isolationStartedAt' | 'serviceKill' | 'mergeBackAttempts'> {
  // dispatch was issued with --isolation worktree, persist the
  // lease id so the finalize-time release hook in markCompleted
  // can fire. Validation is the same 16-hex regex the gate uses
  // (gate-commands.ts), so an attacker-controlled toolCall.env
  // cannot inject a non-hex value and get the release path to
  // misfire.
  const leaseId =
    typeof input.leaseId === 'string' && /^[a-f0-9]{16}$/.test(input.leaseId)
      ? input.leaseId
      : null;
  // ISO timestamp when the isolation mode was set up. Default
  // null when the dispatch did not request isolation. We do
  // NOT validate the format — the writer is the source of
  // truth here, and any ISO 8601 string Date.parse() can
  // handle is acceptable for the dashboard.
  const isolationStartedAt =
    typeof input.isolationStartedAt === 'string' && input.isolationStartedAt.length > 0
      ? input.isolationStartedAt
      : null;
  // New records start with empty serviceKill and zero attempts;
  // the merge-back-runner (Task 9) populates them in place.
  return {
    leaseId,
    isolationStartedAt,
    serviceKill: [],
    mergeBackAttempts: 0
  };
}

function resolveVendor(
  vendor: WriteInitialDispatchInput['vendor']
): 'claude' | 'codex' | 'copilot' | null {
  return vendor === 'claude' || vendor === 'codex' || vendor === 'copilot' ? vendor : null;
}

export function buildBindingFields(
  input: WriteInitialDispatchInput
): Pick<InitialRecord, 'workflowId' | 'graphNodeId' | 'graphRef' | 'mode' | 'vendor'> {
  // Slice 4.0.8: workflow graph binding (RD §4 D4c). Defaults to
  // `null` for legacy / ad-hoc dispatches that do not bind a graph
  // node; v4.0.0 schema is structural (required field), so a `null`
  // is the explicit "no binding" state.
  return {
    workflowId:
      typeof input.workflowId === 'string' && /^[a-zA-Z0-9._-]{1,200}$/.test(input.workflowId)
        ? input.workflowId
        : null,
    graphNodeId:
      typeof input.graphNodeId === 'string' && /^[a-zA-Z0-9._-]{1,200}$/.test(input.graphNodeId)
        ? input.graphNodeId
        : null,
    graphRef:
      typeof input.graphRef === 'string' && input.graphRef.length > 0 ? input.graphRef : null,
    // Phase A Task 8: detached sub-agent mode (default in-process).
    mode: input.mode === 'detached' ? 'detached' : 'in-process',
    vendor: resolveVendor(input.vendor)
  };
}

export function buildBorderFields(
  input: WriteInitialDispatchInput
): Pick<InitialRecord, 'borders'> {
  return input.borders !== undefined ? { borders: input.borders } : {};
}

export function buildObservabilityFields(
  input: WriteInitialDispatchInput
): Pick<InitialRecord, 'handoff' | 'durationMs'> {
  return { handoff: parseHandoffField(input.handoff), durationMs: null };
}

export function buildTelemetryFields(
  input: WriteInitialDispatchInput
): Pick<InitialRecord, 'autoCompactEvents' | 'tokenUsage'> {
  return {
    autoCompactEvents: Array.isArray(input.autoCompactEvents)
      ? input.autoCompactEvents.filter(
          (
            e
          ): e is {
            at: number;
            threshold: '0.85' | '0.95';
            tokensBefore: number;
            tokensAfter: number;
            scratchFile?: string;
          } =>
            typeof e?.at === 'number' &&
            (e?.threshold === '0.85' || e?.threshold === '0.95') &&
            typeof e?.tokensBefore === 'number' &&
            typeof e?.tokensAfter === 'number'
        )
      : [],
    tokenUsage:
      typeof input.tokenUsage === 'object' &&
      input.tokenUsage !== null &&
      typeof input.tokenUsage.promptTokens === 'number' &&
      typeof input.tokenUsage.completionTokens === 'number'
        ? {
            promptTokens: input.tokenUsage.promptTokens,
            completionTokens: input.tokenUsage.completionTokens,
            ...(typeof input.tokenUsage.totalCostUsd === 'number'
              ? { totalCostUsd: input.tokenUsage.totalCostUsd }
              : {})
          }
        : null
  };
}
