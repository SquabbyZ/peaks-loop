/**
 * Dispatch-record lifecycle transitions: completion, dispose, stage promotion.
 *
 * Split out of `dispatch-record-writer.ts`. Each transition is a file-locked
 * read-modify-write, and completion also schedules the graph-envelope
 * transition, drops the active-dispatch hint, and releases any worktree lease.
 * The side effects are best-effort; the record write is the source of truth.
 */
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { unregisterActiveDispatch } from './active-dispatch-index.js';
import { writeAtomic } from './dispatch-record-atomic-write.js';
import { tryAutoReleaseLease } from './dispatch-record-lease.js';
import { readRecord } from './dispatch-record-read.js';
import { applyCompletionBorderGuard, assertNotBorderStopped } from './borders-enforcement.js';
import { isCancelledRecord } from './cancel-guard.js';
import { isStageLabel, type StageLabel } from './stage-enum.js';
import { withCompletionObservability } from './dispatch-record-observability.js';
import type { DispatchRecord, LifecycleInput } from './dispatch-record-types.js';

/** Mark a record as completed (success / failed / cancelled / no-execution). */
export function markCompleted(input: LifecycleInput): { record: DispatchRecord } {
  // heartbeat arriving just before markCompleted is preserved in the
  // final record.
  const result = withFileLockSync(input.recordPath, () => {
    const existing = readRecord(input.recordPath);
    if (isCancelledRecord(existing)) {
      return { record: existing, skipped: true };
    }
    const at = (input.now ?? (() => new Date()))().toISOString();
    const guarded = applyCompletionBorderGuard(
      existing,
      {
        status: input.status,
        outcome: input.outcome,
        ...(input.artifactPaths !== undefined ? { artifactPaths: input.artifactPaths } : {})
      },
      at,
      input.recordPath
    );
    const next = withCompletionObservability(guarded, input.tokenUsage);
    writeAtomic(input.recordPath, next);
    return { record: next, skipped: false };
  });
  const record = result.record;
  if (result.skipped) return { record };
  // Slice 4.0.8 RD §4 D4c: after validating the artifact/envelope
  // association with `dispatchRef`, automatically transition the
  // bound graph node to `envelope-received` with
  // `ackStatus=pending`. This is the auto-transition the parent
  // ack protocol relies on — the canonical dispatch chain is
  // `prepare -> dispatched -> running -> envelope-received -> consumed-by-parent`.
  // The transition runs through `workflow-node-lifecycle.writeEnvelope`
  // so the same typed error contract (PEAKS_ENVELOPE_GRAPH_MISMATCH,
  // PEAKS_GRAPH_REF_BROKEN, etc.) is reused. Failures are swallowed
  // (best-effort; the dispatch record itself is the source of truth
  // and the transition is observable through the graph store).
  if (hasGraphBinding(record)) {
    scheduleGraphEnvelopeTransition(input, record);
  }
  // index. Best-effort (the on-disk record is the source of truth);
  // we only attempt the update when the trusted projectRoot is
  // available so a malicious recordPath cannot redirect the index
  // write (audit-3rd #1 anti-pattern).
  const hasTrustedProjectRoot = hasProjectRoot(input);
  if (hasTrustedProjectRoot) {
    unregisterRecordFromIndex(input, record);
  }
  // lease release. The terminal status (done/failed/cancelled/
  // no-execution) means the sub-agent is no longer using the
  // worktree; auto-release closes the loop. The release is detached
  // and best-effort; a crash here cannot roll back the markCompleted
  // write (we already returned from the lock). The next gc pass is
  // the safety net.
  if (record.leaseId !== null && hasTrustedProjectRoot) {
    releaseLeaseForRecord(input, record);
  }
  return result;
}

function hasGraphBinding(record: DispatchRecord): boolean {
  return record.workflowId !== null && record.graphNodeId !== null && record.graphRef !== null;
}

function hasProjectRoot(input: LifecycleInput): boolean {
  return typeof input.projectRoot === 'string' && input.projectRoot.length > 0;
}

function unregisterRecordFromIndex(input: LifecycleInput, record: DispatchRecord): void {
  try {
    unregisterActiveDispatch({
      projectRoot: input.projectRoot as string,
      sessionId: record.sessionId,
      recordPath: input.recordPath,
      status: record.status
    });
  } catch (error: unknown) {
    /* best-effort */
    void error;
  }
}

