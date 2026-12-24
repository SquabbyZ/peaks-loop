// src/services/exec/exec-go-command.ts
//
// Thin async execFile wrapper used by the Go runner for `go version` and
// `go build`. Failures are returned as values so resolution can fall back.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
// eslint-disable-next-line no-magic-numbers -- 4 MiB cap for Go command output
const MAX_COMMAND_OUTPUT_BYTES = 4 * 1024 * 1024;

export type CommandResult = {
  readonly ok: boolean;
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly message: string;
};

type ExecFailure = {
  readonly message?: unknown;
  readonly code?: unknown;
  readonly killed?: unknown;
  readonly signal?: unknown;
  readonly stdout?: unknown;
  readonly stderr?: unknown;
};

function failureResult(error: unknown, timeoutMs: number): CommandResult {
  const failure = error as ExecFailure;
  const stderr = typeof failure.stderr === 'string' ? failure.stderr : '';
  const stdout = typeof failure.stdout === 'string' ? failure.stdout : '';
  const timedOut = failure.killed === true || failure.signal === 'SIGTERM';
  const fallback = typeof failure.message === 'string' ? failure.message : 'command failed';
  return {
    ok: false,
    code: typeof failure.code === 'number' ? failure.code : null,
    stdout,
    stderr,
    message: timedOut ? `command timed out after ${String(timeoutMs)}ms` : stderr.trim() || fallback
  };
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly timeoutMs: number }
): Promise<CommandResult> {
  try {
    const result = await execFileAsync(command, [...args], {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      timeout: options.timeoutMs,
      windowsHide: true,
      maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
      encoding: 'utf8'
    });
    return {
      ok: true,
      code: 0,
      stdout: result.stdout,
      stderr: result.stderr,
      message: result.stderr.trim()
    };
  } catch (error) {
    return failureResult(error, options.timeoutMs);
  }
}
