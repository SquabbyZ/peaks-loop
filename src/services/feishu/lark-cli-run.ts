/**
 * One safe execution wrapper for every lark-cli invocation.
 *
 * Arguments are always an array, `shell` is always false, and the child is
 * hidden on Windows. The wrapper returns structured stdout/stderr plus the
 * facts a caller needs to map a failure: exit code, timeout, and a spawn error
 * such as ENOENT or EACCES.
 */
import { execFile } from 'node:child_process';

const DEFAULT_LARK_CLI_TIMEOUT_MS = 30_000;

// eslint-disable-next-line no-magic-numbers -- a 16 MiB output ceiling
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

export type RunLarkCliInput = {
  readonly executable: string;
  readonly args: readonly string[];
  readonly timeoutMs?: number | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
};

export type RunLarkCliResult = {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly spawnErrorCode: string | null;
};

export type RunLarkCliFn = (input: RunLarkCliInput) => Promise<RunLarkCliResult>;

/** Run one lark-cli command and never throw for an expected failure. */
export function runLarkCli(input: RunLarkCliInput): Promise<RunLarkCliResult> {
  return new Promise((resolve) => {
    execFile(
      input.executable,
      [...input.args],
      {
        shell: false,
        windowsHide: true,
        timeout: input.timeoutMs ?? DEFAULT_LARK_CLI_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        encoding: 'utf8',
        env: input.env ?? process.env
      },
      (error, stdout, stderr) => {
        const spawnErrorCode = error !== null && typeof error.code === 'string' ? error.code : null;
        const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
        resolve({
          ok: error === null,
          exitCode,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          timedOut: error !== null && error.killed === true,
          spawnErrorCode
        });
      }
    );
  });
}
