/**
 * Minimal synchronous sidecar file lock for the internal runtime writer.
 * Same on-disk protocol as `../../peaks-loop-shared-channel/src/file-lock.ts`:
 * `<target>.lock` created with `openSync(..., 'wx')`, one-shot stale reap after
 * 30s, bounded retry with capped backoff. Sharing the name and create flag is
 * what excludes the root cancel writer on the same dispatch record. Each lock
 * also carries a unique ownership token so a stale reap verifies the lock file
 * it inspected is still the same one before unlinking it.
 */
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync
} from 'node:fs';
import { dirname, resolve } from 'node:path';

const MAX_LOCK_RETRIES = 100;
const LOCK_RETRY_BASE_MS = 5;
const LOCK_RETRY_MAX_MS = 50;
const LOCK_STALE_MS = 30_000;
const BACKOFF_EXPONENT_CAP = 6;
const LOCK_TOKEN_BYTES = 8;

export interface FileLockOptions {
  /** Upper bound on lock retries; defaults to the shared-channel stale window. */
  readonly maxWaitMs?: number;
}

export interface LockSnapshot {
  readonly mtimeMs: number;
  readonly size: number;
  readonly token: string;
}

export class LockTimeoutError extends Error {
  readonly code = 'LOCK_TIMEOUT';
  readonly lockPath: string;

  constructor(lockPath: string, attempts: number, waitMs: number) {
    super(
      `LOCK_TIMEOUT: failed to acquire ${lockPath} after ${attempts} retries (waited ${waitMs}ms)`
    );
    this.lockPath = lockPath;
  }
}

export function isLockTimeoutError(error: unknown): error is LockTimeoutError {
  return (error as { code?: unknown } | null)?.code === 'LOCK_TIMEOUT';
}

function sleepSpin(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* bounded spin */
  }
}

/** Read the lock file's identity; null when it is absent or unreadable. */
export function snapshotLock(lockPath: string): LockSnapshot | null {
  try {
    const stat = statSync(lockPath);
    const token = readFileSync(lockPath, 'utf8');
    return { mtimeMs: stat.mtimeMs, size: stat.size, token };
  } catch (error) {
    void error;
    return null;
  }
}

function isStaleSnapshot(snapshot: LockSnapshot): boolean {
  return Date.now() - snapshot.mtimeMs > LOCK_STALE_MS;
}

function sameSnapshot(a: LockSnapshot, b: LockSnapshot): boolean {
  return a.mtimeMs === b.mtimeMs && a.size === b.size && a.token === b.token;
}

/**
 * Unlink a stale lock only when it is still the exact stale lock that was
 * judged stale. A waiter that replaced it with a fresh lock keeps its lock.
 */
export function reapStaleLock(lockPath: string, expected: LockSnapshot): boolean {
  const current = snapshotLock(lockPath);
  if (current === null || !sameSnapshot(current, expected) || !isStaleSnapshot(current)) {
    return false;
  }
  try {
    unlinkSync(lockPath);
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

function createLockToken(): string {
  return `${process.pid}-${Date.now()}-${randomBytes(LOCK_TOKEN_BYTES).toString('hex')}`;
}

interface HeldLock {
  readonly fd: number;
  readonly token: string;
}

function tryOpenExclusive(lockPath: string): HeldLock | null {
  let fd: number;
  try {
    fd = openSync(lockPath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return null;
  }
  const token = createLockToken();
  writeSync(fd, token);
  return { fd, token };
}

function retryWaitMs(attempts: number): number {
  const exponent = Math.min(attempts, BACKOFF_EXPONENT_CAP);
  return Math.min(LOCK_RETRY_BASE_MS * 2 ** exponent, LOCK_RETRY_MAX_MS);
}

function acquireLock(lockPath: string, maxWaitMs: number): HeldLock {
  const startedAt = Date.now();
  const stale = snapshotLock(lockPath);
  if (stale !== null && isStaleSnapshot(stale)) {
    reapStaleLock(lockPath, stale);
  }
  let attempts = 0;
  while (attempts < MAX_LOCK_RETRIES) {
    if (Date.now() - startedAt > maxWaitMs) {
      throw new LockTimeoutError(lockPath, attempts, Date.now() - startedAt);
    }
    const held = tryOpenExclusive(lockPath);
    if (held !== null) return held;
    attempts += 1;
    sleepSpin(retryWaitMs(attempts));
  }
  throw new LockTimeoutError(lockPath, attempts, Date.now() - startedAt);
}

function releaseLock(held: HeldLock, lockPath: string): void {
  try {
    closeSync(held.fd);
  } catch (error) {
    void error;
  }
  const current = snapshotLock(lockPath);
  if (current === null || current.token !== held.token) return;
  try {
    unlinkSync(lockPath);
  } catch (error) {
    void error;
  }
}

/** Run `fn` while holding the `<target>.lock` sidecar lock. */
export function withFileLockSync<T>(
  filePath: string,
  fn: () => T,
  options: FileLockOptions = {}
): T {
  const target = resolve(filePath);
  const lockPath = `${target}.lock`;
  const dir = dirname(target);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const maxWaitMs = Math.min(options.maxWaitMs ?? LOCK_STALE_MS, LOCK_STALE_MS);
  const held = acquireLock(lockPath, maxWaitMs);
  try {
    return fn();
  } finally {
    releaseLock(held, lockPath);
  }
}