function releaseLeaseForRecord(input: LifecycleInput, record: DispatchRecord): void {
  try {
    tryAutoReleaseLease({
      projectRoot: input.projectRoot as string,
      sessionId: record.sessionId,
      leaseId: record.leaseId as string
    });
  } catch (error: unknown) {
    // best-effort; release is async anyway
    /* swallow */
    void error;
  }
}

/**
 * Schedule a detached graph-envelope transition for a completed dispatch.
 * PRD-002b slice 6: extracted from `markCompleted` to keep that function
 * under the `max-lines-per-function: 50` ESLint ceiling. Behavior is
 * byte-identical to the previous inline block:
 *   - skip when graph binding fields are all non-null on the record;
 *   - dynamic ESM import the lifecycle + store modules (not on hot path);
 *   - best-effort; failures swallowed so the dispatch record write is
 *     load-bearing and the next CLI call can observe the transition.
 */
function scheduleGraphEnvelopeTransition(input: LifecycleInput, record: DispatchRecord): void {
  try {
    // Lazy ESM dynamic import: the graph lifecycle service is not
    // on the dispatch hot path; it would be wasteful to import it
    // for non-graph-bound dispatches. ESM dynamic import returns
    // a promise; we do not await (best-effort) — the dispatch
    // record write is the load-bearing artifact, and the graph
    // node transition is observable to the next CLI call.
    void (async () => {
      try {
        const lifecycleMod = await import('../workflow/workflow-node-lifecycle.js');
        const storeMod = await import('../workflow/workflow-graph-store.js');
        const projectRoot = input.projectRoot ?? '';
        const graphRef = record.graphRef ?? '';
        const workflowId = record.workflowId ?? '';
        let sessionRoot: string | null = null;
        try {
          sessionRoot = storeMod.graphPathFor({
            projectRoot,
            sessionId: record.sessionId,
            graphRef,
            workflowId
          });
        } catch {
          sessionRoot = null;
        }
        if (sessionRoot === null) return;
        const graph = storeMod.readGraph({
          projectRoot,
          sessionId: record.sessionId,
          graphRef,
          workflowId
        });
        const node = graph.nodes.find((n) => n.id === record.graphNodeId);
        if (node === undefined) return;
        // Use the dispatch record's path as the dispatchRef. The
        // record itself is the load-bearing artifact; the
        // graph-node transition is a derived side-effect.
        const dispatchRef = input.recordPath;
        lifecycleMod.writeEnvelope({
          graphNode: node,
          dispatchRef,
          envelopeDispatchRef: dispatchRef
        });
      } catch (error: unknown) {
        void error; // best-effort graph transition
      }
    })();
  } catch (error: unknown) {
    void error; // best-effort
  }
}

/** Mark a record as disposed (reducer ran). */
export function markDisposed(
  recordPath: string,
  now: () => Date = () => new Date()
): { record: DispatchRecord } {
  // Lock + re-read (see markCompleted).
  return withFileLockSync(recordPath, () => {
    const existing = readRecord(recordPath);
    if (isCancelledRecord(existing)) return { record: existing };
    const next: DispatchRecord = {
      ...existing,
      disposed: true,
      disposedAt: now().toISOString()
    };
    writeAtomic(recordPath, next);
    return { record: next };
  });
}

/**
 * the record's `stage` field. Rejects unknown values with
 * `INVALID_STAGE`; the LLM-side runner surfaces the error so the
 * sub-agent can pick from the bounded enum in ./stage-enum.ts.
 *
 * Atomic via the same `withFileLockSync` lock as `appendHeartbeat` /
 * `markCompleted`. `null` is a valid argument ("clear the stage")
 * but unknown strings are not.
 */
export function setStage(input: {
  recordPath: string;
  stage: StageLabel | null;
  now?: () => Date;
}): { record: DispatchRecord } {
  if (input.stage !== null && !isStageLabel(input.stage)) {
    const err = new Error(
      `stage must be one of the bounded stage labels (got: ${JSON.stringify(input.stage)})`
    ) as Error & { code: string };
    err.code = 'INVALID_STAGE';
    throw err;
  }
  return withFileLockSync(input.recordPath, () => {
    const existing = readRecord(input.recordPath);
    if (isCancelledRecord(existing)) return { record: existing };
    assertNotBorderStopped(existing, input.recordPath);
    const next: DispatchRecord = {
      ...existing,
      stage: input.stage
    };
    writeAtomic(input.recordPath, next);
    return { record: next };
  });
}
