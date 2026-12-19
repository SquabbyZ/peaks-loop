// tests/unit/services/signal/cancel-late-writes.test.ts
//
// Late-write guards after a dispatch record is cancelled: heartbeat (direct and
// CLI), markCompleted, recordBorderViolation, the tool-face gate and finalize.
//
// Dimensions covered: behavior, integration, a11y, render.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerFinalizeCommand } from '../../../../src/cli/commands/share-commands.js';
import { runHeartbeatAction } from '../../../../src/cli/commands/heartbeat-commands-action.js';
import {
  appendHeartbeat,
  markCompleted,
  readActiveDispatchIndex,
  readRecord,
  writeInitialDispatchRecord,
  type AppendHeartbeatInput,
  type DispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import { recordBorderViolation } from '../../../../src/services/dispatch/borders-enforcement.js';
import { buildBorderViolation } from '../../../../src/services/dispatch/borders-evaluator.js';
import { judgeDispatchLiveness } from '../../../../src/services/dispatch/dispatch-liveness.js';
import { handleToolFaceGate } from '../../../../src/services/hooks/tool-face-gate.js';
import { writeDispatchRecord } from '../../../../packages/peaks-loop-internal-runtime/src/dispatch.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from '../dispatch/_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/signal/cancel-late-writes.test.ts',
  ['behavior', 'integration', 'a11y', 'render'],
  []
);

