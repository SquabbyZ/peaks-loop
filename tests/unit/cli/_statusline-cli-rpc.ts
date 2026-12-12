// tests/unit/cli/_statusline-cli-rpc.ts
//
// The long-running CLI IPC helper and its suite hooks, split out of
// statusline-cli-integration.test.ts (5.0.7). The code is moved verbatim; the
// module-level `active` binding moved to the harness module and is reached
// through `getActive()`.

import { fork, type ChildProcess, type ForkOptions } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';

import {
  DIST_ENTRY,
  HARNESS_CALLER_ID,
  REPO_ROOT,
  RPC_HELPER_PATH,
  TEST_NOW_MS,
  assertDistFresh,
  getActive,
  makeHarness,
  setActive,
  type Harness
} from './_statusline-cli-harness.js';

export interface CliRun {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
}

export async function spawnCli(
  args: string[],
  options: { stdinPayload?: string; env?: NodeJS.ProcessEnv } = {}
): Promise<CliRun> {
  if (getActive() === null) throw new Error('spawnCli called without active harness');
  // Slice 2026-08-07-statusline-perf: send a JSON IPC message to the
  // long-running helper forked once per suite (see `beforeAll`). The
  // helper invokes `dist/cli/program.js`'s `createProgram()` directly,
  // so the program graph is built ONCE for the entire suite instead of
  // 24 times. The 10s ceiling (added in 7dfa6f38) is preserved — the
  // helper enforces it per request and surfaces `status: null` when it
  // fires, which the existing assertion (`status === 0 || signal ===
  // SIGTERM`) already accepts as a SIGTERM-equivalent timeout exit.
  //
  // Env diffing: the helper snapshots `process.env`, applies the
  // per-request env on top, runs the command, and restores the
  // original env. The caller passes ONLY the delta; `process.env` is
  // the implicit base (the test runner's env, including PATH).
  const env: NodeJS.ProcessEnv = options.env ?? {};
  return ipcCall({
    args,
    stdinPayload: options.stdinPayload ?? '',
    cwd: getActive()!.cwd,
    env,
    timeoutMs: 10_000
  });
}

/**
 * Long-running IPC helper state. Populated by `beforeAll` and torn down
 * by `afterAll`. Single child per suite — 24 requests go through one
 * process instead of 24 `spawnSync` calls.
 *
 * Why `fork()` and not `spawn()`: `fork()` gives us the dedicated IPC
 * channel automatically, but we use plain stdio (line-delimited JSON)
 * here for portability — `process.parentPort` is conditional on the
 * `--enable-source-maps` / IPC combo and varies by Node version.
 */
let rpcChild: ChildProcess | null = null;

let rpcNextId = 1;
const rpcPending = new Map<
  number,
  { resolve: (r: CliRun) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
>();
let rpcStderrLog = '';

export function ipcCall(req: {
  args: string[];
  stdinPayload: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}): Promise<CliRun> {
  if (!rpcChild || !rpcChild.stdin || !rpcChild.stdout || !rpcChild.stderr) {
    return Promise.reject(new Error('IPC helper not started; call beforeAll first'));
  }
  return new Promise<CliRun>((resolve, reject) => {
    const id = rpcNextId++;
    const line =
      JSON.stringify({
        id,
        args: req.args,
        stdinPayload: req.stdinPayload,
        cwd: req.cwd,
        env: req.env,
        timeoutMs: req.timeoutMs
      }) + '\n';
    const timer = setTimeout(() => {
      rpcPending.delete(id);
      reject(
        new Error(
          `IPC request ${id} (args=${req.args.join(' ')}) timed out after ${req.timeoutMs}ms`
        )
      );
    }, req.timeoutMs + 1000);
    rpcPending.set(id, { resolve, reject, timer });
    rpcChild!.stdin!.write(line);
  });
}

export function setupRpcChild(child: ChildProcess): void {
  let stdoutBuf = '';
  rpcStderrLog = '';
  rpcPending.clear();
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdoutBuf += chunk;
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, nl);
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line.trim().length === 0) continue;
      try {
        const resp = JSON.parse(line) as {
          id: number;
          status: number | null;
          signal?: NodeJS.Signals;
          stdout: string;
          stderr: string;
        };
        const entry = rpcPending.get(resp.id);
        if (entry) {
          clearTimeout(entry.timer);
          rpcPending.delete(resp.id);
          entry.resolve({
            status: resp.status,
            signal: resp.signal ?? null,
            stdout: resp.stdout,
            stderr: resp.stderr
          });
        }
      } catch {
        // ignore malformed lines
      }
    }
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    rpcStderrLog += chunk;
  });
  child.on('exit', (code, signal) => {
    for (const [id, entry] of rpcPending.entries()) {
      clearTimeout(entry.timer);
      rpcPending.delete(id);
      entry.resolve({
        status: code,
        signal: signal ?? 'SIGTERM',
        stdout: '',
        stderr: `RPC helper exited (code=${code}, signal=${signal}). stderr was: ${rpcStderrLog}`
      });
    }
  });
}

