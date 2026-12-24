// tests/unit/services/signal/cancel-detached.test.ts
//
// Detached cancellation: a real controlled node child (spawned through a
// temporary executable named `claude` so the cross-platform executable-basename
// identity check matches) is terminated within the observation budget, injected
// kill/verify seams cover the boundary cases, and a late status.json write
// cannot revive the cancelled record.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts); poll step 25ms.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (no human-visible text surface in this file).

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  readActiveDispatchIndex,
  readRecord,
  writeInitialDispatchRecord,
  type DispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { cancelInFlightDispatches } from '../../../../src/services/signal/cancel-handler.js';
import { judgeDispatchLiveness } from '../../../../src/services/dispatch/dispatch-liveness.js';
import { terminateDetachedChild } from '../../../../src/services/dispatch/borders-stop-side-effects.js';
import { probeInFlightBatch } from '../../../../src/services/workflow/workflow-inflight-probe.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/signal/cancel-detached.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the cancel service returns structured data, not user-facing text' }]
);

const CANCEL_TIME_BUDGET_MS = 2_000;
// Poll/timer scheduling can overshoot the wall-clock deadline under full-suite
// load; waitDead's own budget still enforces the production limit.
const CANCEL_BUDGET_JITTER_MS = 500;
const POLL_MS = 25;
const SID = 'sid-cancel-detached';
const BATCH = 'batch-cancel-detached';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T08:00:00.000Z');
const TCANCEL = (): Date => new Date('2026-12-19T08:05:00.000Z');

let ws: TmpWorkspace;
const children: ChildProcess[] = [];

beforeEach(() => {
  ws = useTmpWorkspace('peaks-cancel-detached-');
});

afterEach(() => {
  for (const child of children.splice(0)) {
    const pid = child.pid;
    try {
      if (pid !== undefined && isAlive(pid)) process.kill(pid, 'SIGKILL');
    } catch {
      /* best-effort cleanup */
    }
    try {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    } catch {
      /* best-effort cleanup */
    }
  }
  cleanupTmpWorkspace();
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function vendorNamedExecutable(): string {
  const dir = join(ws.path, 'bin');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  if (existsSync(target)) return target;
  if (process.platform === 'win32') linkSync(process.execPath, target);
  else symlinkSync(process.execPath, target);
  return target;
}

async function startSleeper(): Promise<{ child: ChildProcess; pid: number }> {
  const child = spawn(vendorNamedExecutable(), ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
    windowsHide: true
  });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('spawn timed out')), 3_000);
    child.once('spawn', () => {
      clearTimeout(timer);
      resolve();
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error('spawned child has no pid');
  return { child, pid };
}

async function waitDead(pid: number, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await delay(POLL_MS);
  }
  return !isAlive(pid);
}

function detachedDir(requestId: string): string {
  return join(ws.path, '.peaks', '_runtime', SID, 'detached', requestId);
}

