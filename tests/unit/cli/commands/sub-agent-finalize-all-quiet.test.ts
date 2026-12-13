// tests/unit/cli/commands/sub-agent-finalize-all-quiet.test.ts
//
// `peaks sub-agent finalize --all-quiet` is the explicit sweep for records that
// look dead. It must terminalize only quiet / never-started records and leave a
// live dispatch alone — never claim success for a dispatch that never reported
// one.
//
// Dimensions covered: render (finalize envelope), behavior (which rows move),
// integration (real records + real fs), a11y (the statuses the caller sees).
// Omitted: none.

import { Command } from 'commander';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerFinalizeCommand } from '../../../../src/cli/commands/share-commands.js';
import {
  appendHeartbeat,
  markCompleted,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/cli/commands/sub-agent-finalize-all-quiet.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-12-13-session-finalize-quiet';
const MINUTE_MS = 60_000;
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };

type FinalizeEnvelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    finalized: Array<{ recordPath: string; requestId: string; status: string }>;
    skipped: Array<{ recordPath: string; reason: string }>;
    errors: Array<{ recordPath: string; error: string }>;
    outcome?: string;
  };
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-finalize-quiet-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string, timesAgoMs: number, withBeat: boolean): string {
  const when = (): Date => new Date(Date.now() - timesAgoMs);
  const { path } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SESSION_ID,
    requestId,
    role: 'rd',
    prompt: `do ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: 'batch-1',
    now: when
  });
  if (withBeat) {
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, now: when });
  }
  return path;
}

async function runFinalize(argv: readonly string[]): Promise<FinalizeEnvelope> {
  return runFinalizeRaw(['--project', ws.path, '--session-id', SESSION_ID, '--json', ...argv]);
}

async function runFinalizeRaw(args: readonly string[]): Promise<FinalizeEnvelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerFinalizeCommand(program, io);
  await program.parseAsync(['finalize', ...args], { from: 'user' });
  await vi.waitFor(() => {
    if (captured.stdout.length === 0) throw new Error('finalize printed no envelope yet');
  });
  const text = captured.stdout.join('\n');
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`no JSON envelope in stdout: ${text}`);
  return JSON.parse(text.slice(start)) as FinalizeEnvelope;
}

/** Every path under `root`, sorted — the no-write proof compares two snapshots. */
function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      out.push(full);
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out.sort();
}

describe('Scenario: behavior — --all-quiet terminalizes only dead-looking records', () => {
  it('when a quiet running record and a live one exist, should move only the quiet one', async () => {
    // given: a quiet running record, a live running record and a done record
    // when:  finalize --all-quiet runs
    // then:  the quiet record becomes failed/timeout and the live one is untouched
    const quietPath = writeRecord('rid-quiet', 10 * MINUTE_MS, true);
    const livePath = writeRecord('rid-live', 0, true);
    const donePath = writeRecord('rid-done', 0, true);
    markCompleted({
      recordPath: donePath,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path
    });

    const envelope = await runFinalize(['--all-quiet']);

    expect(envelope.ok).toBe(true);
    expect(envelope.data?.errors).toEqual([]);
    expect(envelope.data?.finalized).toContainEqual({
      recordPath: quietPath,
      requestId: 'rid-quiet',
      status: 'failed'
    });
    expect(envelope.data?.outcome).toBe('failed');
    expect(envelope.data?.finalized.map((row) => row.recordPath)).not.toContain(livePath);
    expect(readRecord(quietPath).status).toBe('failed');
    expect(readRecord(quietPath).outcome).toBe('timeout');
    expect(readRecord(livePath).status).toBe('running');
    expect(readRecord(donePath).status).toBe('done');
  });

  it('when a queued record is past the startup budget, should terminalize it as never-started', async () => {
    // given: a queued record created ten minutes ago with no heartbeat
    // when:  finalize --all-quiet runs
    // then:  it becomes never-started / no-execution, not done
    const neverPath = writeRecord('rid-never', 10 * MINUTE_MS, false);
    const envelope = await runFinalize(['--all-quiet']);

    expect(envelope.ok).toBe(true);
    expect(envelope.data?.finalized).toContainEqual({
      recordPath: neverPath,
      requestId: 'rid-never',
      status: 'never-started'
    });
    expect(readRecord(neverPath).status).toBe('never-started');
    expect(readRecord(neverPath).outcome).toBe('no-execution');
  });

  it('when a fresh queued record exists, should leave it inside its startup budget', async () => {
    // given: a queued record written now with no heartbeat
    // when:  finalize --all-quiet runs
    // then:  it is live and stays queued
    const freshPath = writeRecord('rid-fresh-queued', 0, false);
    const envelope = await runFinalize(['--all-quiet']);

    expect(envelope.data?.finalized.map((row) => row.recordPath)).not.toContain(freshPath);
    expect(readRecord(freshPath).status).toBe('queued');
  });

  it('when an explicit --outcome is passed, should honour it for the swept records', async () => {
    // given: a quiet running record and an explicit cancelled outcome
    // when:  finalize --all-quiet --outcome cancelled runs
    // then:  the record is marked cancelled, as the caller asked
    const quietPath = writeRecord('rid-cancel-me', 10 * MINUTE_MS, true);
    const envelope = await runFinalize(['--all-quiet', '--outcome', 'cancelled']);

    expect(envelope.ok).toBe(true);
    expect(envelope.data?.finalized).toContainEqual({
      recordPath: quietPath,
      requestId: 'rid-cancel-me',
      status: 'cancelled'
    });
    expect(readRecord(quietPath).outcome).toBe('cancelled');
  });

  it('when --all-stale and --all-quiet are combined, should refuse explicitly', async () => {
    // given: a quiet record and both mutually exclusive bulk flags
    // when:  finalize runs
    // then:  it refuses with CONFLICTING_TARGETS and touches nothing
    const quietPath = writeRecord('rid-both', 10 * MINUTE_MS, true);
    const envelope = await runFinalize(['--all-stale', '--all-quiet']);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CONFLICTING_TARGETS');
    expect(process.exitCode).toBe(1);
    expect(readRecord(quietPath).status).toBe('running');
  });
});

describe('Scenario: behavior — a traversal session id cannot rewrite a record outside the ledger', () => {
  it('when --session-id traverses upward, should refuse and leave the canary byte-identical', async () => {
    // given: a valid dead-running record copied to `.peaks/dispatch-canary.json`
    // when:  finalize --all-quiet runs with a `..` session id
    // then:  it refuses and writes nothing, so the canary is byte-identical
    const quietPath = writeRecord('rid-quiet', 10 * MINUTE_MS, true);
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    const canary = join(ws.path, '.peaks', 'dispatch-canary.json');
    writeFileSync(canary, readFileSync(quietPath, 'utf8'));
    const before = readFileSync(canary, 'utf8');
    const beforeFiles = listFiles(ws.path);

    const envelope = await runFinalizeRaw([
      '--project',
      ws.path,
      '--session-id',
      '..',
      '--json',
      '--all-quiet'
    ]);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(process.exitCode).toBe(1);
    expect(readFileSync(canary, 'utf8')).toBe(before);
    expect(listFiles(ws.path)).toEqual(beforeFiles);
  });

  it('when --session-id contains a separator, should refuse before any scan', async () => {
    // given: a separator-bearing session id
    // when:  finalize --all-quiet runs
    // then:  it refuses with INVALID_SESSION_ID and exit 1
    const envelope = await runFinalizeRaw([
      '--project',
      ws.path,
      '--session-id',
      'a/b',
      '--json',
      '--all-quiet'
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(process.exitCode).toBe(1);
  });
});