export function stripped(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

export async function runStatuslineStdin(
  h: Harness,
  extraEnv: NodeJS.ProcessEnv = {}
): Promise<CliRun> {
  const stdin = JSON.stringify({
    workspace: { current_dir: h.projectRoot },
    session_id: h.sessionId,
    caller_id: HARNESS_CALLER_ID
  });
  // Slice 2026-08-07-statusline-flake: pass `--now <TEST_NOW_MS>` so the
  // subprocess's `Date.now()` is deterministic relative to the lifecycle
  // `updatedAt` we wrote in the same `it` block. Without this the 10s
  // completed-expiry window can age out while the subprocess is
  // descheduled under full-suite concurrency.
  return spawnCli(['statusline', '--now', String(TEST_NOW_MS)], {
    stdinPayload: stdin,
    env: extraEnv
  });
}

/**
 * Compact subcommand path: explicit --project + --session-id, no stdin.
 * Used for the documented compact-cell-bar contract and the --json envelope.
 */
export async function runStatuslineCompact(
  h: Harness,
  extraArgs: string[] = [],
  extraEnv: NodeJS.ProcessEnv = {}
): Promise<CliRun> {
  // Slice 2026-08-07-statusline-flake: see `runStatuslineStdin`. Pass
  // `--now` to the compact path too so its `decideCompactStatusline`
  // uses the same pinned clock as the lifecycle record.
  return spawnCli(
    [
      'statusline',
      'compact',
      '--project',
      h.projectRoot,
      '--session-id',
      h.sessionId,
      '--now',
      String(TEST_NOW_MS),
      ...extraArgs
    ],
    { env: extraEnv }
  );
}

/**
 * Register the suite hooks once per test file. Called at module top level by
 * each statusline CLI integration file.
 */
export function registerStatuslineSuiteHooks(): void {
  beforeAll(async () => {
    if (!existsSync(DIST_ENTRY)) {
      throw new Error(
        `DIST_ENTRY not found at ${DIST_ENTRY}. Run "pnpm build" in the repo root before running this test.`
      );
    }
    assertDistFresh();
    const forkOptions: ForkOptions & { windowsHide: boolean } = {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      windowsHide: true
    };
    rpcChild = fork(RPC_HELPER_PATH, [], forkOptions);
    setupRpcChild(rpcChild);
    // The warm-up waits only for the helper's first module load. A host with a
    // synchronous filesystem filter can spend several seconds loading the full
    // command graph, so this budget bounds a hung helper, not a slow one.
    await ipcCall({
      args: ['-V'],
      stdinPayload: '',
      cwd: REPO_ROOT,
      env: {},
      timeoutMs: 20_000
    });
  });

  beforeEach(() => {
    setActive(makeHarness());
  });

  afterEach(() => {
    const ws = getActive()?.cwd;
    setActive(null);
    if (!ws) return;
    try {
      rmSync(ws, { recursive: true, force: true });
    } catch {
      // best-effort; OS reaps the tmp dir if the test framework crashes
    }
  });

  afterAll(async () => {
    if (rpcChild) {
      const child = rpcChild;
      rpcChild = null;
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (!exited) {
        try {
          child.kill('SIGTERM');
        } catch {
          /* ignore */
        }
      }
    }
  });
}
