/**
 * The persistent login profile — its headed login driver.
 *
 * The PATH GUARD (name validation) lives in `web-login-profile-name.ts`; the
 * session CAPTURE and bounded TEARDOWN live in their own sibling modules. This
 * file owns the headed login itself.
 *
 * THE INTERACTION PROTOCOL (user decision, 2026-09-10 — it REPLACED an explicit
 * `login.confirmed` file):
 *
 *   - "Done" is the user CLOSING THE HEADED WINDOW. It is the only signal that
 *     does not ask the user to do something they would not otherwise do, and
 *     `browser.on('disconnected')` is what the wait ends on.
 *   - The capture is IN MEMORY, and that is a hard constraint, not a preference:
 *     with a non-persistent context the context is gone the moment the browser
 *     disconnects. Verified on the pinned playwright@1.63.0:
 *     `context.storageState()` after disconnect throws "Target page, context or
 *     browser has been closed". So the state is read INTO THIS PROCESS every
 *     `LOGIN_SNAPSHOT_MS` while the window is open, and written to
 *     `storageState.json` EXACTLY ONCE, at the moment of disconnect.
 *   - The publish is ATOMIC; it lives in `web-login-staging.ts`. The bytes land
 *     in a staging sibling IN THE SAME PROFILE DIRECTORY and a `renameSync`
 *     linearizes them onto `storageState.json`, so the previous profile is
 *     untouched unless that rename succeeds. The staging name is PER-RUN
 *     (`storageState.json.<pid>.staging`) because a fixed one let two concurrent
 *     logins on one profile install each other's bytes. An unclosed or
 *     never-captured login publishes NOTHING at all.
 *   - An EMPTY capture is not a session. A run that captured NOTHING — no
 *     cookies AND no origins — writes nothing and fails. A state that holds only
 *     `origins` (a session kept in localStorage) IS a session and is published.
 *   - The persisted state can be up to one snapshot interval STALE: a cookie set
 *     in the last second before the window is closed may be missing.
 *   - The wait is bounded by a MONOTONIC deadline (`LOGIN_TIMEOUT_MS`) taken
 *     BEFORE the launch — so launch, context and page creation SPEND that budget
 *     rather than sitting outside it — and the teardown is bounded too, so
 *     neither an abandoned login nor a `browser.close()` that never settles can
 *     hold the process (or a browser process) open for the rest of the machine's
 *     uptime.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { loadPlaywright } from './playwright-loader.js';
import {
  LOGIN_TIMEOUT_MS,
  PROFILE_DIR_MODE,
  STATE_UNREADABLE_CODE
} from './web-login-constants.js';
import { resolveProfileName, webProfileDir } from './web-login-profile-name.js';
import type { LoginStateCounts } from './web-login-capture.js';
import { runLoginSession, type LoginSessionResult } from './web-login-session.js';
import type { WebLoginOptions, WebLoginOutcome } from './web-login-types.js';

export {
  PROFILE_NAME_RE,
  cappedEcho,
  loginStorageStatePath,
  resolveProfileName,
  webProfileDir
} from './web-login-profile-name.js';
export type { WebLoginOptions, WebLoginOutcome } from './web-login-types.js';

/**
 * Open the headed browser, read the session into memory while the user works,
 * and persist it when the user closes the window.
 *
 * Everything that happens once the browser is up comes back as `ok: false` with
 * a code rather than a throw. A failure BEFORE that point — an invalid name, an
 * unresolvable Playwright, a launch that will not start — does throw, because
 * there is no browser to tear down and no outcome to describe; the CLI renders
 * it with the same code and the same envelope shape, so the caller sees one
 * contract either way.
 */
/** Assemble a post-launch failure outcome (zeroed stats). */
function failureOutcome(
  code: string,
  message: string,
  profile: string,
  { statePath, warnings }: { statePath: string; warnings: string[] }
): WebLoginOutcome {
  return {
    ok: false,
    code,
    message,
    profile,
    storageStatePath: statePath,
    ...zeroStats(),
    warnings
  };
}

interface OutcomeInput {
  session: LoginSessionResult;
  stats: LoginStateCounts;
  profile: string;
  statePath: string;
  timeoutMs: number;
  warnings: string[];
}

