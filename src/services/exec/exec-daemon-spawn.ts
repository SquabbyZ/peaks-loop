// src/services/exec/exec-daemon-spawn.ts
//
// Daemon discovery and lazy start for the thin exec fast path. The first call
// in a session finds no live daemon, spawns one detached process (same node +
// entry the CLI is running), and waits for a matching `pong`; concurrent first
// calls race safely because the server binds the socket exclusively and a loser
// exits, so every caller converges on the one winner. Stale metadata/socket
// (dead pid) is cleaned before spawning; a version mismatch replaces the old
// daemon or falls back.

import { spawn } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync
} from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';

import { projectRootsMatch } from '../../shared/path-utils.js';
import {
  daemonLogPath,
  daemonMetaPath,
  daemonStartTimeoutMs,
  EXEC_DAEMON_LOG_MAX_BYTES,
  EXEC_DAEMON_PROTOCOL_VERSION,
  sessionExecDir
} from './exec-daemon-paths.js';
import {
  parseDaemonMeta,
  parseDaemonResponse,
  pingRequestLine,
  type DaemonMeta,
  type DaemonPong
} from './exec-daemon-protocol.js';

const PROBE_TIMEOUT_MS = 500;
const POLL_INTERVAL_MS = 25;
const POSIX_DIR_MODE = 0o700;

export type DaemonEnsureArgs = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly socketPath: string;
  readonly sessionDir: string;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type MetaReadOutcome = { readonly ok: true; readonly meta: DaemonMeta } | { readonly ok: false };

function readMeta(path: string): MetaReadOutcome {
  try {
    const meta = parseDaemonMeta(JSON.parse(readFileSync(path, 'utf8')) as unknown);
    return meta === null ? { ok: false } : { ok: true, meta };
  } catch (error: unknown) {
    // Missing or malformed metadata means "no live daemon to trust"; callers
    // clean stale state and lazily start a fresh daemon.
    void error;
    return { ok: false };
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function probeDaemon(socketPath: string, timeoutMs: number): Promise<DaemonPong | null> {
  return new Promise<DaemonPong | null>((done) => {
    let settled = false;
    let buffer = '';
    let socket: ReturnType<typeof connect>;
    const finish = (value: DaemonPong | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      done(value);
    };
    try {
      socket = connect(socketPath);
    } catch {
      done(null);
      return;
    }
    const timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref();
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(pingRequestLine()));
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const message = parseDaemonResponse(buffer.slice(0, newline));
      finish(message !== null && message.type === 'pong' ? message : null);
    });
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(null));
  });
}

function matchesPong(pong: DaemonPong, args: DaemonEnsureArgs): boolean {
  return pong.sessionId === args.sessionId && projectRootsMatch(pong.projectRoot, args.projectRoot);
}

async function waitForDaemon(args: DaemonEnsureArgs, deadline: number): Promise<boolean> {
  while (Date.now() < deadline) {
    const pong = await probeDaemon(args.socketPath, PROBE_TIMEOUT_MS);
    if (pong !== null) return matchesPong(pong, args);
    await delay(POLL_INTERVAL_MS);
  }
  return false;
}

function cleanupStale(socketPath: string, metaPath: string): void {
  try {
    rmSync(metaPath, { force: true });
  } catch (error: unknown) {
    // Stale-file cleanup is best-effort; a file already gone or unremovable
    // must not stop the caller from trying a lazy daemon start.
    void error;
  }
  try {
    rmSync(socketPath, { force: true });
  } catch (error: unknown) {
    // Same as above: a concurrent winner may already own or have removed it.
    void error;
  }
}

function daemonEntryCommand(): { readonly command: string; readonly args: string[] } | null {
  const override = process.env.PEAKS_EXEC_DAEMON_ENTRY;
  if (override !== undefined && override.trim().length > 0) {
    return existsSync(override) ? { command: process.execPath, args: [override] } : null;
  }
  const here = fileURLToPath(import.meta.url);
  if (here.endsWith('.js')) {
    const entry = fileURLToPath(new URL('../../cli/exec-daemon-entry.js', import.meta.url));
    return existsSync(entry) ? { command: process.execPath, args: [entry] } : null;
  }
  const entryTs = fileURLToPath(new URL('../../cli/exec-daemon-entry.ts', import.meta.url));
  const tsx = fileURLToPath(new URL('../../../node_modules/tsx/dist/cli.mjs', import.meta.url));
  if (existsSync(entryTs) && existsSync(tsx)) {
    return { command: process.execPath, args: [tsx, entryTs] };
  }
  return null;
}

function truncateLogIfLarge(logPath: string): void {
  try {
    if (statSync(logPath).size > EXEC_DAEMON_LOG_MAX_BYTES) truncateSync(logPath, 0);
  } catch (error: unknown) {
    // No log yet (first spawn) or it cannot be stat'ed: spawn appends to a
    // fresh file, so bounded-growth trimming is simply skipped.
    void error;
  }
}

function spawnDaemon(args: DaemonEnsureArgs): boolean {
  const command = daemonEntryCommand();
  if (command === null) return false;
  const logPath = daemonLogPath(args.sessionDir);
  try {
    mkdirSync(sessionExecDir(args.sessionDir), { recursive: true });
    if (process.platform !== 'win32') chmodSync(sessionExecDir(args.sessionDir), POSIX_DIR_MODE);
    truncateLogIfLarge(logPath);
  } catch {
    return false;
  }
  let logFd: number;
  try {
    logFd = openSync(logPath, 'a');
  } catch {
    return false;
  }
  try {
    const child = spawn(command.command, command.args, {
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: {
        ...process.env,
        PEAKS_EXEC_DAEMON_PROJECT_ROOT: args.projectRoot,
        PEAKS_EXEC_DAEMON_SESSION_ID: args.sessionId
      },
      windowsHide: true
    });
    child.unref();
    return true;
  } catch {
    return false;
  } finally {
    try {
      closeSync(logFd);
    } catch (error: unknown) {
      // The child inherited the fd; a close failure in the parent after a
      // spawn failure leaves no resource the caller can act on.
      void error;
    }
  }
}

/** Reuse a live matching daemon, or lazily start one; `false` means fall back. */
export async function ensureExecDaemon(args: DaemonEnsureArgs): Promise<boolean> {
  const timeoutMs = daemonStartTimeoutMs();
  const first = await probeDaemon(args.socketPath, PROBE_TIMEOUT_MS);
  if (first !== null) return matchesPong(first, args);
  const found = readMeta(daemonMetaPath(args.sessionDir));
  if (found.ok && isProcessAlive(found.meta.pid)) {
    const meta = found.meta;
    if (
      meta.protocolVersion !== EXEC_DAEMON_PROTOCOL_VERSION &&
      projectRootsMatch(meta.projectRoot, args.projectRoot)
    ) {
      try {
        process.kill(meta.pid, 'SIGTERM');
      } catch {
        return false;
      }
      cleanupStale(args.socketPath, daemonMetaPath(args.sessionDir));
    } else {
      return waitForDaemon(args, Date.now() + timeoutMs);
    }
  } else {
    cleanupStale(args.socketPath, daemonMetaPath(args.sessionDir));
  }
  if (!spawnDaemon(args)) return false;
  return waitForDaemon(args, Date.now() + timeoutMs);
}
