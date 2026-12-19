// tests/unit/cli/commands/sub-agent-cancel.test.ts
//
// `peaks sub-agent cancel` CLI surface: batch and request filters, the
// session-wide default, the INVALID_SESSION_ID refusal and the JSON envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerSubAgentCommands } from '../../../../src/cli/commands/sub-agent-commands.js';
import {
  markCompleted,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/cli/commands/sub-agent-cancel.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = 'sid-cli-cancel';
const BATCH = 'batch-cli-cancel';
const OTHER_BATCH = 'batch-cli-other';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');

type CancelEnvelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data: {
    sessionId?: string;
    cancelled?: number;
    scanned?: number;
    paths?: string[];
  };
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cli-cancel-');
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

function writeRecord(requestId: string, batchId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `cli cancel ${requestId}`,
    toolCall: TOOL_CALL,
    batchId,
    now: T0
  }).path;
}

async function runCancel(argv: readonly string[]): Promise<CancelEnvelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerSubAgentCommands(program, io);
  await program.parseAsync(
    ['sub-agent', 'cancel', '--project', ws.path, '--session-id', SID, '--json', ...argv],
    { from: 'user' }
  );
  return JSON.parse(captured.text()) as CancelEnvelope;
}

describe('behavior — CLI cancel filters', () => {
  it('when --batch is passed, should cancel only that batch and report scanned and paths', async () => {
    // given: two records in the target batch and one in-flight record in another batch
    // when:  the CLI cancel command runs with --batch
    // then:  the batch's in-flight record is cancelled, the other stays queued and exit is zero
    const inFlight = writeRecord('rid-cli-b1', BATCH);
    const done = writeRecord('rid-cli-b2', BATCH);
    markCompleted({
      recordPath: done,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: T0
    });
    const other = writeRecord('rid-cli-b3', OTHER_BATCH);
    const doneBytes = sha(done);
    const otherBytes = sha(other);
    const envelope = await runCancel(['--batch', BATCH]);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe(SID);
    expect(envelope.data.cancelled).toBe(1);
    expect(envelope.data.scanned).toBe(3);
    expect(envelope.data.paths).toHaveLength(1);
    expect(process.exitCode).toBe(0);
    expect(readRecord(inFlight).status).toBe('cancelled');
    expect(sha(done)).toBe(doneBytes);
    expect(sha(other)).toBe(otherBytes);
    expect(readRecord(other).status).toBe('queued');
  });

  it('when no filter is passed, should cancel every in-flight record in the session', async () => {
    // given: two in-flight records in different batches
    // when:  the CLI cancel command runs without a filter
    // then:  both become cancelled and the envelope reports two cancelled
    const first = writeRecord('rid-cli-all-1', BATCH);
    const second = writeRecord('rid-cli-all-2', OTHER_BATCH);
    const envelope = await runCancel([]);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.cancelled).toBe(2);
    expect(envelope.data.scanned).toBe(2);
    expect(process.exitCode).toBe(0);
    expect(readRecord(first).status).toBe('cancelled');
    expect(readRecord(second).status).toBe('cancelled');
  });

  it('when the session holds no in-flight records, should report zero without failing', async () => {
    // given: an empty temp project session
    // when:  the CLI cancel command runs
    // then:  the envelope is ok with zero cancelled and zero scanned
    const envelope = await runCancel([]);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.cancelled).toBe(0);
    expect(envelope.data.scanned).toBe(0);
    expect(envelope.data.paths).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when --project is relative, should resolve it and cancel the session records', async () => {
    // given: an in-flight record and the temp workspace as the current directory
    // when:  the CLI cancel command runs with --project "."
    // then:  the envelope reports one cancelled record and exit code stays zero
    const path = writeRecord('rid-cli-relative', BATCH);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerSubAgentCommands(program, io);
    await program.parseAsync(
      ['sub-agent', 'cancel', '--project', '.', '--session-id', SID, '--batch', BATCH, '--json'],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as CancelEnvelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.cancelled).toBe(1);
    expect(process.exitCode).toBe(0);
    expect(readRecord(path).status).toBe('cancelled');
  });
});

describe('a11y — invalid input refusal', () => {
  it('when the session id is not a single path segment, should fail with INVALID_SESSION_ID', async () => {
    // given: a temp project with one in-flight record
    // when:  the CLI cancel command runs with a traversal session id
    // then:  it fails with INVALID_SESSION_ID, sets exit 1 and leaves the record queued
    const path = writeRecord('rid-cli-traversal', BATCH);
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerSubAgentCommands(program, io);
    await program.parseAsync(
      [
        'sub-agent',
        'cancel',
        '--project',
        ws.path,
        '--session-id',
        '..',
        '--batch',
        BATCH,
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as CancelEnvelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(process.exitCode).toBe(1);
    expect(readRecord(path).status).toBe('queued');
  });
});
