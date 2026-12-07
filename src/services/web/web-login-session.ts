/**
 * One headed login session: snapshot capture while the window is open, publish
 * on close, and bounded teardown. Imported by `web-login-profile.ts`.
 */

import { getErrorMessage } from 'peaks-loop-shared/result';

import { assertUnder, userWebProfilesDir } from './web-artifact-paths.js';
import { discardStaging, publishState } from './web-login-staging.js';
import {
  isEmptyCapture,
  readStateCounts,
  snapshotUntilClosed,
  watchDisconnect,
  type LoginStateCounts
} from './web-login-capture.js';
import { closeBounded } from './web-login-teardown.js';
import type { PwBrowser } from './playwright-loader.js';
import type { WebLoginOptions } from './web-login-types.js';

export interface LoginSessionResult {
  closed: boolean;
  captured: boolean;
  emptyCapture: boolean;
  state: LoginStateCounts | null;
  readErrorWhileOpen: string | null;
  failure: { code: string; message: string } | null;
}

/** Publish a captured snapshot unless it is empty; report empty capture + state. */
function publishCapturedState(
  statePath: string,
  snapshot: unknown,
  warnings: string[]
): { emptyCapture: boolean; state: LoginStateCounts | null } {
  // The write site's own guard, on top of the one `resolveProfileName`
  // already ran on the directory.
  assertUnder(statePath, userWebProfilesDir());
  // Nothing captured is not a session: publishing it would replace a working
  // profile with an empty one AND report a login that did not happen as a
  // success. What counts as nothing is BOTH arrays empty: an origins-only
  // state is a localStorage session, not an empty capture.
  if (isEmptyCapture(snapshot)) {
    return { emptyCapture: true, state: null };
  }
  publishState(statePath, snapshot, warnings);
  const state = readStateCounts(statePath);
  if (state.failure !== null) {
    warnings.push(`the storage state at ${statePath} could not be read back: ${state.failure}`);
  }
  return { emptyCapture: false, state };
}

interface LoginSessionInput {
  browser: PwBrowser;
  options: WebLoginOptions;
  profile: string;
  statePath: string;
  deadline: number;
  timeoutMs: number;
  warnings: string[];
}

/** Drive one headed login session; every post-launch failure becomes a code. */
export async function runLoginSession(input: LoginSessionInput): Promise<LoginSessionResult> {
  const { browser, options, profile, statePath, deadline, timeoutMs, warnings } = input;
  let closed = false;
  let captured = false;
  let emptyCapture = false;
  let failure: { code: string; message: string } | null = null;
  let state: LoginStateCounts | null = null;
  let readErrorWhileOpen: string | null = null;
  try {
    // The disconnect listener is attached BEFORE the first await: `disconnected`
    // is not replayed, so a browser that dies while the context or the page is
    // being created would otherwise be missed.
    const disconnect = watchDisconnect(browser);
    const context = await browser.newContext({ acceptDownloads: false });
    await context.newPage();
    options.announce();
    const result = await snapshotUntilClosed(context, disconnect, deadline);
    closed = result.closed;
    captured = result.captured;
    readErrorWhileOpen = result.readErrorWhileOpen;
    // What is in memory IS what was captured: a session never read is never
    // written, whatever else happened.
    if (result.closed && result.captured) {
      const published = publishCapturedState(statePath, result.snapshot, warnings);
      emptyCapture = published.emptyCapture;
      state = published.state;
    }
  } catch (error) {
    failure = { code: 'WEB_LOGIN_FAILED', message: getErrorMessage(error) };
    if (captured) {
      warnings.push(
        `the session captured for profile "${profile}" was NOT written; this run did not ` +
          `modify ${statePath}`
      );
    }
  } finally {
    // Teardown stays non-blocking but never silent, and it is BOUNDED so a
    // wedged close cannot pin the process.
    await closeBounded(browser, timeoutMs, warnings);
    // Every path out: published, refused, empty, timed out, never captured, or
    // thrown. A staging file holds live cookies and must never outlive this run.
    discardStaging(statePath, warnings);
  }

  return { closed, captured, emptyCapture, state, readErrorWhileOpen, failure };
}
