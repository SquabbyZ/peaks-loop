// tests/unit/cli/_exec-fast-path-fixtures.ts
//
// Shared helpers for the CLI fast-path test suites: temp projects with a
// session binding, manifest fixtures, a CLI child-process runner with a clean
// env, envelope normalization, and daemon cleanup. Not a test file.

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cliInvocationArgv } from '../_setup/cli-invocation.js';

export const NO_DAEMON_ENTRY = '/nonexistent/peaks-exec-daemon-entry.js';

export type CliResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly ms: number;
};

const roots: string[] = [];

export function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env['PEAKS_EXEC_DAEMON_ENTRY'];
  delete env['PEAKS_EXEC_DAEMON_IDLE_MS'];
  delete env['PEAKS_CALLER_ID'];
  return { ...env, ...extra };
}

export function makeProject(): { root: string; sessionId: string } {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-fast-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
  return { root, sessionId: 'fast-session' };
}

export function setSession(root: string, sessionId: string): void {
  writeFileSync(
    join(root, '.peaks', '_runtime', 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

export function writeManifest(root: string, name: string, value: unknown): void {
  writeFileSync(join(root, name), JSON.stringify(value), 'utf8');
}

export function setupManifests(root: string): void {
  writeManifest(root, 'pass.json', {
    schemaVersion: 1,
    jobs: 2,
    tasks: [
      { id: 'pass', argv: [process.execPath, '-e', 'console.log("fast-pass")'], timeoutMs: 5000 }
    ]
  });
  writeManifest(root, 'fail.json', {
    schemaVersion: 1,
    jobs: 2,
    tasks: [{ id: 'fail', argv: [process.execPath, '-e', 'process.exit(3)'], timeoutMs: 5000 }]
  });
  writeManifest(root, 'timeout.json', {
    schemaVersion: 1,
    jobs: 2,
    tasks: [
      { id: 'slow', argv: [process.execPath, '-e', 'setTimeout(() => {}, 1000)'], timeoutMs: 80 }
    ]
  });
  writeFileSync(join(root, 'invalid.json'), '{"schemaVersion":2,"tasks":[]}', 'utf8');
}

export function runCli(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv }
): Promise<CliResult> {
  return new Promise<CliResult>((done, fail) => {
    const started = performance.now();
    const child = spawn(process.execPath, cliInvocationArgv(args), {
      cwd: options.cwd,
      env: cleanEnv(options.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', fail);
    child.once('close', (code) => {
      done({ stdout, stderr, exitCode: code ?? -1, ms: Math.round(performance.now() - started) });
    });
  });
}

export function metaPath(root: string, sessionId: string): string {
  return join(root, '.peaks', '_runtime', sessionId, 'exec', 'daemon.json');
}

export function readMeta(root: string, sessionId: string): Record<string, unknown> | null {
  const path = metaPath(root, sessionId);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitUntil(check: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await delay(30);
  }
  return check();
}

export function normalize(text: string): string {
  // Windows JSON escapes path separators as `\\` and plain stderr paths use `\`;
  // collapse both to `/` so the session segment normalizes on every OS.
  return text
    .replace(/\\+/g, '/')
    .replace(/exec-\d{14}-[0-9a-f]{6}/g, 'RUNID')
    .replace(/_runtime\/[^/]+\/exec/g, '_runtime/SESSION/exec')
    .replace(/"errorId": "[^"]+"/g, '"errorId": "E"')
    .replace(/"(startedAt|finishedAt)": "[^"]+"/g, '"$1": "T"')
    .replace(/"durationMs": \d+/g, '"durationMs": 0');
}

export function readEvents(root: string, sessionId: string): Array<Record<string, unknown>> {
  const path = join(root, '.peaks', '_runtime', sessionId, 'metrics', 'slices.jsonl');
  const raw = root.length > 0 && existsSync(path) ? readFileSync(path, 'utf8') : '';
  return raw
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

type DaemonEntry = { readonly pid: number; readonly socketPath: string };

function liveDaemons(root: string): DaemonEntry[] {
  let sessions: string[] = [];
  try {
    sessions = readdirSync(join(root, '.peaks', '_runtime'));
  } catch {
    return [];
  }
  const found: DaemonEntry[] = [];
  for (const sessionId of sessions) {
    const meta = readMeta(root, sessionId);
    const pid = meta?.['pid'];
    if (typeof pid === 'number' && isAlive(pid)) {
      const socketPath = meta?.['socketPath'];
      found.push({ pid, socketPath: typeof socketPath === 'string' ? socketPath : '' });
    }
  }
  return found;
}

function signalEntries(entries: readonly DaemonEntry[], signal: NodeJS.Signals): void {
  for (const entry of entries) {
    try {
      process.kill(entry.pid, signal);
    } catch {
      /* already gone */
    }
  }
}

export async function cleanupFastPathRoots(): Promise<void> {
  for (const root of roots.splice(0)) {
    const entries = liveDaemons(root);
    // Let SIGTERM run the daemon's own socket/meta cleanup, then force leftovers.
    signalEntries(entries, 'SIGTERM');
    await waitUntil(() => entries.every((entry) => !isAlive(entry.pid)), 800);
    for (const entry of entries.filter((item) => isAlive(item.pid))) {
      signalEntries([entry], 'SIGKILL');
      if (entry.socketPath.length > 0) rmSync(entry.socketPath, { force: true });
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
