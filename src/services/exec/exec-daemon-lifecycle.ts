// src/services/exec/exec-daemon-lifecycle.ts
//
// Shared state and shutdown machinery for the session exec daemon: context
// shape, sending one JSON line, idle timer, session-dir watch, signal wiring,
// and the single shutdown path that destroys open connections and removes the
// socket + metadata it owns.

import { readFileSync, rmSync } from 'node:fs';
import type { Server, Socket } from 'node:net';

import { createExecDaemonSemaphore, type ExecDaemonSemaphore } from './exec-daemon-semaphore.js';
import { daemonMetaPath } from './exec-daemon-paths.js';

export type DaemonContext = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly sessionDir: string;
  readonly socketPath: string;
  readonly metaPath: string;
  readonly idleMs: number;
  readonly watchIntervalMs: number;
  readonly semaphore: ExecDaemonSemaphore;
  readonly sockets: Set<Socket>;
  readonly shutdownController: AbortController;
  readonly onShutdown: ((reason: string) => void) | undefined;
  server: Server | null;
  activeRuns: number;
  closing: boolean;
  idleTimer: NodeJS.Timeout | undefined;
  watchTimer: NodeJS.Timeout | undefined;
  signalHandlers: Array<() => void>;
  closingPromise: Promise<string> | null;
};

export type DaemonContextOptions = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly sessionDir: string;
  readonly socketPath: string;
  readonly idleMs: number;
  readonly watchIntervalMs: number;
  readonly maxConcurrentTasks: number;
  readonly onShutdown: ((reason: string) => void) | undefined;
};

export function createDaemonContext(options: DaemonContextOptions): DaemonContext {
  return {
    projectRoot: options.projectRoot,
    sessionId: options.sessionId,
    sessionDir: options.sessionDir,
    socketPath: options.socketPath,
    metaPath: daemonMetaPath(options.sessionDir),
    idleMs: options.idleMs,
    watchIntervalMs: options.watchIntervalMs,
    semaphore: createExecDaemonSemaphore(options.maxConcurrentTasks),
    sockets: new Set<Socket>(),
    shutdownController: new AbortController(),
    onShutdown: options.onShutdown,
    server: null,
    activeRuns: 0,
    closing: false,
    idleTimer: undefined,
    watchTimer: undefined,
    signalHandlers: [],
    closingPromise: null
  };
}

export function sendLine(socket: Socket, message: unknown): void {
  if (socket.destroyed) return;
  try {
    socket.write(`${JSON.stringify(message)}\n`);
  } catch (error: unknown) {
    // Peer went away; its close handler owns connection cleanup, and the
    // request's own result is already settled on the server side.
    void error;
  }
}

export function clearTimers(ctx: DaemonContext): void {
  if (ctx.idleTimer !== undefined) clearTimeout(ctx.idleTimer);
  if (ctx.watchTimer !== undefined) clearInterval(ctx.watchTimer);
  ctx.idleTimer = undefined;
  ctx.watchTimer = undefined;
}

function ownsFiles(ctx: DaemonContext): boolean {
  try {
    const parsed = JSON.parse(readFileSync(ctx.metaPath, 'utf8')) as { pid?: unknown };
    return parsed.pid === process.pid;
  } catch {
    return true;
  }
}

function removeOwnFiles(ctx: DaemonContext): void {
  if (!ownsFiles(ctx)) return;
  try {
    rmSync(ctx.metaPath, { force: true });
  } catch (error: unknown) {
    // Shutdown is already decided; a file that cannot be removed is left for
    // the next caller's stale-pid cleanup.
    void error;
  }
  try {
    rmSync(ctx.socketPath, { force: true });
  } catch (error: unknown) {
    // Same as above: the daemon is exiting, so cleanup failure is non-fatal.
    void error;
  }
}

/** The single shutdown path: timers off, sockets dropped, files removed. */
export function closeDaemon(ctx: DaemonContext, reason: string): Promise<string> {
  if (ctx.closingPromise !== null) return ctx.closingPromise;
  ctx.closing = true;
  clearTimers(ctx);
  ctx.shutdownController.abort();
  for (const handler of ctx.signalHandlers) handler();
  ctx.signalHandlers.length = 0;
  for (const socket of ctx.sockets) socket.destroy();
  ctx.sockets.clear();
  ctx.closingPromise = new Promise<string>((done) => {
    const finish = (): void => {
      removeOwnFiles(ctx);
      ctx.onShutdown?.(reason);
      done(reason);
    };
    if (ctx.server === null) {
      finish();
      return;
    }
    ctx.server.close(() => finish());
  });
  return ctx.closingPromise;
}

export function scheduleIdle(ctx: DaemonContext): void {
  if (ctx.closing) return;
  if (ctx.idleTimer !== undefined) clearTimeout(ctx.idleTimer);
  ctx.idleTimer = setTimeout(() => {
    ctx.idleTimer = undefined;
    if (ctx.activeRuns > 0) {
      scheduleIdle(ctx);
      return;
    }
    void closeDaemon(ctx, 'idle');
  }, ctx.idleMs);
  ctx.idleTimer.unref();
}

export function installSignals(ctx: DaemonContext): void {
  const onSignal = (): void => {
    void closeDaemon(ctx, 'signal');
  };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
  ctx.signalHandlers.push(() => {
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
  });
}