function writePidFile(requestId: string, value: string): void {
  const dir = detachedDir(requestId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pid'), value, 'utf8');
}

function writeDetachedRecord(requestId: string): string {
  return writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: `detached ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH,
    now: T0,
    mode: 'detached',
    vendor: 'claude'
  }).path;
}

function assertCancelled(path: string): DispatchRecord {
  const record = readRecord(path);
  expect(record.status).toBe('cancelled');
  expect(record.outcome).toBe('cancelled');
  expect(record.disposed).toBe(true);
  expect(record.completedAt).toBe(TCANCEL().toISOString());
  expect(record.disposedAt).toBe(TCANCEL().toISOString());
  expect(Object.keys(readActiveDispatchIndex(ws.path, SID))).not.toContain(path);
  return record;
}

describe('integration — cancelling a real detached child', () => {
  it('when a detached record is cancelled, should terminate its real child within the budget without killing a control child', async () => {
    // given: a real sleeper child recorded in the detached pid file and a control sleeper
    // when:  cancel runs through the real service with default kill
    // then:  the target child is dead within budget, the control stays alive, record is cancelled
    const target = await startSleeper();
    const control = await startSleeper();
    try {
      expect(isAlive(target.pid)).toBe(true);
      expect(isAlive(control.pid)).toBe(true);
      const path = writeDetachedRecord('rid-detached-real');
      writePidFile('rid-detached-real', String(target.pid));
      const startedAt = Date.now();
      const result = cancelInFlightDispatches(ws.path, SID, {
        requestId: 'rid-detached-real',
        now: TCANCEL
      });
      expect(result.cancelled).toBe(1);
      assertCancelled(path);
      expect(await waitDead(target.pid, CANCEL_TIME_BUDGET_MS)).toBe(true);
      expect(Date.now() - startedAt).toBeLessThanOrEqual(
        CANCEL_TIME_BUDGET_MS + CANCEL_BUDGET_JITTER_MS
      );
      expect(isAlive(control.pid)).toBe(true);
    } finally {
      for (const child of [target, control]) {
        if (child.pid !== undefined && isAlive(child.pid)) process.kill(child.pid, 'SIGKILL');
      }
    }
  }, 10_000);
});

describe('behavior — injected kill and verify seams', () => {
  it('when kill and verifyPid seams are injected, should call kill once with the parsed pid', () => {
    // given: a detached record with a pid file and injected kill/verify spies
    // when:  cancel runs twice against the same record
    // then:  kill sees the pid once, verify runs once and the second call is a no-op
    const path = writeDetachedRecord('rid-detached-injected');
    writePidFile('rid-detached-injected', '4242');
    const killed: number[] = [];
    const verified: number[] = [];
    const options = {
      requestId: 'rid-detached-injected',
      now: TCANCEL,
      kill: (pid: number) => killed.push(pid),
      verifyPid: (pid: number) => {
        verified.push(pid);
        return true;
      }
    };
    const first = cancelInFlightDispatches(ws.path, SID, options);
    expect(first.cancelled).toBe(1);
    expect(killed).toEqual([4242]);
    expect(verified).toEqual([4242]);
    assertCancelled(path);
    const second = cancelInFlightDispatches(ws.path, SID, options);
    expect(second.cancelled).toBe(0);
    expect(killed).toEqual([4242]);
  });

  it('when a detached pid is missing, malformed, self, unverified or unreadable, should not call kill', () => {
    // given: five detached records covering each unsafe pid boundary
    // when:  cancel runs for each with a kill spy injected
    // then:  no kill call happens and every record still becomes cancelled
    const killed: number[] = [];
    const cases: Array<{
      rid: string;
      pid?: string;
      verify?: () => boolean;
      corruptStatus?: boolean;
    }> = [
      { rid: 'rid-no-pid' },
      { rid: 'rid-bad-pid', pid: 'not-a-pid' },
      { rid: 'rid-self-pid', pid: String(process.pid) },
      { rid: 'rid-unverified', pid: '4242', verify: () => false },
      { rid: 'rid-corrupt-status', corruptStatus: true }
    ];
    for (const entry of cases) {
      const path = writeDetachedRecord(entry.rid);
      if (entry.pid !== undefined) writePidFile(entry.rid, entry.pid);
      if (entry.corruptStatus === true) {
        const dir = detachedDir(entry.rid);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'status.json'), '{broken', 'utf8');
      }
      const result = cancelInFlightDispatches(ws.path, SID, {
        requestId: entry.rid,
        now: TCANCEL,
        kill: (pid) => killed.push(pid),
        ...(entry.verify !== undefined ? { verifyPid: entry.verify } : {})
      });
      expect(result.cancelled).toBe(1);
      assertCancelled(path);
    }
    expect(killed).toEqual([]);
  });

  it('when many detached records share the cancel run, should bound the total kill wait to the cancel budget', () => {
    // given: ten detached records with unresponsive pids and a kill factory capturing each wait
    // when:  cancel runs with the injected kill factory and verifyPid returning true
    // then:  the waits sum to at most the cancel budget and every record is cancelled
    const waits: number[] = [];
    const killed: number[] = [];
    const rids = Array.from({ length: 10 }, (_, index) => `rid-budget-${index}`);
    for (const rid of rids) {
      writeDetachedRecord(rid);
      writePidFile(rid, '99999999');
    }
    const result = cancelInFlightDispatches(ws.path, SID, {
      now: TCANCEL,
      verifyPid: () => true,
      killFactory: (waitMs) => (pid) => {
        waits.push(waitMs);
        killed.push(pid);
      }
    });
    expect(result.cancelled).toBe(10);
    expect(killed).toEqual(Array.from({ length: 10 }, () => 99999999));
    expect(waits).toHaveLength(10);
    expect(waits.every((ms) => ms >= 0 && ms <= 250)).toBe(true);
    expect(waits.reduce((total, ms) => total + ms, 0)).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(waits[0]).toBe(250);
    expect(waits[8]).toBe(0);
    expect(waits[9]).toBe(0);
  });

  it('when the injected kill throws, should still cancel the record and not throw', () => {
    // given: a detached record whose injected kill throws
    // when:  cancel runs
    // then:  cancel returns success, the record is cancelled and the index row is removed
    const path = writeDetachedRecord('rid-kill-throws');
    writePidFile('rid-kill-throws', '4242');
    const result = cancelInFlightDispatches(ws.path, SID, {
      requestId: 'rid-kill-throws',
      now: TCANCEL,
      kill: () => {
        throw new Error('kill exploded');
      },
      verifyPid: () => true
    });
    expect(result.cancelled).toBe(1);
    assertCancelled(path);
  });

  it('when the pid file holds a float or suffix, should reject it without a prefix pid or kill', () => {
    // given: detached pid files holding "1.5" and "4321abc" plus an injected accepting verifier
    // when:  terminateDetachedChild runs for each
    // then:  no pid is parsed, nothing is killed and the result reports not terminated with null
    for (const [rid, value] of [
      ['rid-float-pid', '1.5'],
      ['rid-suffixed-pid', '4321abc']
    ] as const) {
      writePidFile(rid, value);
      const killed: number[] = [];
      const result = terminateDetachedChild({
        projectRoot: ws.path,
        sessionId: SID,
        requestId: rid,
        verifyPid: () => true,
        kill: (pid) => killed.push(pid)
      });
      expect(killed).toEqual([]);
      expect(result).toEqual({ terminated: false, pid: null });
    }
  });
});

describe('behavior — late detached status writes', () => {
  it('when status.json is written after cancel, should keep the record cancelled and liveness terminal', () => {
    // given: a cancelled detached record with captured bytes
    // when:  a late status.json claiming completion arrives and liveness/probe judge it
    // then:  the record bytes stay identical, liveness is terminal and the probe is not in flight
    const path = writeDetachedRecord('rid-late-status');
    writePidFile('rid-late-status', '12345');
    expect(
      cancelInFlightDispatches(ws.path, SID, {
        requestId: 'rid-late-status',
        now: TCANCEL,
        kill: () => undefined,
        verifyPid: () => true
      }).cancelled
    ).toBe(1);
    const before = sha(path);
    writeFileSync(
      join(detachedDir('rid-late-status'), 'status.json'),
      JSON.stringify({ pid: 12345, status: 'complete' }),
      'utf8'
    );
    expect(sha(path)).toBe(before);
    const record = readRecord(path);
    const verdict = judgeDispatchLiveness(record, TCANCEL(), {
      detachedPid: 12345,
      isProcessAlive: () => true
    });
    expect(verdict.state).toBe('terminal');
    const probe = probeInFlightBatch({
      now: TCANCEL().toISOString(),
      ledger: {
        ledgerState: 'readable',
        dispatches: [
          {
            kind: 'record',
            recordPath: path,
            status: record.status,
            outcome: record.outcome,
            lastBeatAt: record.lastBeatAt,
            createdAt: record.createdAt,
            disposed: record.disposed
          }
        ]
      }
    });
    expect(probe.inFlightBatch).toBe(false);
  });
});