const SID = 'sid-cancel-late';
const BATCH = 'batch-cancel-late';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');
const TLATE = (): Date => new Date('2026-12-19T08:06:00.000Z');

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-late-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeRecord(requestId: string, allowedTools?: readonly string[]): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `late-write ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0,
    borders:
      allowedTools === undefined
        ? makeBorders()
        : makeBorders({ allowedTools, source: 'role-registry' })
  }).path;
}

function cancelRecord(requestId: string): { path: string; record: DispatchRecord } {
  const path = writeRecord(requestId);
  const result = cancelInFlightDispatches(ws.path, SID, { requestId, now: TCANCEL });
  expect(result.cancelled).toBe(1);
  return { path, record: readRecord(path) };
}

function captureError(fn: () => unknown): Error & { code?: string } {
  try {
    fn();
  } catch (error) {
    return error as Error & { code?: string };
  }
  throw new Error('expected the call to throw');
}

function assertCancelledUntouched(path: string, before: string): void {
  expect(sha(path)).toBe(before);
  const record = readRecord(path);
  expect(record.status).toBe('cancelled');
  expect(record.outcome).toBe('cancelled');
  expect(record.disposed).toBe(true);
  expect(record.completedAt).toBe(TCANCEL().toISOString());
  expect(record.disposedAt).toBe(TCANCEL().toISOString());
}

describe('behavior — late heartbeat on a cancelled record', () => {
  it('when a late heartbeat arrives after cancel, should reject with RECORD_CANCELLED and keep bytes unchanged', () => {
    // given: a cancelled record with borders and a captured byte digest
    // when:  heartbeats arrive for every aggregate status plus over-budget usage
    // then:  each rejects with RECORD_CANCELLED and the record bytes stay identical
    const { path } = cancelRecord('rid-late-heartbeat');
    const before = sha(path);
    for (const status of ['running', 'queued', 'finalizing', 'stale', 'done', 'failed'] as const) {
      const input: AppendHeartbeatInput = {
        recordPath: path,
        status,
        progress: 50,
        now: TLATE,
        projectRoot: ws.path
      };
      const error = captureError(() => appendHeartbeat(input));
      expect(error.code).toBe('RECORD_CANCELLED');
    }
    const overBudget = captureError(() =>
      appendHeartbeat({
        recordPath: path,
        status: 'running',
        progress: 50,
        steps: 999,
        costUsd: 999,
        now: TLATE,
        projectRoot: ws.path
      })
    );
    expect(overBudget.code).toBe('RECORD_CANCELLED');
    assertCancelledUntouched(path, before);
    expect(readRecord(path).borderViolations).toBeUndefined();
    expect(judgeDispatchLiveness(readRecord(path), TLATE())).toMatchObject({ state: 'terminal' });
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
  });

  it('when the heartbeat CLI runs on a cancelled record, should fail with RECORD_CANCELLED and exit 1', async () => {
    // given: a cancelled record and a captured CLI IO pair
    // when:  the heartbeat action runs with --status running and --status done
    // then:  both envelopes fail with RECORD_CANCELLED and the bytes stay unchanged
    const { path } = cancelRecord('rid-late-cli');
    const before = sha(path);
    const first = makeCapturedIo();
    await runHeartbeatAction(first.io, {
      record: path,
      status: 'running',
      progress: '50',
      project: ws.path,
      json: true
    });
    const running = JSON.parse(first.captured.text()) as { ok: boolean; code?: string };
    expect(running.ok).toBe(false);
    expect(running.code).toBe('RECORD_CANCELLED');
    expect(process.exitCode).toBe(1);
    const second = makeCapturedIo();
    await runHeartbeatAction(second.io, {
      record: path,
      status: 'done',
      progress: '100',
      project: ws.path,
      json: true
    });
    const done = JSON.parse(second.captured.text()) as { ok: boolean; code?: string };
    expect(done.ok).toBe(false);
    expect(done.code).toBe('RECORD_CANCELLED');
    expect(process.exitCode).toBe(1);
    assertCancelledUntouched(path, before);
    expect(readRecord(path).borderViolations).toBeUndefined();
  });
});

describe('behavior — late completion and border writes on a cancelled record', () => {
  it('when markCompleted arrives after cancel, should keep the cancelled record unchanged', () => {
    // given: a cancelled record and its captured byte digest
    // when:  markCompleted is called with done, failed and no-execution outcomes
    // then:  every call returns the cancelled record and the bytes stay identical
    const { path } = cancelRecord('rid-late-complete');
    const before = sha(path);
    const requests = [
      { status: 'done' as const, outcome: 'success' as const },
      { status: 'failed' as const, outcome: 'failed' as const },
      { status: 'no-execution' as const, outcome: 'no-execution' as const }
    ];
    for (const request of requests) {
      const result = markCompleted({
        recordPath: path,
        status: request.status,
        outcome: request.outcome,
        projectRoot: ws.path,
        now: TLATE
      });
      expect(result.record.status).toBe('cancelled');
      expect(result.record.outcome).toBe('cancelled');
      assertCancelledUntouched(path, before);
    }
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
  });

  it('when recordBorderViolation arrives after cancel, should keep the cancelled record unchanged', () => {
    // given: a cancelled record and a stamped border violation
    // when:  recordBorderViolation runs against the cancelled record
    // then:  the record stays cancelled with unchanged bytes and no violation trace
    const { path } = cancelRecord('rid-late-border');
    const before = sha(path);
    const violation = {
      ...buildBorderViolation('tool-face', 'rd', ['read'], 'write', 'late face violation'),
      evidence: 'tool:Write'
    };
    const result = recordBorderViolation({
      recordPath: path,
      violation,
      projectRoot: ws.path,
      now: TLATE
    });
    expect(result.record.status).toBe('cancelled');
    expect(result.violation.evidence).toBe('tool:Write');
    assertCancelledUntouched(path, before);
    expect(readRecord(path).borderViolations).toBeUndefined();
  });
});

describe('behavior — tool-face gate on a cancelled record', () => {
  it('when the tool-face gate sees a cancelled record, should deny in-face and out-of-face tools', () => {
    // given: a cancelled record whose face allows only read
    // when:  the gate evaluates Read and Write through the payload path
    // then:  both are denied with the cancelled reason and the record bytes stay unchanged
    const path = writeRecord('rid-late-gate', ['read']);
    expect(
      cancelInFlightDispatches(ws.path, SID, { requestId: 'rid-late-gate', now: TCANCEL }).cancelled
    ).toBe(1);
    const before = sha(path);
    for (const tool of ['Read', 'Write']) {
      const result = handleToolFaceGate(ws.path, tool, { dispatchRecordPath: path }, {});
      expect(result.handled).toBe(true);
      if (result.handled) {
        expect(result.decision).toBe('deny');
        expect(result.reason).toContain('cancelled');
      }
    }
    assertCancelledUntouched(path, before);
    expect(readRecord(path).borderViolations).toBeUndefined();
  });

  it('when the tool-face gate sees a live record, should still allow an in-face tool', () => {
    // given: a live queued record whose face allows only read
    // when:  the gate evaluates Read through the payload path
    // then:  the gate does not handle it and the record stays queued
    const path = writeRecord('rid-live-gate', ['read']);
    const result = handleToolFaceGate(ws.path, 'Read', { dispatchRecordPath: path }, {});
    expect(result.handled).toBe(false);
    expect(readRecord(path).status).toBe('queued');
  });
});

describe('integration — finalize after cancel', () => {
  it('when finalize targets a cancelled record, should skip it and keep bytes unchanged', async () => {
    // given: a cancelled record and a registered finalize command
    // when:  finalize --request-id --outcome done runs against it
    // then:  the record is skipped, stays cancelled and its bytes are unchanged
    const { path } = cancelRecord('rid-late-finalize');
    const before = sha(path);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerFinalizeCommand(program, io);
    await program.parseAsync(
      [
        'finalize',
        '--project',
        ws.path,
        '--session-id',
        SID,
        '--request-id',
        'rid-late-finalize',
        '--outcome',
        'done',
        '--json'
      ],
      { from: 'user' }
    );
    await vi.waitFor(() => {
      if (captured.stdout.length === 0) throw new Error('finalize printed no envelope yet');
    });
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { finalized: unknown[]; skipped: Array<{ recordPath: string; reason: string }> };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.finalized).toEqual([]);
    expect(envelope.data.skipped).toEqual([{ recordPath: path, reason: 'status is cancelled' }]);
    expect(process.exitCode).toBe(0);
    assertCancelledUntouched(path, before);
  });
});

describe('integration — detached writer after cancel', () => {
  it('when the detached writer runs after cancel, should keep the cancelled record unchanged', () => {
    // given: a cancelled detached record and a writer payload naming the same record path
    // when:  writeDispatchRecord runs with a running payload and then a spawn-error payload
    // then:  the record stays cancelled with identical bytes after both calls
    const path = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-late-writer',
      role: 'rd',
      prompt: 'detached late write',
      toolCall: TOOL_CALL,
      batchId: BATCH,
      now: T0,
      mode: 'detached',
      vendor: 'claude'
    }).path;
    const cancelled = cancelInFlightDispatches(ws.path, SID, {
      requestId: 'rid-late-writer',
      now: TCANCEL,
      kill: () => undefined,
      verifyPid: () => true
    });
    expect(cancelled.cancelled).toBe(1);
    const before = sha(path);
    const input = {
      sid: SID,
      rid: 'rid-late-writer',
      role: 'rd' as const,
      vendor: 'claude' as const,
      userTask: 'late detached write',
      files: [],
      refs: [],
      runtimeDir: join(ws.path, '.peaks', '_runtime', SID),
      subAgentsDir: dirname(path)
    };
    writeDispatchRecord(input, null, path);
    assertCancelledUntouched(path, before);
    const spawnError = Object.assign(new Error('missing vendor cli'), {
      code: 'ENOENT'
    }) as NodeJS.ErrnoException;
    writeDispatchRecord(input, spawnError, path);
    assertCancelledUntouched(path, before);
  });
});
