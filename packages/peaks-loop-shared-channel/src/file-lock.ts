/**
 * Cross-process file lock — sync, atomic, no third-party deps.
 *
 * Used by writeSharedEntry (shared-channel.ts) and appendHeartbeat /
 * markCompleted (dispatch-record-writer.ts) to guard the
 * read-modify-write sequence against lost updates from concurrent
 *
 * Mechanism: write a sidecar `.lock` file next to the target via
 * `fs.openSync(path, 'wx')`. The `wx` flag maps to O_CREAT|O_EXCL on
 * POSIX (atomic) and `CreateFileW(... CREATE_NEW)` on Windows (also
 * atomic). The second opener fails with EEXIST. We retry with capped
 * exponential backoff up to MAX_LOCK_RETRIES, falling through to
 * LOCK_TIMEOUT if the lock cannot be acquired.
 *
 * Stale-lock reaping: a crashed previous holder leaves a `.lock` file
 * behind. We reap locks older than LOCK_STALE_MS by unlinking before
 * retrying. This trades a one-time stale-lock window for bounded
 * recovery without leaking orphan locks.
 *
 * Why not fs.flock? Node's `fs.flock` is POSIX-only; on Windows it
 * throws ERR_FEATURE_UNAVAILABLE_ON_PLATFORM. The `.lock` file
 * pattern works uniformly across platforms and survives process
 * crashes (the file remains; the next acquirer reaps it).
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
const LOCK_TOKEN_BYTES = 8;
const BACKOFF_EXPONENT_CAP = 6;

export interface SharedLockSnapshot {
  readonly mtimeMs: number;
  readonly size: number;
  readonly token: string;
}

/** Read the lock file's identity; null when it is absent or unreadable. */
export function snapshotLock(lockPath: string): SharedLockSnapshot | null {
  try {
    const stat = statSync(lockPath);
    const token = readFileSync(lockPath, 'utf8');
    return { mtimeMs: stat.mtimeMs, size: stat.size, token };
  } catch (error) {
    void error;
    return null;
  }
}

function isStaleSnapshot(snapshot: SharedLockSnapshot): boolean {
  return Date.now() - snapshot.mtimeMs > LOCK_STALE_MS;
}

function sameSnapshot(a: SharedLockSnapshot, b: SharedLockSnapshot): boolean {
  return a.mtimeMs === b.mtimeMs && a.size === b.size && a.token === b.token;
}

/**
 * Unlink a stale lock only when it is still the exact stale lock that was
 * judged stale. A waiter that replaced it with a fresh lock keeps its lock.
 */
export function reapStaleLock(lockPath: string, expected: SharedLockSnapshot): boolean {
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

export class LockTimeoutError extends Error {
  readonly code = 'LOCK_TIMEOUT';
  readonly lockPath: string;
  constructor(lockPath: string, attempts: number) {
    super(
      `LOCK_TIMEOUT: failed to acquire ${lockPath} after ${attempts} retries ` +
        `(a prior holder may be alive or the lock is stale; it will be reaped ` +
        `after ${LOCK_STALE_MS}ms of inactivity)`
    );
    this.lockPath = lockPath;
  }
}

interface HeldLock {
  readonly fd: number;
  readonly token: string;
}

function tryOpenLock(lockPath: string): HeldLock | null {
  try {
    const fd = openSync(lockPath, 'wx');
    const token = createLockToken();
    writeSync(fd, token);
    return { fd, token };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    return null;
  }
}

// One-shot stale reap before the retry loop: only retry on EEXIST after that
// (a per-iteration stale check could reap a still-fresh lock on slow hosts).
function acquireLock(lockPath: string): HeldLock {
  const stale = snapshotLock(lockPath);
  if (stale !== null && isStaleSnapshot(stale)) {
    reapStaleLock(lockPath, stale);
  }
  const startedAt = Date.now();
  let attempts = 0;
  while (attempts < MAX_LOCK_RETRIES) {
    if (Date.now() - startedAt > LOCK_STALE_MS) {
      throw new LockTimeoutError(lockPath, attempts);
    }
    const held = tryOpenLock(lockPath);
    if (held !== null) return held;
    attempts += 1;
    const wait = Math.min(
      LOCK_RETRY_BASE_MS * 2 ** Math.min(attempts, BACKOFF_EXPONENT_CAP),
      LOCK_RETRY_MAX_MS
    );
    spinSleep(wait);
  }
  throw new LockTimeoutError(lockPath, attempts);
}

function releaseLock(lockPath: string, held: HeldLock): void {
  try {
    closeSync(held.fd);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // fd may already be closed by the OS on a crash; ignore.
  }
  const current = snapshotLock(lockPath);
  if (current === null || current.token !== held.token) return;
  try {
    unlinkSync(lockPath);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // Best-effort: stale .lock is harmless; the next acquirer reaps.
  }
}

/**
 * Run `fn` while holding an exclusive lock on a sidecar file at
 * `<filePath>.lock`. The lock is released in `finally` (close fd +
 * unlink lock file). Throws LockTimeoutError after MAX_LOCK_RETRIES.
 */
export function withFileLockSync<T>(filePath: string, fn: () => T): T {
  const target = resolve(filePath);
  const lockPath = `${target}.lock`;
  const dir = dirname(target);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const held = acquireLock(lockPath);
  try {
    return fn();
  } finally {
    releaseLock(lockPath, held);
  }
}

/**
 * Synchronous sleep via busy-wait. Bounded by MAX_LOCK_RETRIES *
 * LOCK_RETRY_MAX_MS = 5s worst case. The alternative — async sleep —
 * would force every lock consumer to become async, which is a much
 * larger refactor for a slice whose lock contention is rare (concurrent
 * `peaks sub-agent share` for the same batch).
 */
function spinSleep(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* intentional spin */
  }
}