/** Map the finished session onto the public outcome contract. */
function buildLoginOutcome(input: OutcomeInput): WebLoginOutcome {
  const { session, stats, profile, statePath, warnings } = input;
  if (session.failure !== null) {
    return failureOutcome(session.failure.code, session.failure.message, profile, {
      statePath,
      warnings
    });
  }
  if (!session.closed) {
    return notClosedOutcome(profile, statePath, input.timeoutMs, warnings);
  }
  if (!session.captured) {
    return noSnapshotOutcome(session, profile, statePath, warnings);
  }
  if (session.emptyCapture) {
    return emptyCaptureOutcome(profile, statePath, warnings);
  }
  return {
    ok: true,
    // The write landed, so this is not a failure — but an unreadable capture is
    // not a clean success either, and `ok: true, cookies: 0` alone reads as one.
    // The code is what an ok-only consumer cannot miss.
    code: stats.failure === null ? '' : STATE_UNREADABLE_CODE,
    message: '',
    profile,
    storageStatePath: statePath,
    bytes: stats.bytes,
    cookies: stats.cookies,
    origins: stats.origins,
    warnings
  };
}

function notClosedOutcome(
  profile: string,
  statePath: string,
  timeoutMs: number,
  warnings: string[]
): WebLoginOutcome {
  return failureOutcome(
    'WEB_LOGIN_NOT_CLOSED',
    `the headed browser for profile "${profile}" was not closed within ` +
      `${String(Math.round(timeoutMs / 1000))} s, so no storage state was written`,
    profile,
    { statePath, warnings }
  );
}

function noSnapshotOutcome(
  session: LoginSessionResult,
  profile: string,
  statePath: string,
  warnings: string[]
): WebLoginOutcome {
  // The window closed, but no snapshot was ever taken — nothing was captured,
  // so there is nothing to save and nothing that would make an empty file
  // look like a session.
  //
  // WHY, though, is not always "it closed": a `storageState()` that keeps
  // failing while the browser is still up — a protocol error, a wedged
  // context — used to be swallowed by a bare `catch` and reported as a close,
  // forever, with the real cause never surfaced. `readErrorWhileOpen` is only
  // set for a read that failed with the browser STILL CONNECTED and with an
  // error that is not the close's own "Target … has been closed", so a close
  // cannot be mistaken for it — in either ordering.
  const why =
    session.readErrorWhileOpen === null
      ? 'closed before its session could be read'
      : `never returned a readable session (every attempt failed while it was open: ${session.readErrorWhileOpen})`;
  return failureOutcome(
    'WEB_LOGIN_NO_SNAPSHOT',
    `the headed browser for profile "${profile}" ${why}, so no storage state was written`,
    profile,
    { statePath, warnings }
  );
}

function emptyCaptureOutcome(
  profile: string,
  statePath: string,
  warnings: string[]
): WebLoginOutcome {
  // The window closed and a state WAS read, but it holds NOTHING — neither
  // cookies nor origins. For a verb whose whole purpose is persisting a
  // session that is not a success, and writing it would replace a working
  // profile with a useless one. Nothing was published.
  return failureOutcome(
    'WEB_LOGIN_EMPTY_SNAPSHOT',
    `the headed browser for profile "${profile}" was closed but the captured session holds ` +
      'neither cookies nor origins, so no storage state was written — that is not a login',
    profile,
    { statePath, warnings }
  );
}

export async function runHeadedLogin(options: WebLoginOptions): Promise<WebLoginOutcome> {
  const profile = resolveProfileName(options.profile);
  const dir = webProfileDir(profile);
  const statePath = join(dir, 'storageState.json');
  const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS;
  // Taken BEFORE the launch: the bound covers the whole command, not just the
  // wait. Launch, context and page creation are time the user is not getting
  // back, and a claim about not holding a browser open forever has to include
  // them.
  const deadline = performance.now() + timeoutMs;

  const warnings: string[] = [];
  mkdirSync(dir, { recursive: true, mode: PROFILE_DIR_MODE });

  const playwright = await loadPlaywright();
  const browser = await playwright.chromium.launch({ headless: false });
  const session = await runLoginSession({
    browser,
    options,
    profile,
    statePath,
    deadline,
    timeoutMs,
    warnings
  });

  const stats = session.state ?? { bytes: 0, cookies: 0, origins: 0, failure: null };
  return buildLoginOutcome({ session, stats, profile, statePath, timeoutMs, warnings });
}

function zeroStats(): { bytes: number; cookies: number; origins: number } {
  return { bytes: 0, cookies: 0, origins: 0 };
}
