/**
 * OCR 1.x acquisition — the ONE step that is allowed to install the reviewer.
 *
 * ## Why this exists as its own module
 *
 * `detect-ocr-18` is a *read-only probe*, but it used to produce its answer by
 * running `npx --package <pin> -- ocr version`, which INSTALLS the package when
 * it is not already cached. Dogfooding 4.0.38: a window titled `npm i @…`
 * appeared on the user's desktop, opened by a command whose own help text says
 * "Read-only probe". The probe no longer spawns at all (see
 * `detect-ocr-18.ts`); the install it was performing as a side effect lives
 * HERE, where it is explicit, named, and on the human's channel — the same
 * split `peaks web status` (probe) / `peaks web install` (acquire) already
 * uses, and whose discipline this module mirrors rather than reinvents.
 *
 * ## Visibility is the requirement, not a nicety
 *
 * The user's words: *"最起码可以看到进度"* — at minimum the progress must be
 * visible. So the installer's stdio is INHERITED, never piped-and-dropped and
 * never detached: npm's own progress lands on the terminal the caller is
 * already watching. Two consequences, both deliberate:
 *
 *   - **`windowsHide: true` is not the opposite of visibility.** It stops
 *     Windows from allocating a NEW console window; inherited stdio keeps
 *     writing to the console that already exists. The window in the bug report
 *     was *new*; the progress is *inherited*. `detached: true` is deliberately
 *     absent — a silent background install is exactly what was rejected.
 *   - **In `--json` mode the child's STDOUT is dropped** (`'ignore'`) so npm's
 *     output cannot corrupt the JSON envelope `printResult` writes to stdout,
 *     while its STDERR stays inherited — npm puts progress and warnings there,
 *     so the wait is still explained on screen. Human mode inherits both.
 *
 * ## Shell preference — and why this is NOT `resolveHookShell`
 *
 * Order: **Git Bash, then PowerShell, then a plain spawn with no shell.**
 *
 * Slice `4637baa8` pinned the *hook* shell to PowerShell on Windows, and it is
 * still right: a hook fires on every Bash tool call, and MSYS2's bash
 * force-allocates its own console window, so the hook must avoid bash. An
 * ACQUISITION is the opposite case — it runs once, takes seconds, and the user
 * wants to watch it.
 *
 * **The two preferences are not a contradiction waiting to be "reconciled" —
 * they answer two different questions** ("run constantly, be invisible" vs
 * "run once, be visible"). Changing `resolveHookShell` to this order would put
 * a console window back on every tool call; changing this order to match the
 * hook would take away the shell the user explicitly asked for
 * (*"优先使用git bash没有才是powershell"*). Leave both alone.
 *
 * The Git Bash half is NOT re-implemented: `probeShell`
 * (`src/services/env/shell-probe.ts`) already owns the lookup (the
 * `PEAKS_GIT_BASH` pin, the default install paths, the `where bash` PATH
 * sweep) and already refuses to fall back silently. This module adds the
 * PowerShell step and keeps `probeShell`'s refusal visible: the resolution
 * carries a `note` naming the shell that was used and, when it is not the
 * first choice, why it is not. Silently using a different shell is how this
 * confusion started.
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { getErrorMessage } from '../../../shared/error-message.js';

import { isProcessAlive } from '../../../shared/process-alive.js';
import { OCR_18_PACKAGE } from './ocr-multilang-adapter.js';
import { resolveAcquireShell } from './ocr-18-acquire-shell.js';
import { failure, runOcrAcquire, spawnFailure } from './ocr-18-acquire-runners.js';
import type { AcquireOcr18Options, AcquireOutcome } from './ocr-18-acquire-types.js';

export type {
  AcquireOcr18Options,
  AcquireOutcome,
  AcquireShell,
  AcquireShellKind,
  ResolveAcquireShellOptions
} from './ocr-18-acquire-types.js';
export {
  acquireCommandArgs,
  acquireCommandLine,
  resolveAcquireShell
} from './ocr-18-acquire-shell.js';

/**
 * The network wait, named BEFORE it starts and never skipped silently.
 *
 * The size is not quoted as a figure the way `INSTALL_SIZE_WARNING` quotes
 * chromium's 704 MiB: this package's download size is not measured here, and a
 * guessed number in a warning is worse than no number. What the user needs to
 * know before the block is that this touches the network and is one-time.
 */
