// tests/unit/services/signal/cancel-inprocess-boundary.test.ts
//
// Honest cancellation boundary for in-process (non-detached) records: the
// result, the boundary log entry and the CLI JSON say how many cancelled
// records peaks-loop could not terminate because an external IDE runtime hosts
// them. Detached records are never counted.
//
// Dimensions covered: behavior (counts / paths / log entries), integration
// (tmp session + CLI envelope), render (JSON output fields), a11y (non-blocking
// note and exit code).
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms.

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { readLogEntries } from '../../../../src/services/log/logger.js';
import {
  cancelInFlightDispatches,
  type CancelResult
} from '../../../../src/services/signal/cancel-handler.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/services/signal/cancel-inprocess-boundary.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sid-cancel-boundary';
const BATCH = 'batch-cancel-boundary';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T10:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T10:05:00.000Z');

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-boundary-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string, mode?: 'in-process' | 'detached'): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `boundary ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0,
    ...(mode !== undefined ? { mode } : {})
  }).path;
}

function writeLegacyModeMissingRecord(requestId: string): string {
  const dir = join(ws.path, '.peaks', '_sub_agents', SID);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `dispatch-${requestId}.json`);
  const body = {
    version: '4.1.0',
    createdAt: T0().toISOString(),
    completedAt: null,
    role: 'rd',
    requestId,
    sessionId: SID,
    status: 'queued',
    outcome: 'no-execution'
  };
  writeFileSync(path, JSON.stringify(body, null, 2), 'utf8');
  return path;
}

describe('Scenario: behavior — in-process boundary accounting', () => {
  it('when in-process, legacy and detached records cancel together, should count only non-detached', () => {
    // given: one in-process record, one legacy record without mode and one detached record
    // when:  the whole session is cancelled with an injected kill seam
    // then:  only the two non-detached records are reported as unterminated
    const inProcess = writeRecord('rid-boundary-inproc', 'in-process');
    const legacy = writeLegacyModeMissingRecord('rid-boundary-legacy');
    const detached = writeRecord('rid-boundary-detached', 'detached');
    const killed: number[] = [];
    const result = cancelInFlightDispatches(ws.path, SID, {
      now: TCANCEL,
      kill: (pid) => killed.push(pid),
      verifyPid: () => true
    });
    expect(result.cancelled).toBe(3);
    expect(result.unterminatedInProcess.count).toBe(2);
    expect(result.unterminatedInProcess.paths).toHaveLength(2);
    expect(result.unterminatedInProcess.paths).toContain(realpathSync(inProcess));
    expect(result.unterminatedInProcess.paths).toContain(realpathSync(legacy));
    expect(result.unterminatedInProcess.paths).not.toContain(realpathSync(detached));
    expect(killed).toEqual([]);
    expect(readRecord(inProcess).status).toBe('cancelled');
    expect(readRecord(detached).status).toBe('cancelled');
  });

  it('when only a detached record cancels, should report a zero in-process count', () => {
    // given: one detached record with no pid file
    // when:  the session is cancelled
    // then:  the result carries a zero unterminated count and no paths
    writeRecord('rid-boundary-detached-only', 'detached');
    const result = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
    expect(result.cancelled).toBe(1);
    expect(result.unterminatedInProcess).toEqual({ count: 0, paths: [] });
  });

  it('when the session is missing or the id is invalid, should return the frozen zero shape', () => {
    // given: a project with no session directory and a traversal session id
    // when:  cancel runs on each
    // then:  both return the full additive zero result shape with frozen shared fields
    const expected: CancelResult = {
      cancelled: 0,
      scanned: 0,
      paths: [],
      unterminatedInProcess: { count: 0, paths: [] }
    };
    const missing = cancelInFlightDispatches(ws.path, 'sid-missing', { now: TCANCEL });
    const escape = cancelInFlightDispatches(ws.path, '../escape', { now: TCANCEL });
    expect(missing).toEqual(expected);
    expect(escape).toEqual(expected);
    expect(Object.isFrozen(missing.unterminatedInProcess)).toBe(true);
    expect(Object.isFrozen(missing.unterminatedInProcess.paths)).toBe(true);
    expect(() => (missing.unterminatedInProcess.paths as string[]).push('/x')).toThrow(TypeError);
  });
});

describe('Scenario: integration — boundary log entry', () => {
  it('when a non-detached record is cancelled, should write one boundary log entry', () => {
    // given: one in-process record and a temp log directory
    // when:  cancel runs with the log directory override
    // then:  one info entry records the count, paths and honest boundary text
    const logDir = join(ws.path, 'logs');
    const path = writeRecord('rid-boundary-log', 'in-process');
    cancelInFlightDispatches(ws.path, SID, { now: TCANCEL, logDir });
    const entries = readLogEntries({ dirOverride: logDir });
    const entry = entries.find((item) => item.msg === 'in-process-task-not-terminated');
    expect(entry?.level).toBe('info');
    expect(entry?.command).toBe('sub-agent.cancel');
    expect(entry?.sessionId).toBe(SID);
    expect(entry?.data?.count).toBe(1);
    expect(entry?.data?.paths).toEqual([path]);
    expect(String(entry?.data?.boundary)).toMatch(/cannot terminate/i);
  });

  it('when only detached records are cancelled, should not write a boundary log entry', () => {
    // given: one detached record and a temp log directory
    // when:  cancel runs with the log directory override
    // then:  no boundary entry is written
    const logDir = join(ws.path, 'logs');
    writeRecord('rid-boundary-log-detached', 'detached');
    cancelInFlightDispatches(ws.path, SID, { now: TCANCEL, logDir });
    const entries = readLogEntries({ dirOverride: logDir });
    expect(entries.filter((item) => item.msg === 'in-process-task-not-terminated')).toEqual([]);
  });
});

describe('Scenario: render / a11y — CLI JSON carries the boundary honestly', () => {
  it('when the CLI cancel command cancels an in-process record, should report the boundary and note', async () => {
    // given: one in-flight in-process record in a temp session and a temp home
    // when:  the registered sub-agent cancel command parses --json
    // then:  the envelope keeps legacy fields, adds the count and note, and logs under the temp home
    const path = writeRecord('rid-boundary-cli', 'in-process');
    const savedHome = process.env.HOME;
    const savedUserProfile = process.env.USERPROFILE;
    process.env.HOME = ws.path;
    process.env.USERPROFILE = ws.path;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    try {
      registerSubAgentCommands(program, io);
      await program.parseAsync(
        [
          'sub-agent',
          'cancel',
          '--project',
          ws.path,
          '--session-id',
          SID,
          '--request-id',
          'rid-boundary-cli',
          '--json'
        ],
        { from: 'user' }
      );
    } finally {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      if (savedUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = savedUserProfile;
    }
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: {
        sessionId: string;
        cancelled: number;
        scanned: number;
        paths: string[];
        unterminatedInProcess: { count: number; paths: string[] };
        note: string;
      };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.cancelled).toBe(1);
    expect(envelope.data.scanned).toBe(1);
    expect(envelope.data.paths).toHaveLength(1);
    expect(envelope.data.unterminatedInProcess).toEqual({ count: 1, paths: [path] });
    expect(envelope.data.note).toMatch(/cannot terminate/i);
    expect(process.exitCode).toBe(0);
    const entries = readLogEntries({ dirOverride: join(ws.path, '.peaks', 'logs') });
    expect(
      entries.some(
        (item) => item.msg === 'in-process-task-not-terminated' && item.sessionId === SID
      )
    ).toBe(true);
  });
});
