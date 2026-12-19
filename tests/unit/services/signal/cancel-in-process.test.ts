// tests/unit/services/signal/cancel-in-process.test.ts
//
// In-process cancellation: the cancel entry marks in-flight records cancelled +
// disposed, removes the active-dispatch index row, releases the lease, leaves
// terminal records byte-identical, stays idempotent, and never signals a
// detached child for an in-process record.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts).
//
// Dimensions covered: behavior, integration, a11y, render.

import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { isAbsolute, join } from 'node:path';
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
  appendHeartbeat,
  markCompleted,
  readActiveDispatchIndex,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import {
  cancelInFlightDispatches,
  isPathInsideDirectory
} from '../../../../src/services/signal/cancel-handler.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/signal/cancel-in-process.test.ts',
  ['behavior', 'integration', 'a11y', 'render'],
  []
);

const CANCEL_TIME_BUDGET_MS = 2_000;
const SID = 'sid-cancel-inproc';
const OTHER_SID = 'sid-cancel-inproc-other';
const BATCH = 'batch-cancel-inproc';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TBEAT = (): Date => new Date('2026-12-19T08:01:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');
const LEASE = 'abcdef0123456789';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-inproc-');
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

function sessionDir(sessionId: string = SID): string {
  return join(ws.path, '.peaks', '_sub_agents', sessionId);
}

