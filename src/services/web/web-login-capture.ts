/**
 * Session capture for the headed web login: watch for the window closing, read
 * the live session into memory on an interval, and report cookie/origin counts
 * after a write.
 *
 * The read has to happen WHILE the window is open: with a non-persistent
 * context the state cannot be read after the browser disconnects. So the state
 * in memory at the moment of disconnect is the LAST read, up to one interval
 * old, and that is the honest staleness bound of the saved profile.
 */

import { readFileSync, statSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { LOGIN_SNAPSHOT_MS } from './web-login-constants.js';
import { cappedEcho } from './web-login-profile-name.js';
import { sleep } from './web-login-teardown.js';
import type { PwBrowser, PwContext } from './playwright-loader.js';

export interface DisconnectWatch {
  /** True once the browser has disconnected. */
  readonly closed: () => boolean;
  /** Resolves at the disconnect, so the wait can wake on it rather than on the interval. */
  readonly whenClosed: Promise<void>;
}

/**
 * Watch for the user closing the window, from the moment the browser is up —
 * before any other await, because `disconnected` is not replayed.
 *
 * `isConnected()` is consulted FIRST: a browser that is already gone must fail
 * fast rather than run out the timeout, and there is no event left to wait for.
 * Both members are optional on `PwBrowser`, so a browser that cannot report
 * either is treated as never disconnecting — the pre-existing behaviour.
 */
export function watchDisconnect(browser: PwBrowser): DisconnectWatch {
  let closed = browser.isConnected?.() === false;
  let settleClosed: () => void = () => undefined;
  const whenClosed = new Promise<void>((settle) => {
    settleClosed = settle;
  });
  if (closed) {
    settleClosed();
  } else {
    browser.on?.('disconnected', () => {
      closed = true;
      settleClosed();
    });
  }
  return { closed: () => closed, whenClosed };
}

export interface CaptureResult {
  /** True when the wait ended because the user closed the window. */
  readonly closed: boolean;
  /** True when at least one in-memory read SUCCEEDED. */
  readonly captured: boolean;
  /** The last successful read. Meaningless unless `captured`. */
  readonly snapshot: unknown;
  /**
   * The last read failure that happened while the browser was STILL CONNECTED —
   * the one the disconnect cannot explain. Null when every failure coincided
   * with (or followed) the close.
   */
  readonly readErrorWhileOpen: string | null;
}

/**
 * Read the session into memory every `LOGIN_SNAPSHOT_MS` until the user closes
 * the window, and report how it ended plus the last successful read.
 *
 * MONOTONIC deadline: on wall-clock time a backward NTP/DST/VM-resume step
 * could move the deadline away faster than `now()` advances, and an abandoned
 * login would hold a headed browser open for the rest of the machine's uptime.
 */
export async function snapshotUntilClosed(
  context: PwContext,
  disconnect: DisconnectWatch,
  deadline: number
): Promise<CaptureResult> {
  let captured = false;
  let snapshot: unknown = null;
  let readErrorWhileOpen: string | null = null;
  for (;;) {
    const read = await readSession(context);
    if (read.ok) {
      captured = true;
      snapshot = read.state;
    }
    if (disconnect.closed()) {
      return { closed: true, captured, snapshot, readErrorWhileOpen };
    }
    // A failed read the CLOSE cannot explain: the browser is still connected
    // and the error is not Playwright's own "it is gone".
    //
    // The check is AFTER the read, not before it, because the rejection can land
    // before the `disconnected` event does.
    if (!read.ok && !read.closedTarget) {
      readErrorWhileOpen = read.error;
    }
    if (performance.now() >= deadline) {
      return { closed: false, captured, snapshot, readErrorWhileOpen };
    }
    // Wakes on the disconnect rather than after the full interval, so closing
    // the window ends the wait without an extra second's delay.
    await Promise.race([sleep(LOGIN_SNAPSHOT_MS), disconnect.whenClosed]);
  }
}

/**
 * One in-memory read of the live session.
 *
 * `storageState()` is called WITHOUT `path`, so the state comes back as an
 * object and is never written anywhere by this call — there is no second
 * on-disk artifact, by construction.
 *
 * The error is CARRIED, not swallowed: a bare `catch {}` made a persistent
 * protocol error indistinguishable from the window closing. It is passed
 * through `cappedEcho` because it is text this module did not author.
 */
interface SessionRead {
  readonly ok: boolean;
  readonly state: unknown;
  /** The failure as the caller may see it: CAPPED. */
  readonly error: string | null;
  /**
   * Whether the failure is the close's own wording. Decided on the RAW message,
   * before `cappedEcho` cuts it: the wording sits past the cap in Playwright's
   * own message, so a check on the capped string would miss it.
   */
  readonly closedTarget: boolean;
}

async function readSession(context: PwContext): Promise<SessionRead> {
  try {
    return { ok: true, state: await context.storageState(), error: null, closedTarget: false };
  } catch (error) {
    const raw = getErrorMessage(error);
    return {
      ok: false,
      state: null,
      error: cappedEcho(raw),
      closedTarget: isClosedTargetError(raw)
    };
  }
}

/**
 * Whether a failed read is EXPLAINED BY THE CLOSE — Playwright's own wording for
 * "the target you asked about is gone" — rather than by a read that genuinely
 * failed while the browser was up.
 */
function isClosedTargetError(raw: string): boolean {
  return /has been closed|Target closed/i.test(raw);
}

/** An empty capture — a parseable storage state with no cookies AND no origins. */
export function isEmptyCapture(snapshot: unknown): boolean {
  if (snapshot === null || typeof snapshot !== 'object') {
    return false;
  }
  const cookies = (snapshot as { cookies?: unknown }).cookies;
  const origins = (snapshot as { origins?: unknown }).origins;
  return (
    Array.isArray(cookies) && cookies.length === 0 && Array.isArray(origins) && origins.length === 0
  );
}

export interface LoginStateCounts {
  readonly bytes: number;
  readonly cookies: number;
  readonly origins: number;
  /** Non-null when the file was written but could not be read back. */
  readonly failure: string | null;
}

/**
 * Size plus cookie/origin COUNTS of the state just written.
 *
 * Counts only: the values are exactly what must not be put in an artifact, and
 * they would be printed to a terminal here. A read-back that fails is REPORTED
 * rather than swallowed. The failure text is OURS, never the parser's: V8
 * quotes the head of its input into `JSON.parse`'s message, and that input is a
 * live session cookie value. The byte count is the diagnostic instead.
 */
export function readStateCounts(path: string): LoginStateCounts {
  let bytes = 0;
  try {
    // Kept outside the parse so an unparseable-but-present file still reports
    // the size it really has.
    bytes = statSync(path).size;
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      cookies?: unknown;
      origins?: unknown;
    };
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.cookies) ||
      !Array.isArray(parsed.origins)
    ) {
      return { bytes, ...unreadable(bytes) };
    }
    return { bytes, cookies: parsed.cookies.length, origins: parsed.origins.length, failure: null };
  } catch {
    return { bytes, ...unreadable(bytes) };
  }
}

/** The one refusal shape, so both unreadable branches read the same. */
function unreadable(bytes: number): { cookies: 0; origins: 0; failure: string } {
  return {
    cookies: 0,
    origins: 0,
    failure: `it is not a readable storage state (${String(bytes)} bytes on disk)`
  };
}
