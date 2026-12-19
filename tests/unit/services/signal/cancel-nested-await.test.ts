// tests/unit/services/signal/cancel-nested-await.test.ts
//
// Nested cancellation: a DAG leaf that waits on a dispatch record through
// awaitBatch reacts to the orchestrator's abort signal, cancels the record via
// the real cancel service, and ends its wait on the cancelled record.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts).
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (structured results only).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  runLayeredDag,
  type DagRunResult,
  type DispatchSpec,
  type SliceOutcome
} from '../../../../src/services/code/dag-orchestrator.js';
import type { DagRunContext } from '../../../../src/services/code/dag-orchestrator-types.js';
import type { SliceDag } from '../../../../src/services/dispatch/slice-dag.js';
import type { SliceContract } from '../../../../src/services/dispatch/contract-store.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import { awaitBatch } from '../../../../src/services/dispatch/await-batch.js';
import { summarizeBatchResults } from '../../../../src/cli/commands/sub-agent-shared.js';
import type { SubAgentBatchResult } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/signal/cancel-nested-await.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the assertion target is a structured summary' }]
);

const CANCEL_TIME_BUDGET_MS = 2_000;
const SID = 'sid-cancel-nested';
const BATCH = 'batch-cancel-nested';
const RID = 'rid-cancel-nested';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-nested-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function twoLeafDag(): SliceDag {
  return {
    nodes: [
      { id: 'L1', role: 'rd' },
      { id: 'L2', role: 'qa' }
    ],
    edges: []
  };
}

function contractOf(sliceId: string): SliceContract {
  return {
    sliceId,
    sessionId: SID,
    completedAt: T0().toISOString(),
    exports: [],
    types: [],
    publicSignatures: [],
    contractHash: `hash-${sliceId}`
  };
}

describe('behavior — DAG leaf awaiting a dispatch record', () => {
  it('when a sibling fails and the awaiting leaf cancels its record, should end the wait and report cancelled', async () => {
    // given: a two-leaf DAG where L2 awaits a dispatch record and L1 fails immediately
    // when:  runLayeredDag aborts the level and L2 cancels its record on the abort callback
    // then:  the await ends on the cancelled record and the DAG reports L2 cancelled with no contract
    const { path: recordPath } = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: RID,
      role: 'qa',
      prompt: 'nested wait',
      toolCall: TOOL_CALL,
      batchId: BATCH,
      now: T0
    });
    let settleWait: () => void = () => undefined;
    const waitDone = new Promise<void>((resolve) => {
      settleWait = resolve;
    });
    let awaitedOutcome: string | undefined;
    let awaitedSummary: ReturnType<typeof summarizeBatchResults> | undefined;
    const written: string[] = [];
    const runner = async (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
      if (spec.sliceId === 'L1') return { status: 'failed', reason: 'boom' };
      context.signal.addEventListener('abort', () => {
        cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
        void awaitBatch(1, [recordPath], 1_000, {
          defaultTimeoutMs: 1_000,
          now: () => 1_000,
          schedule: () => {
            throw new Error('awaitBatch must not sleep for a cancelled record');
          }
        }).then((awaited) => {
          awaitedOutcome = awaited.outcome;
          awaitedSummary = summarizeBatchResults(awaited.results as readonly SubAgentBatchResult[]);
          settleWait();
        });
      });
      await waitDone;
      return { status: 'cancelled' };
    };
    const startedAt = Date.now();
    const result: DagRunResult = await runLayeredDag(twoLeafDag(), {
      projectRoot: ws.path,
      sessionId: SID,
      timeoutMs: 100,
      runSlice: runner,
      writeContractFn: (sliceId) => {
        written.push(sliceId);
        return contractOf(sliceId);
      }
    });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(result.failed).toEqual([{ sliceId: 'L1', reason: 'boom' }]);
    expect(result.cancelled).toEqual(['L2']);
    expect(result.completed).toEqual([]);
    expect(written).toEqual([]);
    expect(awaitedOutcome).toBe('completed');
    expect(awaitedSummary).toEqual({ total: 1, done: 0, failed: 0, cancelled: 1, timeout: 0 });
    const record = readRecord(recordPath);
    expect(record.status).toBe('cancelled');
    expect(record.outcome).toBe('cancelled');
    expect(record.disposed).toBe(true);
  });
});
