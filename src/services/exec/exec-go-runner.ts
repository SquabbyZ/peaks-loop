// src/services/exec/exec-go-runner.ts
//
// Resolves and runs the Go `peaks-exec` binary. Resolution order: explicit
// PEAKS_EXEC_BIN, a packaged dist/native binary, then a session-cached build
// from tools/peaks-exec. Any failure is returned as a value so the service can
// fall back to the Node runner in `auto` mode.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCommand } from './exec-go-command.js';
import {
  EXEC_SCHEMA_VERSION,
  ExecRunnerError,
  type ExecPlan,
  type ExecReport
} from './exec-types.js';

const GO_VERSION_TIMEOUT_MS = 10_000;
const GO_BUILD_TIMEOUT_MS = 120_000;
const RUNNER_OVERHEAD_MS = 60_000;
const MAX_REASON_LENGTH = 300;

export type GoResolution =
  | {
      readonly ok: true;
      readonly binaryPath: string;
      readonly source: 'env' | 'packaged' | 'built';
    }
  | { readonly ok: false; readonly reason: string };

export type GoResolveOptions = {
  readonly sessionDir: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly goCommand?: string;
  readonly sourceDir?: string;
};

function exeName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'peaks-exec.exe' : 'peaks-exec';
}

function defaultSourceDir(): string {
  return fileURLToPath(new URL('../../../tools/peaks-exec', import.meta.url));
}

function sourceNames(directory: string): string[] {
  try {
    return readdirSync(directory).filter((name) => name.endsWith('.go') || name === 'go.mod');
  } catch {
    return [];
  }
}

function fileMtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function newestMtime(directory: string, names: readonly string[]): number {
  let newest = 0;
  for (const name of names) newest = Math.max(newest, fileMtime(join(directory, name)));
  return newest;
}

function cachedBinaryIsFresh(cachePath: string, sourceDir: string): boolean {
  if (!existsSync(cachePath)) return false;
  try {
    const names = ['go.mod', ...sourceNames(sourceDir)];
    return statSync(cachePath).mtimeMs >= newestMtime(sourceDir, names);
  } catch {
    return false;
  }
}

function envLookup(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const wanted = key.toLowerCase();
  for (const [name, value] of Object.entries(env)) {
    if (name.toLowerCase() === wanted && value !== undefined) return value;
  }
  return undefined;
}

async function buildGoBinary(
  goCommand: string,
  sourceDir: string,
  cachePath: string
): Promise<GoResolution> {
  const version = await runCommand(goCommand, ['version'], {
    timeoutMs: GO_VERSION_TIMEOUT_MS
  });
  if (!version.ok) {
    return {
      ok: false,
      reason: `Go toolchain unavailable (${version.message || 'go version failed'})`
    };
  }
  mkdirSync(dirname(cachePath), { recursive: true });
  const tempPath = join(
    dirname(cachePath),
    `${String(process.pid)}-${String(Date.now())}-${exeName()}`
  );
  const build = await runCommand(goCommand, ['build', '-o', tempPath, '.'], {
    cwd: sourceDir,
    timeoutMs: GO_BUILD_TIMEOUT_MS
  });
  if (!build.ok) {
    return { ok: false, reason: `Go build failed: ${build.message.slice(0, MAX_REASON_LENGTH)}` };
  }
  try {
    if (existsSync(cachePath)) renameSync(cachePath, `${cachePath}.old`);
    renameSync(tempPath, cachePath);
  } catch {
    if (!existsSync(cachePath)) {
      return { ok: false, reason: 'Go binary built but could not be placed in the session cache' };
    }
  }
  return { ok: true, binaryPath: cachePath, source: 'built' };
}

function resolveOverride(env: NodeJS.ProcessEnv): GoResolution | null {
  const override = envLookup(env, 'PEAKS_EXEC_BIN');
  if (override === undefined || override.trim().length === 0) return null;
  if (existsSync(override)) return { ok: true, binaryPath: override, source: 'env' };
  return { ok: false, reason: `PEAKS_EXEC_BIN does not exist: ${override}` };
}