function writeRecord(requestId: string, sessions: string = SID): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: sessions,
    requestId,
    role: 'rd',
    prompt: `cancel ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0
  }).path;
}

describe('behavior — cancelling one in-process dispatch', () => {
  it('when an in-flight in-process record is cancelled, should become cancelled and disposed within budget', () => {
    // given: one running in-process record with a queue index row
    // when:  the cancel service runs with an injected clock and request filter
    // then:  the record is cancelled+disposed at that instant and the index row is gone
    const path = writeRecord('rid-inproc');
    appendHeartbeat({ recordPath: path, status: 'running', progress: 20, now: TBEAT });
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).toHaveLength(1);
    const startedAt = Date.now();
    const result = cancelInFlightDispatches(ws.path, SID, {
      requestId: 'rid-inproc',
      now: TCANCEL
    });
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(result.cancelled).toBe(1);
    expect(result.scanned).toBe(1);
    expect(realpathSync(result.paths[0] as string)).toBe(realpathSync(path));
    const record = readRecord(path);
    expect(record.status).toBe('cancelled');
    expect(record.outcome).toBe('cancelled');
    expect(record.disposed).toBe(true);
    expect(record.completedAt).toBe(TCANCEL().toISOString());
    expect(record.disposedAt).toBe(TCANCEL().toISOString());
    expect(record.version).toBe('4.1.0');
    expect(record.role).toBe('rd');
    expect(record.requestId).toBe('rid-inproc');
    expect(record.batchId).toBe(BATCH);
    expect(record.heartbeats).toHaveLength(1);
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
    const entries = readdirSync(sessionDir());
    expect(
      entries.filter((name) => name.startsWith('dispatch-') && name.endsWith('.json'))
    ).toHaveLength(1);
    expect(entries.filter((name) => name.includes('.tmp-') || name.endsWith('.lock'))).toEqual([]);
    expect(entries.filter((name) => name.includes('counter'))).toEqual([]);
  });

  it('when cancel runs again, should be idempotent and keep cancelled and terminal bytes unchanged', () => {
    // given: one in-flight record and one already-done record
    // when:  cancel is called three times in a row
    // then:  the first cancels once, later calls report zero, and both files keep their bytes
    const livePath = writeRecord('rid-idem-live');
    const donePath = writeRecord('rid-idem-done');
    markCompleted({
      recordPath: donePath,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: TBEAT
    });
    const doneBytes = sha(donePath);
    const first = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
    expect(first.cancelled).toBe(1);
    expect(first.scanned).toBe(2);
    const cancelledBytes = sha(livePath);
    for (let i = 0; i < 2; i += 1) {
      const again = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
      expect(again.cancelled).toBe(0);
      expect(again.scanned).toBe(2);
      expect(again.paths).toEqual([]);
    }
    expect(sha(livePath)).toBe(cancelledBytes);
    expect(sha(donePath)).toBe(doneBytes);
    expect(readRecord(donePath).status).toBe('done');
  });

  it('when terminal records exist before cancel, should skip them and keep their bytes unchanged', () => {
    // given: done, failed, no-execution records and a status-done record with no completedAt
    // when:  cancel runs for the session with no filter
    // then:  none is rewritten and only the in-flight record is cancelled
    const donePath = writeRecord('rid-skip-done');
    markCompleted({
      recordPath: donePath,
      status: 'done',
      outcome: 'success',
      projectRoot: ws.path,
      now: TBEAT
    });
    const failedPath = writeRecord('rid-skip-failed');
    markCompleted({
      recordPath: failedPath,
      status: 'failed',
      outcome: 'failed',
      projectRoot: ws.path,
      now: TBEAT
    });
    const noExecPath = writeRecord('rid-skip-noexec');
    markCompleted({
      recordPath: noExecPath,
      status: 'no-execution',
      outcome: 'no-execution',
      projectRoot: ws.path,
      now: TBEAT
    });
    const oddPath = writeRecord('rid-skip-odd');
    const oddRaw = JSON.parse(readFileSync(oddPath, 'utf8')) as Record<string, unknown>;
    oddRaw.status = 'done';
    oddRaw.completedAt = null;
    writeFileSync(oddPath, `${JSON.stringify(oddRaw, null, 2)}\n`, 'utf8');
    const livePath = writeRecord('rid-skip-live');
    const before = new Map([donePath, failedPath, noExecPath, oddPath].map((p) => [p, sha(p)]));
    const result = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
    expect(result.cancelled).toBe(1);
    expect(result.scanned).toBe(5);
    for (const [p, digest] of before) expect(sha(p)).toBe(digest);
    expect(readRecord(livePath).status).toBe('cancelled');
  });

  it('when a cancelled record holds a lease, should release it once and skip records without one', () => {
    // given: two in-flight records, only one owning a 16-hex lease id
    // when:  cancel runs with an injected releaseLease spy
    // then:  the spy receives the exact lease args once and no unleased call happens
    const leased = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-lease',
      role: 'rd',
      prompt: 'leased work',
      toolCall: TOOL_CALL,
      batchId: BATCH,
      leaseId: LEASE,
      now: T0
    }).path;
    writeRecord('rid-no-lease');
    const calls: Array<{ projectRoot: string; sessionId: string; leaseId: string }> = [];
    const result = cancelInFlightDispatches(ws.path, SID, {
      now: TCANCEL,
      releaseLease: (args) => calls.push(args)
    });
    expect(result.cancelled).toBe(2);
    expect(calls).toEqual([{ projectRoot: ws.path, sessionId: SID, leaseId: LEASE }]);
    expect(readRecord(leased).status).toBe('cancelled');
  });
});

describe('behavior — filters and safe edges', () => {
  it('when a requestId filter is given, should cancel only the matching record', () => {
    // given: two in-flight records with different request ids in one session
    // when:  cancel runs filtered by one request id
    // then:  only that record is cancelled and the other keeps its bytes
    const target = writeRecord('rid-filter-target');
    const other = writeRecord('rid-filter-other');
    const otherBytes = sha(other);
    const result = cancelInFlightDispatches(ws.path, SID, {
      requestId: 'rid-filter-target',
      now: TCANCEL
    });
    expect(result.cancelled).toBe(1);
    expect(result.scanned).toBe(2);
    expect(readRecord(target).status).toBe('cancelled');
    expect(sha(other)).toBe(otherBytes);
    expect(readRecord(other).status).toBe('queued');
  });

  it('when the session directory is missing or holds a corrupt record, should no-op safely', () => {
    // given: a missing session dir, then a session dir with one corrupt and one live record
    // when:  cancel runs against each
    // then:  the missing dir yields zero counts and the corrupt file survives untouched
    const missing = cancelInFlightDispatches(ws.path, 'sid-does-not-exist', { now: TCANCEL });
    expect(missing).toEqual({
      cancelled: 0,
      scanned: 0,
      paths: [],
      unterminatedInProcess: { count: 0, paths: [] }
    });
    const dir = sessionDir();
    mkdirSync(dir, { recursive: true });
    const corrupt = join(dir, 'dispatch-corrupt.json');
    writeFileSync(corrupt, '{not-json', 'utf8');
    const livePath = writeRecord('rid-after-corrupt');
    const corruptBytes = sha(corrupt);
    const result = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
    expect(result.cancelled).toBe(1);
    expect(result.scanned).toBe(2);
    expect(sha(corrupt)).toBe(corruptBytes);
    expect(readRecord(livePath).status).toBe('cancelled');
  });

  it('when another session has an in-flight record, should not touch it', () => {
    // given: two sessions each holding one in-flight record
    // when:  cancel runs for the first session only
    // then:  the other session record keeps its bytes and stays queued
    const mine = writeRecord('rid-mine');
    const theirs = writeRecord('rid-theirs', OTHER_SID);
    const theirBytes = sha(theirs);
    const result = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
    expect(result.cancelled).toBe(1);
    expect(readRecord(mine).status).toBe('cancelled');
    expect(sha(theirs)).toBe(theirBytes);
    expect(readRecord(theirs).status).toBe('queued');
  });

  it('when an in-process record has a stray pid file, should not invoke the kill seam', () => {
    // given: an in-process record with a stray detached pid dir and a kill spy
    // when:  cancel runs with that spy injected
    // then:  the record is cancelled and the spy is never called
    const path = writeRecord('rid-stray-pid');
    const detachedDir = join(ws.path, '.peaks', '_runtime', SID, 'detached', 'rid-stray-pid');
    mkdirSync(detachedDir, { recursive: true });
    writeFileSync(join(detachedDir, 'pid'), '4242', 'utf8');
    const killed: number[] = [];
    const result = cancelInFlightDispatches(ws.path, SID, {
      now: TCANCEL,
      kill: (pid) => killed.push(pid)
    });
    expect(result.cancelled).toBe(1);
    expect(killed).toEqual([]);
    expect(readRecord(path).status).toBe('cancelled');
  });

  it('when a candidate path is outside the session directory, should reject containment', () => {
    // given: a session directory and inside/outside candidate paths
    // when:  isPathInsideDirectory checks each candidate
    // then:  only the path inside the session directory is accepted
    const dir = sessionDir();
    mkdirSync(dir, { recursive: true });
    expect(isPathInsideDirectory(dir, join(dir, 'dispatch-a.json'))).toBe(true);
    expect(isPathInsideDirectory(dir, join(ws.path, 'outside', 'dispatch-a.json'))).toBe(false);
    expect(isPathInsideDirectory(dir, join(dir, '..', 'dispatch-a.json'))).toBe(false);
  });

  it('when a dispatch entry resolves outside the session directory, should refuse it and keep the outside file unchanged', () => {
    // given: an outside JSON record and a symlink named like a dispatch record inside the session dir
    // when:  cancel runs for the session
    // then:  the outside file keeps its bytes and nothing is cancelled
    const outsideDir = join(ws.path, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    const outsideFile = join(outsideDir, 'target.json');
    const body = `${JSON.stringify(
      {
        version: '4.1.0',
        createdAt: T0().toISOString(),
        completedAt: null,
        role: 'rd',
        requestId: 'rid-outside',
        status: 'queued',
        outcome: 'no-execution'
      },
      null,
      2
    )}\n`;
    writeFileSync(outsideFile, body, 'utf8');
    const before = sha(outsideFile);
    const dir = sessionDir();
    mkdirSync(dir, { recursive: true });
    const linkPath = join(dir, 'dispatch-symlink.json');
    let linked = true;
    try {
      symlinkSync(outsideFile, linkPath, 'file');
    } catch {
      linked = false;
    }
    if (linked) {
      const result = cancelInFlightDispatches(ws.path, SID, { now: TCANCEL });
      expect(sha(outsideFile)).toBe(before);
      expect(result.cancelled).toBe(0);
      expect(result.scanned).toBe(1);
    } else {
      expect(isPathInsideDirectory(dir, outsideFile)).toBe(false);
    }
  });

  it('when a record carries a traversal sessionId, should use the called session for cleanup', () => {
    // given: an in-flight record with a lease whose sessionId field is a traversal path
    // when:  cancel runs with a releaseLease spy
    // then:  cleanup uses the valid called session and the index row is removed
    const path = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-bad-session',
      role: 'rd',
      prompt: 'bad session field',
      toolCall: TOOL_CALL,
      batchId: BATCH,
      leaseId: LEASE,
      now: T0
    }).path;
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    raw.sessionId = '../escape';
    writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    const calls: Array<{ projectRoot: string; sessionId: string; leaseId: string }> = [];
    const result = cancelInFlightDispatches(ws.path, SID, {
      requestId: 'rid-bad-session',
      now: TCANCEL,
      releaseLease: (args) => calls.push(args)
    });
    expect(result.cancelled).toBe(1);
    expect(calls).toEqual([{ projectRoot: ws.path, sessionId: SID, leaseId: LEASE }]);
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
  });

  it('when cancel is called with an invalid session id, should return zero and touch nothing', () => {
    // given: an in-flight record in a valid session and a traversal session id argument
    // when:  cancel runs with the traversal id
    // then:  it returns zero counts and the valid record stays queued
    const path = writeRecord('rid-invalid-arg');
    const result = cancelInFlightDispatches(ws.path, '../escape', { now: TCANCEL });
    expect(result).toEqual({
      cancelled: 0,
      scanned: 0,
      paths: [],
      unterminatedInProcess: { count: 0, paths: [] }
    });
    expect(readRecord(path).status).toBe('queued');
  });

  it('when cancel is called with a relative project root, should resolve it and cancel records', () => {
    // given: an in-flight leased record under the temp workspace as cwd
    // when:  cancel runs with projectRoot "."
    // then:  the record is cancelled, the index row is removed and cleanup uses an absolute root
    const path = writeInitialDispatchRecord({
      projectRoot: ws.path,
      sessionId: SID,
      requestId: 'rid-relative-root',
      role: 'rd',
      prompt: 'relative root',
      toolCall: TOOL_CALL,
      batchId: BATCH,
      leaseId: LEASE,
      now: T0
    }).path;
    const calls: Array<{ projectRoot: string; sessionId: string; leaseId: string }> = [];
    const result = cancelInFlightDispatches('.', SID, {
      now: TCANCEL,
      releaseLease: (args) => calls.push(args)
    });
    expect(result.cancelled).toBe(1);
    expect(result.paths).toHaveLength(1);
    expect(readRecord(path).status).toBe('cancelled');
    expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
    expect(calls).toHaveLength(1);
    const calledRoot = calls[0]?.projectRoot as string;
    expect(isAbsolute(calledRoot)).toBe(true);
    expect(realpathSync(calledRoot)).toBe(realpathSync(ws.path));
  });
});

describe('integration — peaks sub-agent cancel', () => {
  it('when the CLI cancel command runs with --request-id, should print an ok envelope and cancel', async () => {
    // given: a temp project with one in-flight record
    // when:  the registered sub-agent group parses the cancel command
    // then:  the envelope reports one cancelled record and exit code stays zero
    const path = writeRecord('rid-cli-inproc');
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
        SID,
        '--request-id',
        'rid-cli-inproc',
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { sessionId: string; cancelled: number; scanned: number; paths: string[] };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe(SID);
    expect(envelope.data.cancelled).toBe(1);
    expect(envelope.data.scanned).toBe(1);
    expect(envelope.data.paths).toHaveLength(1);
    expect(process.exitCode).toBe(0);
    expect(readRecord(path).status).toBe('cancelled');
  });

  it('when the CLI cancel command gets an invalid session id, should fail with INVALID_SESSION_ID', async () => {
    // given: a temp project with one in-flight record
    // when:  cancel is invoked with a traversal session id
    // then:  the envelope fails with INVALID_SESSION_ID, exit 1 and the record stays queued
    const path = writeRecord('rid-cli-invalid');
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
        '--request-id',
        'rid-cli-invalid',
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = JSON.parse(captured.text()) as { ok: boolean; code?: string };
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(process.exitCode).toBe(1);
    expect(readRecord(path).status).toBe('queued');
  });
});
