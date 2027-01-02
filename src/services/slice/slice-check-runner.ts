import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { SliceCheckStage } from './slice-check-types.js';

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;
const EXEC_MAX_BUFFER_MB = 32;
const EXEC_MAX_BUFFER_BYTES = EXEC_MAX_BUFFER_MB * BYTES_PER_MB;
const HEAD_LINES_IN_TAIL = 3;

/** Named code for "the CLI this stage needs is not installed". */
export const BINARY_UNRESOLVED_CODE = 'SLICE_CHECK_BINARY_UNRESOLVED';

export interface RunResult {
  status: 'pass' | 'fail';
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface ResolvedCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/** The project-local CLIs this repo resolves (slice checks and the post-edit hook). */
export type LocalCliName = 'tsc' | 'vitest' | 'prettier' | 'eslint';

/**
 * Each name resolves to the JS entry its package declares, as a path relative
 * to `node_modules/` — the same files `node_modules/.bin/<name>` shims point at.
 *
 * The `.bin` shim is a `.cmd` on Windows, and a `.cmd` cannot be spawned
 * without `shell: true` (EINVAL, Node >= 20). `shell: true` re-parses the
 * command line, so a project path containing a space was split at the space
 * and the stage reported a phantom typecheck/test failure. Running the JS entry
 * through `process.execPath` needs no shell — a spaced path is just an
 * argument.
 */
const LOCAL_CLI_ENTRIES: Readonly<Record<LocalCliName, readonly string[]>> = {
  tsc: ['typescript', 'bin', 'tsc'],
  vitest: ['vitest', 'vitest.mjs'],
  prettier: ['prettier', 'bin', 'prettier.cjs'],
  eslint: ['eslint', 'bin', 'eslint.js']
};

export function localCliPath(projectRoot: string, name: LocalCliName): string {
  return join(projectRoot, 'node_modules', ...LOCAL_CLI_ENTRIES[name]);
}

/**
 * Resolve a CLI to the interpreter + JS entry `runCommand` needs, or `null`
 * when that entry is not on disk. Never returns a shell: the returned command
 * is always `process.execPath`.
 */
export function resolveLocalBinary(
  projectRoot: string,
  name: LocalCliName
): ResolvedCommand | null {
  const entry = localCliPath(projectRoot, name);
  if (!existsSync(entry)) return null;
  return { command: process.execPath, args: [entry] };
}

/**
 * Failed stage for an unresolvable CLI. The previous fallback spawned `npx`
 * and reported whatever came back — an ENOENT-shaped "exited 1" that reads
 * exactly like a genuine typecheck/test failure. This names the code and the
 * path that was searched instead.
 */
export function unresolvedBinaryStage(
  stage: SliceCheckStage['name'],
  cli: LocalCliName,
  projectRoot: string,
  durationMs: number
): SliceCheckStage {
  const expected = localCliPath(projectRoot, cli);
  return {
    name: stage,
    description: `${cli}: binary unresolved (${BINARY_UNRESOLVED_CODE})`,
    status: 'fail',
    durationMs,
    detail: `${BINARY_UNRESOLVED_CODE}: ${cli} not found at ${expected}. Install dependencies (pnpm install) so that entry exists.`,
    data: { code: BINARY_UNRESOLVED_CODE, cli, expected }
  };
}

export function runCommand(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): RunResult {
  const start = Date.now();
  try {
    const stdout = execFileSync(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      maxBuffer: EXEC_MAX_BUFFER_BYTES,
      windowsHide: true
    }).toString('utf8');
    return {
      status: 'pass',
      stdout,
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - start
    };
  } catch (error: unknown) {
    // execFileSync throws `Error & { stdout, stderr, status }` on non-zero
    // exit (Node child_process typings). Narrow inline to preserve the
    // existing optional-chain fallback for non-Error throws.
    const e = error as { stdout?: Buffer | string; stderr?: Buffer | string; status?: number };
    const stdout = (e.stdout ?? '').toString('utf8');
    const stderr = (e.stderr ?? '').toString('utf8');
    return {
      status: 'fail',
      stdout,
      stderr,
      exitCode: typeof e.status === 'number' ? e.status : 1,
      durationMs: Date.now() - start
    };
  }
}

/**
 * The asynchronous twin of `runCommand`: same options, buffers, timeout and
 * pass/fail shape. Callers with two independent commands overlap them instead
 * of paying the sum of their wall times.
 */
export function runCommandAsync(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<RunResult> {
  const start = Date.now();
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: EXEC_MAX_BUFFER_BYTES,
        windowsHide: true
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({
            status: 'pass',
            stdout,
            stderr: '',
            exitCode: 0,
            durationMs: Date.now() - start
          });
          return;
        }
        const e = error as { code?: number | string };
        resolve({
          status: 'fail',
          stdout,
          stderr,
          exitCode: typeof e.code === 'number' ? e.code : 1,
          durationMs: Date.now() - start
        });
      }
    );
  });
}

export function tailLines(text: string, max: number): string {
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= max) return lines.join('\n');
  return [
    ...lines.slice(0, HEAD_LINES_IN_TAIL),
    `... (${lines.length - max} more lines) ...`,
    ...lines.slice(-max + HEAD_LINES_IN_TAIL)
  ].join('\n');
}
