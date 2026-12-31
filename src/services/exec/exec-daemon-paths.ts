// src/services/exec/exec-daemon-paths.ts
//
// Where the session exec daemon listens and leaves metadata. Unix domain socket
// paths are limited to ~104 bytes on macOS and project roots are often longer,
// so the socket lives in the OS temp dir under a hash of the canonical project
// root + session id; the human-readable metadata stays in the session dir.

import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectRootCompareKey } from '../../shared/path-utils.js';
import { EXEC_MAX_JOBS } from './exec-types.js';

export const EXEC_DAEMON_PROTOCOL_VERSION = 1 as const;
export const EXEC_DAEMON_DEFAULT_IDLE_MS = 600_000;
export const EXEC_DAEMON_START_TIMEOUT_MS = 5_000;
export const EXEC_DAEMON_LOG_MAX_BYTES = 100 * 1000;

const SOCKET_HASH_HEX_LENGTH = 16;
const MILLISECONDS_PER_SECOND = 1000;

/** The `exec/` runtime directory under a session dir. */
export function sessionExecDir(sessionDir: string): string {
  return join(sessionDir, 'exec');
}

export function daemonMetaPath(sessionDir: string): string {
  return join(sessionExecDir(sessionDir), 'daemon.json');
}

export function daemonLogPath(sessionDir: string): string {
  return join(sessionExecDir(sessionDir), 'daemon.log');
}

/** Short, collision-resistant IPC endpoint for one project session. */
export function daemonSocketPath(projectRoot: string, sessionId: string): string {
  const hash = createHash('sha256')
    .update(`${projectRootCompareKey(projectRoot)}\0${sessionId}`, 'utf8')
    .digest('hex')
    .slice(0, SOCKET_HASH_HEX_LENGTH);
  if (process.platform === 'win32') return `\\\\.\\pipe\\peaks-exec-${hash}`;
  return join(tmpdir(), `peaks-exec-${hash}.sock`);
}

function positiveIntFromEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  max?: number
): number {
  const raw = env[key];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  if (value < 1) return fallback;
  return max === undefined ? value : Math.min(value, max);
}

export function daemonIdleMs(env: NodeJS.ProcessEnv = process.env): number {
  return positiveIntFromEnv(env, 'PEAKS_EXEC_DAEMON_IDLE_MS', EXEC_DAEMON_DEFAULT_IDLE_MS);
}

export function daemonStartTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return positiveIntFromEnv(
    env,
    'PEAKS_EXEC_DAEMON_START_TIMEOUT_MS',
    EXEC_DAEMON_START_TIMEOUT_MS
  );
}

export function daemonMaxConcurrentTasks(env: NodeJS.ProcessEnv = process.env): number {
  return positiveIntFromEnv(env, 'PEAKS_EXEC_DAEMON_MAX_JOBS', EXEC_MAX_JOBS, EXEC_MAX_JOBS);
}

/** Bound for a periodic check that the session dir still exists. */
export function sessionWatchIntervalMs(idleMs: number): number {
  return Math.min(idleMs, MILLISECONDS_PER_SECOND * 2);
}