export const ACQUIRE_NETWORK_WARNING = `fetching ${OCR_18_PACKAGE} from the npm registry (needs network, one time)`;

/**
 * A held lock older than this is reclaimed even if its owner is alive.
 * Deliberately longer than `ACQUIRE_TIMEOUT_MS`, so a timed-out install still
 * owns its lock while it winds down.
 */
const MS_PER_MINUTE = 60_000;
const ACQUIRE_LOCK_STALE_MINUTES = 30;
const ACQUIRE_LOCK_STALE_MS = ACQUIRE_LOCK_STALE_MINUTES * MS_PER_MINUTE;

/**
 * A blocking `spawnSync` needs a ceiling or "never hang" is not true. The
 * package is far smaller than chromium, so this is the web installer's 20 min
 * cut down; the child is killed at this point and a partial fetch is recovered
 * by simply running the verb again (npm exec is idempotent).
 */
const ACQUIRE_TIMEOUT_MINUTES = 10;
const ACQUIRE_TIMEOUT_MS = ACQUIRE_TIMEOUT_MINUTES * MS_PER_MINUTE;

/** 0600 mirrors the web install lock's reasoning: ours, and nobody else's. */
const LOCK_FILE_MODE = 0o600;

interface AcquireLockBody {
  readonly pid: number;
  readonly startedAt: string;
}

/**
 * `<homedir>/.peaks/ocr/install.lock` — the OCR acquisition lock.
 *
 * MACHINE-GLOBAL, like the web install lock and for the same reason: what it
 * guards is npm's per-user exec cache (`~/.npm/_npx`, `%LOCALAPPDATA%
 * \npm-cache\_npx`), which every project and every session of this user
 * shares. A per-project lock would serialize nothing.
 */
export function ocrAcquireLockPath(): string {
  return join(homedir(), '.peaks', 'ocr', 'install.lock');
}

/**
 * Take the OCR acquire lock (O_EXCL create), reclaiming a STALE one — dead
 * owner, unreadable body, or older than `ACQUIRE_LOCK_STALE_MS`. `false` when
 * another process holds a live lock.
 *
 * Same protocol as `web-install-service.acquireInstallLock`, deliberately
 * including the R15 detail that **the reclaim is a rename, not an unlink**:
 * `O_EXCL` serializes the create only if the removal before it cannot be
 * replayed against a fresh file — `A unlink → A create → B unlink (A's FRESH
 * lock) → B create` leaves both holders. A file can only be moved once, so
 * exactly one reclaimer wins and the create that follows decides.
 *
 * The two copies are not shared because the web module's lock is bound to its
 * own artifact root and this change does not reach into it. If a third
 * acquirer appears, lift the pair into a shared helper with a lock-path
 * parameter rather than writing a third copy.
 */
export function acquireOcrLock(): boolean {
  const target = ocrAcquireLockPath();
  mkdirSync(dirname(target), { recursive: true });
  if (tryCreateLock(target)) {
    return ownsLock(target);
  }
  if (isLiveLock(readLock(target))) {
    return false;
  }
  const claim = `${target}.reclaim-${String(process.pid)}`;
  try {
    renameSync(target, claim);
  } catch {
    // Another reclaimer moved it first (ENOENT), or it cannot be moved.
    return false;
  }
  if (isLiveLock(readLock(claim))) {
    // We moved a lock a racer had just legitimately (re)created: put it back
    // rather than steal a lock its owner is already installing under.
    try {
      renameSync(claim, target);
    } catch {
      try {
        unlinkSync(claim);
      } catch (error: unknown) {
        void error; // Nothing left to clean up.
      }
    }
    return false;
  }
  try {
    unlinkSync(claim);
  } catch (error: unknown) {
    void error; // Already gone; the create below is the decider.
  }
  return tryCreateLock(target) && ownsLock(target);
}

