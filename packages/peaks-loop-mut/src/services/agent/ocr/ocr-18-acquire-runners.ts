/**
 * ocr-18-acquire-runners — the blocking spawn and its outcome builders.
 * See `ocr-18-acquire.ts` for why `stdio` is the visibility switch and why
 * `windowsHide` complements rather than hides it.
 */
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { resolveNpxInvocation } from '../../../shared/npx-resolver.js';
import type { AcquireOutcome, AcquireShell } from './ocr-18-acquire-types.js';
import { acquireCommandArgs, acquireCommandLine } from './ocr-18-acquire-shell.js';

/**
 * One blocking acquisition. The caller supplies the timeout so the policy
 * constant stays in the entry module.
 */
export function runOcrAcquire(
  shell: AcquireShell,
  asJson: boolean,
  timeoutMs: number
): ReturnType<typeof spawnSync> {
  const stdio: SpawnSyncOptions['stdio'] = asJson ? ['ignore', 'ignore', 'inherit'] : 'inherit';
  const options: SpawnSyncOptions = { stdio, timeout: timeoutMs, windowsHide: true };
  if (shell.kind === 'powershell' && shell.path !== null) {
    return spawnSync(
      shell.path,
      ['-NoProfile', '-NonInteractive', '-Command', acquireCommandLine()],
      options
    );
  }
  if (shell.kind === 'bash' && shell.path !== null) {
    return spawnSync(shell.path, ['-c', acquireCommandLine()], options);
  }
  // No shell at all: bypass the Windows `npx.cmd` shim the way every other
  // spawn in this repo does (see `resolveNpxInvocation`). `shell: true` is NOT
  // an alternative — it concatenates and splits the `--package` argv.
  const invocation = resolveNpxInvocation(acquireCommandArgs());
  return spawnSync(invocation.command, [...invocation.args], {
    ...options,
    env: invocation.baseEnv
  });
}

export function spawnFailure(error: Error, shell: AcquireShell, startedAt: number): AcquireOutcome {
  const code =
    (error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
      ? 'OCR18_ACQUIRE_TIMEOUT'
      : 'OCR18_ACQUIRE_FAILED';
  return failure(code, `the acquisition did not complete: ${error.message}`, shell, startedAt);
}

export function failure(
  code: string,
  message: string,
  shell: AcquireShell,
  startedAt: number
): AcquireOutcome {
  return { ok: false, code, message, shell, durationMs: Date.now() - startedAt, warnings: [] };
}
