// tests/unit/services/signal/cancel-record-lifecycle-guards.test.ts
//
// Direct setStage / markDisposed calls on an already-cancelled dispatch record
// return the existing record unchanged with no write and no side effects; the
// non-cancelled paths keep their existing behavior.
//
// Dimensions covered: behavior (return values / errors), integration (tmp
// record files + byte and mtime assertions).
// Omitted: render (structured record data), a11y (no user-visible text).

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  markDisposed,
  readRecord,
  setStage,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/signal/cancel-record-lifecycle-guards.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns structured record objects, not text' },
    { dim: 'a11y', reason: 'no user-visible text or exit code' }
  ]
);

const SID = 'sid-cancel-lifecycle';
const BATCH = 'batch-cancel-lifecycle';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T09:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T09:05:00.000Z');
const TLATE = (): Date => new Date('2026-12-19T09:10:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-lifecycle-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeRecord(requestId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `lifecycle ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0
  }).path;
}

function cancelledRecord(requestId: string): { path: string; bytes: string; mtime: number } {
  const path = writeRecord(requestId);
  const result = cancelInFlightDispatches(ws.path, SID, { requestId, now: TCANCEL });
  expect(result.cancelled).toBe(1);
  return { path, bytes: sha(path), mtime: statSync(path).mtimeMs };
}

function writeCancelledUndisposed(requestId: string): {
  path: string;
  bytes: string;
  mtime: number;
} {
  const path = writeRecord(requestId);
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const body = {
    ...raw,
    status: 'cancelled',
    outcome: 'cancelled',
    completedAt: TCANCEL().toISOString(),
    disposed: false,
    disposedAt: null
  };
  writeFileSync(path, JSON.stringify(body, null, 2) + '\n', 'utf8');
  return { path, bytes: sha(path), mtime: statSync(path).mtimeMs };
}

function delay(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function spawnCancelHolder(recordPath: string): {
  child: ChildProcess;
  readyPath: string;
  lockPath: string;
} {
  const lockPath = `${resolve(recordPath)}.lock`;
  const readyPath = `${lockPath}.ready`;
  const script = [
    "const fs = require('node:fs');",
    "const fd = fs.openSync(process.env.PEAKS_TEST_LOCK, 'wx');",
    "fs.writeFileSync(process.env.PEAKS_TEST_READY, '1');",
    'setTimeout(() => {',
    "  const record = JSON.parse(fs.readFileSync(process.env.PEAKS_TEST_RECORD, 'utf8'));",
    '  const at = process.env.PEAKS_TEST_AT;',
    '  const next = { ...record, status: "cancelled", outcome: "cancelled",',
    '    completedAt: at, disposed: true, disposedAt: at };',
    "  fs.writeFileSync(process.env.PEAKS_TEST_RECORD, JSON.stringify(next, null, 2) + '\\n');",
    '  fs.closeSync(fd);',
    '  fs.unlinkSync(process.env.PEAKS_TEST_LOCK);',
    '  fs.unlinkSync(process.env.PEAKS_TEST_READY);',
    '  process.exit(0);',
    '}, 200);'
  ].join('\n');
  const child = spawn(process.execPath, ['-e', script], {
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      PEAKS_TEST_RECORD: recordPath,
      PEAKS_TEST_LOCK: lockPath,
      PEAKS_TEST_READY: readyPath,
      PEAKS_TEST_AT: TCANCEL().toISOString()
    }
  });
  return { child, readyPath, lockPath };
}

