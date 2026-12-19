/**
 * Bounded kill implementation for the cancel propagation path: win32 uses
 * taskkill, POSIX sends TERM, polls liveness for a bounded wait, then escalates
 * to KILL. Every external effect is injectable for deterministic tests.
 */
import { execFileSync } from 'node:child_process';

import { POSIX_KILL_BINARY, taskkillBinary } from '../dispatch/host-binaries.js';

export const CANCEL_TERMINATE_WAIT_MS = 250;
const DEFAULT_POLL_MS = 10;

export interface CancelKillOptions {
  readonly platform?: NodeJS.Platform;
  readonly sendSignal?: (signal: 'TERM' | 'KILL', pid: number) => void;
  readonly runTaskkill?: (pid: number) => void;
  /** Injectable exec seam used by the default sendSignal/runTaskkill branches. */
  readonly execFile?: CancelKillExec;
  readonly isAlive?: (pid: number) => boolean;
  readonly sleep?: (ms: number) => void;
  readonly waitMs?: number;
  readonly pollMs?: number;
}

export interface CancelKillExecOptions {
  readonly stdio: 'ignore';
  readonly windowsHide: boolean;
}

export type CancelKillExec = (
  file: string,
  args: readonly string[],
  options: CancelKillExecOptions
) => void;

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function defaultExec(file: string, args: readonly string[]): void {
  execFileSync(file, args, { stdio: 'ignore', windowsHide: true });
}

function defaultSendSignal(exec: CancelKillExec, signal: 'TERM' | 'KILL', pid: number): void {
  exec(POSIX_KILL_BINARY, [`-${signal}`, String(pid)], {
    stdio: 'ignore',
    windowsHide: true
  });
}

function defaultRunTaskkill(exec: CancelKillExec, pid: number): void {
  exec(taskkillBinary(), ['/T', '/F', '/PID', String(pid)], {
    stdio: 'ignore',
    windowsHide: true
  });
}

function syncSleep(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function waitForExit(input: {
  readonly pid: number;
  readonly isAlive: (pid: number) => boolean;
  readonly sleep: (ms: number) => void;
  readonly waitMs: number;
  readonly pollMs: number;
}): boolean {
  let waited = 0;
  for (;;) {
    if (!input.isAlive(input.pid)) return true;
    if (waited >= input.waitMs) return false;
    input.sleep(input.pollMs);
    waited += input.pollMs;
  }
}

export function createCancelKill(options: CancelKillOptions = {}): (pid: number) => void {
  const platform = options.platform ?? process.platform;
  const exec = options.execFile ?? defaultExec;
  const sendSignal =
    options.sendSignal ??
    ((signal: 'TERM' | 'KILL', pid: number) => defaultSendSignal(exec, signal, pid));
  const runTaskkill = options.runTaskkill ?? ((pid: number) => defaultRunTaskkill(exec, pid));
  const isAlive = options.isAlive ?? defaultIsAlive;
  const sleep = options.sleep ?? syncSleep;
  const waitMs = options.waitMs ?? CANCEL_TERMINATE_WAIT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  return (pid: number): void => {
    if (platform === 'win32') {
      runTaskkill(pid);
      return;
    }
    sendSignal('TERM', pid);
    if (waitForExit({ pid, isAlive, sleep, waitMs, pollMs })) return;
    sendSignal('KILL', pid);
  };
}