/** Release the OCR acquire lock, but only when this process is its owner. */
export function releaseOcrLock(): void {
  const target = ocrAcquireLockPath();
  const existing = readLock(target);
  // An UNREADABLE body is not proof of ownership, so it is left alone: the
  // worst case is one `ACQUIRE_LOCK_STALE_MS` wait, where unlinking a racer's
  // half-written `wx` create would hand its lock to whoever asked next.
  if (existing === null || existing.pid !== process.pid) {
    return;
  }
  try {
    unlinkSync(target);
  } catch (error: unknown) {
    void error; // Already released (or never held).
  }
}

function isLiveLock(body: AcquireLockBody | null): boolean {
  return (
    body !== null &&
    isProcessAlive(body.pid) &&
    Date.now() - Date.parse(body.startedAt) <= ACQUIRE_LOCK_STALE_MS
  );
}

function ownsLock(target: string): boolean {
  return readLock(target)?.pid === process.pid;
}

function tryCreateLock(target: string): boolean {
  const body: AcquireLockBody = { pid: process.pid, startedAt: new Date().toISOString() };
  try {
    writeFileSync(target, JSON.stringify(body), {
      flag: 'wx',
      encoding: 'utf8',
      mode: LOCK_FILE_MODE
    });
    return true;
  } catch {
    // `EEXIST` (held) and any other write failure both mean "not acquired".
    return false;
  }
}

function readLock(target: string): AcquireLockBody | null {
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
    const { pid, startedAt } = parsed;
    if (typeof pid !== 'number' || typeof startedAt !== 'string') {
      return null;
    }
    return { pid, startedAt };
  } catch (error: unknown) {
    void error; // Unreadable or malformed lock file: treat as unlocked.
    return null;
  }
}

/**
 * Run the acquisition once, under the lock. Returns an outcome on every path —
 * a held lock, a non-zero exit, a timeout, a thrown spawn — so no caller ever
 * sees an exception from here, and never a silent no-op.
 */
export async function acquireOcr18(options: AcquireOcr18Options = {}): Promise<AcquireOutcome> {
  const startedAt = Date.now();
  const shell = options.shell ?? (await resolveAcquireShell());
  let locked = false;
  try {
    locked = acquireOcrLock();
    if (!locked) {
      return failure(
        'OCR18_ACQUIRE_BUSY',
        'another OCR 1.x acquisition is already running on this machine; ' +
          `the lock (${ocrAcquireLockPath()}) prevents a second download — retry once it finishes`,
        shell,
        startedAt
      );
    }
    // R2's discipline, mirrored: name the network wait BEFORE the block, on the
    // channel a human reads, so the pause is never unexplained.
    process.stderr.write(`peaks code-review: ${ACQUIRE_NETWORK_WARNING}\n`);
    const result = runOcrAcquire(shell, options.asJson === true, ACQUIRE_TIMEOUT_MS);
    if (result.error !== undefined && result.error !== null) {
      return spawnFailure(result.error, shell, startedAt);
    }
    if (result.status !== 0) {
      return failure(
        'OCR18_ACQUIRE_FAILED',
        `\`npx --package ${OCR_18_PACKAGE} -- ocr version\` exited with status ` +
          `${String(result.status)} (shell: ${shell.kind})`,
        shell,
        startedAt
      );
    }
    return {
      ok: true,
      code: '',
      message: '',
      shell,
      durationMs: Date.now() - startedAt,
      warnings: [ACQUIRE_NETWORK_WARNING]
    };
  } catch (error) {
    return failure('OCR18_ACQUIRE_FAILED', getErrorMessage(error), shell, startedAt);
  } finally {
    // Every path releases, including a thrown spawn — but only if THIS call
    // took the lock; releasing someone else's would let a second install in.
    if (locked) {
      releaseOcrLock();
    }
  }
}