describe('Scenario: behavior — cancelled record guards', () => {
  it('when setStage is called on a cancelled record, should return it unchanged without writing', () => {
    // given: a cancelled record with captured bytes and mtime
    // when:  setStage is called with a valid stage and a later clock
    // then:  the returned record keeps its cancelled fields and stage, and the file is untouched
    const { path, bytes, mtime } = cancelledRecord('rid-cancel-stage');
    const before = readRecord(path);
    const result = setStage({ recordPath: path, stage: 'writing', now: TLATE });
    expect(result.record.status).toBe('cancelled');
    expect(result.record.outcome).toBe('cancelled');
    expect(result.record.stage).toBeNull();
    expect(result.record).toEqual(before);
    expect(sha(path)).toBe(bytes);
    expect(statSync(path).mtimeMs).toBe(mtime);
  });

  it('when markDisposed is called on a cancelled record, should keep the original timestamps', () => {
    // given: a cancelled record disposed at the cancel instant
    // when:  markDisposed is called with a later clock
    // then:  the returned record keeps the cancel disposedAt and the file is untouched
    const { path, bytes, mtime } = cancelledRecord('rid-cancel-disposed');
    const before = readRecord(path);
    const result = markDisposed(path, TLATE);
    expect(result.record.disposed).toBe(true);
    expect(result.record.disposedAt).toBe(TCANCEL().toISOString());
    expect(result.record.status).toBe('cancelled');
    expect(result.record).toEqual(before);
    expect(sha(path)).toBe(bytes);
    expect(statSync(path).mtimeMs).toBe(mtime);
  });

  it('when a non-cancelled record is staged or disposed, should keep the existing writes', () => {
    // given: a queued non-cancelled record
    // when:  setStage and markDisposed are called on it
    // then:  stage and disposal timestamp are written as before
    const path = writeRecord('rid-live-stage');
    const staged = setStage({ recordPath: path, stage: 'writing', now: TLATE });
    expect(staged.record.stage).toBe('writing');
    expect(readRecord(path).stage).toBe('writing');
    const disposed = markDisposed(path, TLATE);
    expect(disposed.record.disposed).toBe(true);
    expect(disposed.record.disposedAt).toBe(TLATE().toISOString());
    expect(readRecord(path).disposedAt).toBe(TLATE().toISOString());
  });

  it('when setStage receives an unknown stage, should keep throwing INVALID_STAGE', () => {
    // given: a queued record and an out-of-enum stage label
    // when:  setStage is called
    // then:  it throws INVALID_STAGE and leaves the record untouched
    const path = writeRecord('rid-invalid-stage');
    const before = sha(path);
    let code: string | undefined;
    try {
      setStage({ recordPath: path, stage: 'bogus' as never, now: TLATE });
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe('INVALID_STAGE');
    expect(sha(path)).toBe(before);
  });

  it('when a cancelled record still says disposed false, should stay unchanged on both guards', () => {
    // given: a cancelled record fixture with disposed false and no disposedAt
    // when:  markDisposed and setStage are called on it
    // then:  both guards return the record unchanged and disposed stays false
    const { path, bytes, mtime } = writeCancelledUndisposed('rid-cancel-undisposed');
    const before = readRecord(path);
    const disposed = markDisposed(path, TLATE);
    expect(disposed.record.disposed).toBe(false);
    expect(disposed.record.disposedAt).toBeNull();
    expect(disposed.record).toEqual(before);
    const staged = setStage({ recordPath: path, stage: 'writing', now: TLATE });
    expect(staged.record.stage).toBeNull();
    expect(staged.record).toEqual(before);
    expect(sha(path)).toBe(bytes);
    expect(statSync(path).mtimeMs).toBe(mtime);
  });

  it('when setStage gets an unknown stage on a cancelled record, should still throw INVALID_STAGE', () => {
    // given: a cancelled record with captured bytes and mtime
    // when:  setStage is called with an out-of-enum label
    // then:  it throws INVALID_STAGE before touching the lock or the file
    const { path, bytes, mtime } = cancelledRecord('rid-cancel-invalid-stage');
    let code: string | undefined;
    try {
      setStage({ recordPath: path, stage: 'bogus' as never, now: TLATE });
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe('INVALID_STAGE');
    expect(sha(path)).toBe(bytes);
    expect(statSync(path).mtimeMs).toBe(mtime);
  });

  it('when a cancel write lands while setStage waits for the lock, should re-read cancelled under it', async () => {
    // given: a queued record and a child process holding its lock then writing cancelled
    // when:  setStage starts while the lock is held and must wait for release
    // then:  it re-reads the cancelled record inside the lock and writes no stage
    const path = writeRecord('rid-lock-interleave');
    const { child, readyPath, lockPath } = spawnCancelHolder(path);
    const exited = new Promise<number | null>((resolveExit, rejectExit) => {
      child.once('exit', (code) => resolveExit(code));
      child.once('error', rejectExit);
    });
    try {
      const deadline = Date.now() + 5_000;
      while (!existsSync(readyPath)) {
        if (Date.now() > deadline) throw new Error('lock holder did not become ready');
        await delay(5);
      }
      const result = setStage({ recordPath: path, stage: 'writing', now: TLATE });
      expect(await exited).toBe(0);
      expect(result.record.status).toBe('cancelled');
      expect(result.record.stage).toBeNull();
      expect(readRecord(path).status).toBe('cancelled');
      expect(readRecord(path).stage).toBeNull();
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  });
});
