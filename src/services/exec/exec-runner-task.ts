// src/services/exec/exec-runner-task.ts
//
// One Node-fallback task: spawn with direct log files, wait with timeout or
// abort, and tear down the whole process tree on stop or normal exit.

import { spawn } from 'node:child_process';
import { closeSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { cleanupExitedProcessTree, terminateProcessTree } from './exec-process-tree.js';
import {
  EXEC_LOG_FILE_EXT,
  type ExecTaskPlan,
  type ExecTaskResult,
  type ExecTaskStatus
} from './exec-types.js';

const KILL_CLOSE_WAIT_MS = 5_000;

export type SpawnOutcome =
  | { readonly kind: 'exit'; readonly code: number | null; readonly signal: NodeJS.Signals | null }
  | { readonly kind: 'error'; readonly message: string };

export type RaceOutcome =
  | { readonly kind: 'exit'; readonly outcome: SpawnOutcome }
  | { readonly kind: 'stop'; readonly reason: 'timeout' | 'cancelled' };

type SpawnedTask =
  | {
      readonly ok: true;
      readonly child: ReturnType<typeof spawn>;
      readonly pid: number | undefined;
      readonly exitPromise: Promise<SpawnOutcome>;
    }
  | { readonly ok: false; readonly error: string };

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function buildTaskEnv(
  overrides: Readonly<Record<string, string>> | undefined,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  if (overrides === undefined) return process.env;
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(overrides)) {
    if (platform === 'win32') {
      const wanted = key.toLowerCase();
      for (const existing of Object.keys(env)) {
        if (existing.toLowerCase() === wanted) delete env[existing];
      }
    }
    env[key] = value;
  }
  return env;
}

function logPaths(task: ExecTaskPlan, outDir: string): { stdoutPath: string; stderrPath: string } {
  return {
    stdoutPath: join(outDir, `${task.id}.stdout${EXEC_LOG_FILE_EXT}`),
    stderrPath: join(outDir, `${task.id}.stderr${EXEC_LOG_FILE_EXT}`)
  };
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function waitForExit(child: ReturnType<typeof spawn>): Promise<SpawnOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (outcome: SpawnOutcome): void => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    child.once('error', (error) => settle({ kind: 'error', message: error.message }));
    child.once('close', (code, signal) => settle({ kind: 'exit', code, signal }));
  });
}

function waitForStop(
  timeoutMs: number,
  signal: AbortSignal
): { promise: Promise<RaceOutcome>; cleanup: () => void } {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const promise = new Promise<RaceOutcome>((resolve) => {
    if (signal.aborted) {
      resolve({ kind: 'stop', reason: 'cancelled' });
      return;
    }
    onAbort = () => resolve({ kind: 'stop', reason: 'cancelled' });
    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => resolve({ kind: 'stop', reason: 'timeout' }), timeoutMs);
  });
  return {
    promise,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
    }
  };
}

function resultShell(task: ExecTaskPlan, outDir: string): ExecTaskResult {
  const { stdoutPath, stderrPath } = logPaths(task, outDir);
  return {
    id: task.id,
    argv: [...task.argv],
    cwd: task.cwd,
    status: 'error',
    exitCode: null,
    signal: null,
    durationMs: 0,
    stdoutBytes: 0,
    stderrBytes: 0,
    stdoutPath,
    stderrPath
  };
}

export function cancelledResult(task: ExecTaskPlan, outDir: string): ExecTaskResult {
  return { ...resultShell(task, outDir), status: 'cancelled' };
}

function finishExitResult(result: ExecTaskResult, outcome: SpawnOutcome): ExecTaskResult {
  if (outcome.kind === 'error') return { ...result, status: 'error', error: outcome.message };
  if (outcome.code === 0 && outcome.signal === null) {
    return { ...result, status: 'pass', exitCode: 0 };
  }
  return {
    ...result,
    status: 'fail',
    exitCode: outcome.code,
    signal: outcome.signal === null ? null : String(outcome.signal)
  };
}

function finishBytes(result: ExecTaskResult): ExecTaskResult {
  return {
    ...result,
    stdoutBytes: fileSize(result.stdoutPath),
    stderrBytes: fileSize(result.stderrPath)
  };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function spawnTaskProcess(
  task: ExecTaskPlan,
  result: ExecTaskResult,
  platform: NodeJS.Platform
): SpawnedTask {
  let outFd: number;
  let errFd: number;
  try {
    outFd = openSync(result.stdoutPath, 'w');
    errFd = openSync(result.stderrPath, 'w');
  } catch (error) {
    return { ok: false, error: errorMessage(error, 'log open failed') };
  }
  const command = task.argv[0];
  if (command === undefined) {
    closeSync(outFd);
    closeSync(errFd);
    return { ok: false, error: 'argv is empty' };
  }
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(command, task.argv.slice(1), {
      cwd: task.cwd,
      env: buildTaskEnv(task.env, platform),
      windowsHide: true,
      detached: platform !== 'win32',
      windowsVerbatimArguments: platform === 'win32' && task.windowsCmdLine !== undefined,
      stdio: ['ignore', outFd, errFd]
    });
  } catch (error) {
    closeSync(outFd);
    closeSync(errFd);
    return { ok: false, error: errorMessage(error, 'spawn failed') };
  }
  closeSync(outFd);
  closeSync(errFd);
  return { ok: true, child, pid: child.pid, exitPromise: waitForExit(child) };
}

async function finishStoppedTask(input: {
  readonly result: ExecTaskResult;
  readonly reason: 'timeout' | 'cancelled';
  readonly pid: number;
  readonly exitPromise: Promise<SpawnOutcome>;
  readonly platform: NodeJS.Platform;
}): Promise<ExecTaskResult> {
  const status: ExecTaskStatus = input.reason === 'cancelled' ? 'cancelled' : 'timeout';
  await terminateProcessTree(input.pid, input.platform);
  await Promise.race([input.exitPromise, delay(KILL_CLOSE_WAIT_MS)]);
  return { ...input.result, status };
}

export async function runTaskNode(
  task: ExecTaskPlan,
  outDir: string,
  signal: AbortSignal,
  platform: NodeJS.Platform = process.platform
): Promise<ExecTaskResult> {
  const started = Date.now();
  let result = resultShell(task, outDir);
  const spawned = spawnTaskProcess(task, result, platform);
  if (!spawned.ok) {
    result = { ...result, error: spawned.error, durationMs: Date.now() - started };
    return finishBytes(result);
  }
  const stop = waitForStop(task.timeoutMs, signal);
  const first =
    spawned.pid === undefined
      ? await spawned.exitPromise.then((outcome): RaceOutcome => ({ kind: 'exit', outcome }))
      : await Promise.race([
          spawned.exitPromise.then((outcome): RaceOutcome => ({ kind: 'exit', outcome })),
          stop.promise
        ]);
  stop.cleanup();
  if (first.kind === 'stop' && spawned.pid !== undefined) {
    result = await finishStoppedTask({
      result,
      reason: first.reason,
      pid: spawned.pid,
      exitPromise: spawned.exitPromise,
      platform
    });
  } else {
    if (spawned.pid !== undefined) await cleanupExitedProcessTree(spawned.pid, platform);
    if (first.kind === 'stop') result = { ...result, status: 'cancelled' };
    else result = finishExitResult(result, first.outcome);
  }
  result = { ...result, durationMs: Date.now() - started };
  return finishBytes(result);
}
