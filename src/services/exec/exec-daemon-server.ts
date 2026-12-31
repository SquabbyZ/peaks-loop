// src/services/exec/exec-daemon-server.ts
//
// The session-scoped resident `peaks exec` daemon: one daemon per
// (projectRoot, sessionId) answers JSON-lines requests over a short Unix
// socket / Windows named pipe. Request handling lives in
// `exec-daemon-runner.ts`, shutdown/timers in `exec-daemon-lifecycle.ts`.
//
// Lifecycle: lazy start by the client, idle auto-exit when no run is active,
// exit when the session directory disappears, and socket + metadata removal on
// every exit path. Metadata is written after listen so a losing racer never
// overwrites the winner's file.

import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { resolve } from 'node:path';

import {
  daemonIdleMs,
  daemonMaxConcurrentTasks,
  daemonSocketPath,
  EXEC_DAEMON_PROTOCOL_VERSION,
  sessionExecDir,
  sessionWatchIntervalMs
} from './exec-daemon-paths.js';
import type { DaemonMeta } from './exec-daemon-protocol.js';
import {
  closeDaemon,
  createDaemonContext,
  installSignals,
  scheduleIdle,
  type DaemonContext
} from './exec-daemon-lifecycle.js';
import { dispatchLine } from './exec-daemon-runner.js';
import { EXEC_UNBOUND_SESSION_ID } from './exec-types.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { getSessionIdCanonical } from '../session/session-manager.js';

const MAX_REQUEST_BYTES = 100 * 1000;
const POSIX_DIR_MODE = 0o700;
const POSIX_FILE_MODE = 0o600;

export type ExecDaemonOptions = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly socketPath?: string;
  readonly idleMs?: number;
  readonly maxConcurrentTasks?: number;
  readonly sessionWatchIntervalMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly onShutdown?: (reason: string) => void;
};

export type ExecDaemonHandle = {
  readonly pid: number;
  readonly socketPath: string;
  readonly metaPath: string;
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly idleExit: Promise<string>;
  close: (reason?: string) => Promise<string>;
};

function isPosix(): boolean {
  return process.platform !== 'win32';
}

function prepareDaemonDir(sessionDir: string): void {
  const execDir = sessionExecDir(sessionDir);
  mkdirSync(execDir, { recursive: true });
  if (isPosix()) chmodSync(execDir, POSIX_DIR_MODE);
}

function secureSocket(socketPath: string): void {
  if (!isPosix()) return;
  try {
    chmodSync(socketPath, POSIX_FILE_MODE);
  } catch (error: unknown) {
    // The socket is created under a 0700 dir; chmod is defense-in-depth on
    // filesystems that refuse it, so the daemon keeps serving.
    void error;
  }
}

function writeMeta(ctx: DaemonContext): void {
  const meta: DaemonMeta = {
    pid: process.pid,
    socketPath: ctx.socketPath,
    startedAt: new Date().toISOString(),
    protocolVersion: EXEC_DAEMON_PROTOCOL_VERSION,
    projectRoot: ctx.projectRoot,
    sessionId: ctx.sessionId
  };
  writeFileSync(ctx.metaPath, `${JSON.stringify(meta, null, 2)}\n`, {
    encoding: 'utf8',
    mode: POSIX_FILE_MODE
  });
  if (isPosix()) chmodSync(ctx.metaPath, POSIX_FILE_MODE);
}

function listen(server: Server, socketPath: string): Promise<void> {
  return new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(socketPath, () => {
      server.removeListener('error', fail);
      done();
    });
  });
}

function attachSocket(ctx: DaemonContext, socket: Socket): void {
  ctx.sockets.add(socket);
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > MAX_REQUEST_BYTES) {
      socket.destroy();
      return;
    }
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim().length > 0) dispatchLine(ctx, socket, line);
      newline = buffer.indexOf('\n');
    }
  });
  socket.on('close', () => {
    ctx.sockets.delete(socket);
  });
  socket.on('error', () => {
    ctx.sockets.delete(socket);
  });
}

type DaemonTarget = {
  readonly projectRoot: string;
  readonly sessionDir: string;
  readonly socketPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly idleMs: number;
};

function resolveDaemonTarget(options: ExecDaemonOptions): DaemonTarget {
  const projectRoot = resolve(options.projectRoot);
  const resolvedSession = getSessionIdCanonical(projectRoot) ?? EXEC_UNBOUND_SESSION_ID;
  if (resolvedSession !== options.sessionId) {
    throw new Error(
      `exec daemon session mismatch: resolved ${resolvedSession}, got ${options.sessionId}`
    );
  }
  const env = options.env ?? process.env;
  return {
    projectRoot,
    sessionDir: getSessionDir(projectRoot, options.sessionId),
    socketPath: options.socketPath ?? daemonSocketPath(projectRoot, options.sessionId),
    env,
    idleMs: options.idleMs ?? daemonIdleMs(env)
  };
}

/** Start the daemon (usually called from `src/cli/exec-daemon-entry.ts`). */
export async function startExecDaemon(options: ExecDaemonOptions): Promise<ExecDaemonHandle> {
  const target = resolveDaemonTarget(options);
  let resolveIdle: (reason: string) => void = () => {};
  const idleExit = new Promise<string>((done) => {
    resolveIdle = done;
  });
  const ctx = createDaemonContext({
    projectRoot: target.projectRoot,
    sessionId: options.sessionId,
    sessionDir: target.sessionDir,
    socketPath: target.socketPath,
    idleMs: target.idleMs,
    watchIntervalMs: options.sessionWatchIntervalMs ?? sessionWatchIntervalMs(target.idleMs),
    maxConcurrentTasks: options.maxConcurrentTasks ?? daemonMaxConcurrentTasks(target.env),
    onShutdown: (reason) => {
      options.onShutdown?.(reason);
      resolveIdle(reason);
    }
  });
  prepareDaemonDir(target.sessionDir);
  const server = createServer((socket) => attachSocket(ctx, socket));
  await listen(server, target.socketPath);
  ctx.server = server;
  secureSocket(target.socketPath);
  writeMeta(ctx);
  installSignals(ctx);
  ctx.watchTimer = setInterval(() => {
    if (!existsSync(ctx.sessionDir)) void closeDaemon(ctx, 'session-gone');
  }, ctx.watchIntervalMs);
  ctx.watchTimer.unref();
  scheduleIdle(ctx);
  return {
    pid: process.pid,
    socketPath: target.socketPath,
    metaPath: ctx.metaPath,
    projectRoot: target.projectRoot,
    sessionId: options.sessionId,
    idleExit,
    close: (reason = 'closed') => closeDaemon(ctx, reason)
  };
}
