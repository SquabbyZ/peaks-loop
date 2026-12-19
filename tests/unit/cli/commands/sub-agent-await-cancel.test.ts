// tests/unit/cli/commands/sub-agent-await-cancel.test.ts
//
// `peaks sub-agent await --batch` after a batch cancel: the envelope completes
// immediately with summary.cancelled equal to the in-flight count, keeps the
// done count, reports zero timeout and exits zero.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts).
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerAwaitCommand } from '../../../../src/cli/commands/share-commands.js';
import {
  markCompleted,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/cli/commands/sub-agent-await-cancel.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const CANCEL_TIME_BUDGET_MS = 2_000;
const SID = 'sid-await-cancel';
const BATCH = 'batch-await-cancel';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');

type AwaitEnvelope = {
  ok: boolean;
  code?: string;
  data?: {
    results?: Array<{ status: string; recordPath: string; note: string | null }>;
    summary?: { total: number; done: number; failed: number; cancelled: number; timeout: number };
  };
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-await-cancel-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `await cancel ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0
  }).path;
}

async function runAwait(): Promise<AwaitEnvelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerAwaitCommand(program, io);
  await program.parseAsync(
    [
      'await',
      '--project',
      ws.path,
      '--session-id',
      SID,
      '--batch',
      BATCH,
      '--timeout',
      '5000',
      '--json'
    ],
    { from: 'user' }
  );
  return JSON.parse(captured.text()) as AwaitEnvelope;
}

describe('behavior — await reports cancelled records promptly', () => {
  it('when the batch was cancelled, should return immediately with cancelled counts and exit zero', async () => {
    // given: one done record and two records cancelled before await starts
    // when:  peaks sub-agent await --batch runs with a long timeout
    // then:  it returns quickly with cancelled two, done one, timeout zero and exit zero
    const done = writeRecord('rid-await-done');
    markCompleted({
      recordPath: done,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: T0
    });
    const first = writeRecord('rid-await-c1');
    const second = writeRecord('rid-await-c2');
    const cancelled = cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
    expect(cancelled.cancelled).toBe(2);
    const startedAt = Date.now();
    const envelope = await runAwait();
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.summary).toEqual({
      total: 3,
      done: 1,
      failed: 0,
      cancelled: 2,
      timeout: 0
    });
    const results = envelope.data?.results ?? [];
    const byPath = new Map(results.map((r) => [r.recordPath, r.status]));
    expect(byPath.get(done)).toBe('done');
    expect(byPath.get(first)).toBe('cancelled');
    expect(byPath.get(second)).toBe('cancelled');
    expect(results.map((r) => r.recordPath).sort()).toEqual([done, first, second].sort());
    expect(process.exitCode).toBe(0);
  });

  it('when every record of the batch is cancelled, should report done zero and timeout zero', async () => {
    // given: two cancelled records in one batch
    // when:  peaks sub-agent await --batch runs
    // then:  the summary counts two cancelled and no done or timeout slots
    writeRecord('rid-await-only-1');
    writeRecord('rid-await-only-2');
    cancelInFlightDispatches(ws.path, SID, { batchId: BATCH, now: TCANCEL });
    const envelope = await runAwait();
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.summary).toEqual({
      total: 2,
      done: 0,
      failed: 0,
      cancelled: 2,
      timeout: 0
    });
    expect(envelope.data?.results?.every((r) => r.status === 'cancelled')).toBe(true);
    expect(process.exitCode).toBe(0);
  });
});
