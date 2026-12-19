/**
 * Bounded kill implementation for the cancel propagation path: win32 uses
 * taskkill, POSIX sends TERM, polls liveness for a bounded wait, then escalates
 * to KILL. Every external effect is injectable for deterministic tests.
 */
import { execFileSync } from 'node:child_process';

export const CANCEL_TERMINATE_WAIT_MS = 250;
const DEFAULT_POLL_MS = 10;

export interface CancelKillOptions {
  readonly platform?: NodeJS.Platform;
  readonly sendSignal?: (signal: 'TERM' | 'KILL', pid: number) => void;
  readonly runTaskkill?: (pid: number) => void;
  readonly isAlive?: (pid: number) => boolean;
  readonly sleep?: (ms: number) => void;
  readonly waitMs?: number;
  readonly pollMs?: number;
}

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function defaultSendSignal(signal: 'TERM' | 'KILL', pid: number): void {
  execFileSync('kill', [`-${signal}`, String(pid)], { stdio: 'ignore', windowsHide: true });
}

function defaultRunTaskkill(pid: number): void {
  execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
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
  const sendSignal = options.sendSignal ?? defaultSendSignal;
  const runTaskkill = options.runTaskkill ?? defaultRunTaskkill;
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
