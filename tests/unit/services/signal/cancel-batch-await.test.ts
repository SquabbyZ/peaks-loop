// tests/unit/services/signal/cancel-batch-await.test.ts
//
// Parallel batch cancellation: every in-flight record of one batchId becomes
// cancelled within the budget, already-terminal records keep their bytes, the
// await waiter ends on its first observation and reports the cancelled count.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts).
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (assertions use structured data, not user-facing text).

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  appendHeartbeat,
  markCompleted,
  readActiveDispatchIndex,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import { awaitBatch } from '../../../../src/services/dispatch/await-batch.js';
import { summarizeBatchResults } from '../../../../src/cli/commands/sub-agent-shared.js';
import type { SubAgentBatchResult } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/signal/cancel-batch-await.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the cancel result and await summary are structured data' }]
);

const CANCEL_TIME_BUDGET_MS = 2_000;
const SID = 'sid-cancel-batch';
const BATCH = 'batch-cancel-parallel';
const OTHER_BATCH = 'batch-cancel-other';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TBEAT = (): Date => new Date('2026-12-19T08:01:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-batch-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeRecord(requestId: string, batchId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `batch ${requestId}`,
    toolCall: TOOL_CALL,
    batchId,
    now: T0
  }).path;
}

describe('behavior — cancelling one parallel batch', () => {
  it('when a batch is cancelled, should cancel every in-flight record and leave terminal and other-batch bytes unchanged', () => {
    // given: two in-flight and one done record in the batch plus one in-flight record in another batch
    // when:  cancel runs filtered by batchId
    // then:  both in-flight records become cancelled, the other three files keep their bytes
    const queued = writeRecord('rid-b1', BATCH);
    const running = writeRecord('rid-b2', BATCH);
    appendHeartbeat({ recordPath: running, status: 'running', progress: 40, now: TBEAT });
    const done = writeRecord('rid-b3', BATCH);
    markCompleted({
      recordPath: done,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: TBEAT
    });
    const other = writeRecord('rid-other', OTHER_BATCH);
    const doneBytes = sha(done);
    const otherBytes = sha(other);
    const indexBefore = Object.keys(readActiveDispatchIndex(ws.path, SID));
    expect(indexBefore).toContain(queued);
    expect(indexBefore).toContain(running);
    const startedAt = Date.now();
    const result = cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(result.cancelled).toBe(2);
    expect(result.scanned).toBe(4);
    expect(result.paths).toHaveLength(2);
    for (const path of [queued, running]) {
      const record = readRecord(path);
      expect(record.status).toBe('cancelled');
      expect(record.outcome).toBe('cancelled');
      expect(record.disposed).toBe(true);
      expect(record.completedAt).toBe(TCANCEL().toISOString());
      expect(record.disposedAt).toBe(TCANCEL().toISOString());
      expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
    }
    expect(sha(done)).toBe(doneBytes);
    expect(sha(other)).toBe(otherBytes);
    expect(readRecord(done).status).toBe('done');
    expect(readRecord(other).status).toBe('queued');
    const again = cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
    expect(again.cancelled).toBe(0);
    expect(again.scanned).toBe(4);
    expect(again.paths).toEqual([]);
  });
});

describe('behavior — await waiter after batch cancel', () => {
  it('when awaitBatch observes the cancelled batch, should finish on the first pass and report cancelled counts', async () => {
    // given: a done record and two in-flight records that are cancelled before await starts
    // when:  awaitBatch polls once with an immediate-schedule seam and a throwing sleep
    // then:  it completes without sleeping and reports one done plus two cancelled
    const done = writeRecord('rid-w1', BATCH);
    markCompleted({
      recordPath: done,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: TBEAT
    });
    const first = writeRecord('rid-w2', BATCH);
    const second = writeRecord('rid-w3', BATCH);
    cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
    const startedAt = Date.now();
    const awaited = await awaitBatch(3, [done, first, second], 1_000, {
      defaultTimeoutMs: 1_000,
      now: () => 1_000,
      schedule: () => {
        throw new Error('awaitBatch must not sleep once every record is terminal');
      }
    });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(awaited.outcome).toBe('completed');
    expect(awaited.results.map((r) => r.status)).toEqual(['done', 'cancelled', 'cancelled']);
    const summary = summarizeBatchResults(awaited.results as readonly SubAgentBatchResult[]);
    expect(summary).toEqual({ total: 3, done: 1, failed: 0, cancelled: 2, timeout: 0 });
  });
});