function packagedBinaryPath(): string {
  return join(fileURLToPath(new URL('../../../dist/native/', import.meta.url)), exeName());
}

export async function resolveGoRunner(options: GoResolveOptions): Promise<GoResolution> {
  const env = options.env ?? process.env;
  const override = resolveOverride(env);
  if (override !== null) return override;
  const sourceDir = options.sourceDir ?? defaultSourceDir();
  const packaged = packagedBinaryPath();
  if (existsSync(packaged)) return { ok: true, binaryPath: packaged, source: 'packaged' };
  if (!existsSync(join(sourceDir, 'main.go'))) {
    return { ok: false, reason: `Go runner source not found at ${sourceDir}` };
  }
  const cachePath = join(options.sessionDir, 'exec', 'bin', exeName());
  if (cachedBinaryIsFresh(cachePath, sourceDir)) {
    return { ok: true, binaryPath: cachePath, source: 'built' };
  }
  const goCommand = resolveGoCommand(options, env);
  return buildGoBinary(goCommand, sourceDir, cachePath);
}

function resolveGoCommand(options: GoResolveOptions, env: NodeJS.ProcessEnv): string {
  if (options.goCommand !== undefined) return options.goCommand;
  return envLookup(env, 'PEAKS_EXEC_GO_BIN') ?? 'go';
}

function maxRunDurationMs(plan: ExecPlan): number {
  return plan.tasks.reduce((sum, task) => sum + task.timeoutMs, 0) + RUNNER_OVERHEAD_MS;
}

function isGoReport(value: unknown): value is ExecReport {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['schemaVersion'] === EXEC_SCHEMA_VERSION &&
    record['runner'] === 'go' &&
    Array.isArray(record['tasks'])
  );
}

function decodeGoReport(stdout: string, stderr: string, code: number | null): ExecReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout) as unknown;
  } catch {
    throw new ExecRunnerError(
      'EXEC_GO_RUN_FAILED',
      `Go runner failed (exit ${String(code)}): ${stderr || stdout.trim() || 'no output'}`
    );
  }
  if (!isGoReport(parsed)) {
    throw new ExecRunnerError(
      'EXEC_GO_RUN_FAILED',
      `Go runner returned an invalid report (exit ${String(code)})`
    );
  }
  return parsed;
}

function abortGoChild(child: ReturnType<typeof spawn>): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') child.kill();
  else child.kill('SIGINT');
}

export function executePlanWithGo(options: {
  readonly binaryPath: string;
  readonly plan: ExecPlan;
  readonly planPath: string;
  readonly signal?: AbortSignal;
}): Promise<ExecReport> {
  return new Promise((resolve, reject) => {
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const state: { timer?: NodeJS.Timeout; settled: boolean } = { settled: false };
    const settle = (report: ExecReport | null, message?: string): void => {
      if (state.settled) return;
      state.settled = true;
      if (state.timer !== undefined) clearTimeout(state.timer);
      if (report !== null) resolve(report);
      else reject(new ExecRunnerError('EXEC_GO_RUN_FAILED', message ?? 'Go runner failed'));
    };
    const child = spawn(options.binaryPath, ['--plan', options.planPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const onAbort = (): void => abortGoChild(child);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.once('error', (error) => settle(null, `failed to start Go runner: ${error.message}`));
    child.once('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      try {
        settle(
          decodeGoReport(
            Buffer.concat(stdout).toString('utf8'),
            Buffer.concat(stderr).toString('utf8').trim(),
            code
          )
        );
      } catch (error) {
        settle(null, error instanceof Error ? error.message : 'Go runner failed');
      }
    });
    state.timer = setTimeout(() => {
      if (child.pid !== undefined) child.kill('SIGKILL');
      settle(
        null,
        `Go runner exceeded its ${String(maxRunDurationMs(options.plan))}ms safety timeout`
      );
    }, maxRunDurationMs(options.plan));
  });
}
