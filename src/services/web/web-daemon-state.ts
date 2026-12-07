/**
 * Web daemon mutable state, lazy browser acquisition and shutdown. Split out of
 * `web-daemon-service.ts` to keep that module under the raw-line cap; the HTTP
 * handling and the daemon entry point stay in the parent.
 */

import type { Server } from 'node:http';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { acquireChromium, type AcquiredChromium } from './browser-acquire.js';
import {
  boundedTeardownStep,
  BrowserSessionManager,
  type CloseAllResult
} from './browser-session-manager.js';
import { removeDaemonInfo } from './daemon-registry.js';
import type { PwBrowser } from './playwright-loader.js';
import { isTransientAcquireFailure, reportTeardownFailure } from './web-daemon-envelope.js';
import { stopListening } from './web-daemon-http.js';

/**
 * Mutable daemon state shared by the acquisition and teardown helpers. Kept as
 * one record so the helpers can stay at module scope without a second
 * bookkeeping layer.
 */
export interface DaemonState {
  browser: PwBrowser | null;
  manager: BrowserSessionManager | null;
  shutdown: Promise<CloseAllResult> | null;
  /** Set synchronously by `close()` before it awaits anything. */
  shuttingDown: boolean;
  /**
   * The first PERMANENT acquisition failure, remembered for the daemon's whole
   * lifetime.
   *
   * `managerFor` used to retry on every op, and the `MISSING_EXECUTABLE` branch
   * of `acquireChromium` re-ran `playwright install chromium` — a blocking,
   * network-touching `spawnSync`. One attempt per daemon lifetime, then fail
   * fast, is still right for a failure that cannot heal (`PLAYWRIGHT_NOT_
   * RESOLVABLE`: nothing on this machine holds the pin).
   *
   * It is NOT right for a failure the next minute can fix (R5). `WEB_INSTALL_
   * BUSY` is "someone else is downloading right now"; `WEB_INSTALL_REQUIRED` is
   * "the user has not run `peaks web install` yet". Latching either poisoned the
   * daemon for its whole life: after the CLI's install finished successfully,
   * every browser op still failed until the daemon was stopped. Those codes are
   * re-attempted instead — and re-attempting is now cheap, because acquisition
   * spawns nothing (R3).
   */
  acquireFailure: unknown;
  /**
   * The acquisition already under way, so two ops arriving together share one
   * launch instead of both passing the `manager === null` check and starting a
   * browser each — the loser's handle would be overwritten and never closed.
   */
  acquiring: Promise<AcquiredChromium> | null;
}

export function createDaemonState(): DaemonState {
  return {
    browser: null,
    manager: null,
    shutdown: null,
    shuttingDown: false,
    acquireFailure: null,
    acquiring: null
  };
}

/**
 * The acquisition promise shared by concurrent ops. The shutdown check lives
 * INSIDE the shared promise, so it runs once for every caller waiting on it.
 */
async function launchChromium(state: DaemonState): Promise<AcquiredChromium> {
  let acquired: AcquiredChromium;
  try {
    acquired = await acquireChromium();
  } catch (error) {
    // Only a failure that cannot heal is latched; a transient one is
    // re-attempted on the next op (R5, see the field's docstring).
    if (!isTransientAcquireFailure(error)) {
      state.acquireFailure = error;
    }
    throw error;
  }
  if (state.shuttingDown) {
    // `close()` ran while chromium was launching, so it snapshotted
    // `browser === null` and would never close this one. Without this the
    // op returns into a daemon that is about to `process.exit(0)`, and
    // the fresh chromium outlives it — AC6's false pass.
    await acquired.browser.close();
    throw new Error(
      'WEB_DAEMON_SHUTTING_DOWN: the daemon is closing; the acquired browser was closed'
    );
  }
  return acquired;
}

export async function acquireManager(
  state: DaemonState,
  projectRoot: string,
  sessionId: string
): Promise<BrowserSessionManager> {
  if (state.acquireFailure !== null) {
    throw state.acquireFailure instanceof Error
      ? state.acquireFailure
      : new Error(getErrorMessage(state.acquireFailure));
  }
  if (state.manager === null) {
    state.acquiring ??= launchChromium(state);
    let acquired: AcquiredChromium;
    try {
      acquired = await state.acquiring;
    } finally {
      // Released on FAILURE too. Leaving a rejected promise in place meant
      // every later op awaited it and re-threw the same error without ever
      // retrying, so a transient failure was permanent in practice whatever
      // the latch did (R5).
      state.acquiring = null;
    }
    state.browser = acquired.browser;
    state.manager = new BrowserSessionManager(acquired.browser, { projectRoot, sessionId });
  }
  return state.manager;
}

export async function closeDaemon(
  state: DaemonState,
  projectRoot: string,
  sessionId: string,
  server: Server
): Promise<CloseAllResult> {
  state.shuttingDown = true;
  if (state.shutdown !== null) {
    return state.shutdown;
  }
  state.shutdown = (async (): Promise<CloseAllResult> => {
    const closed: CloseAllResult =
      state.manager === null
        ? { closedContexts: 0, stateWriteFailures: [] }
        : await state.manager.closeAll();
    if (state.browser !== null) {
      // Closing the browser ends the chromium process. Without this the
      // daemon could record a clean stop while the browser outlived it —
      // the exact false pass AC6 is written against.
      await boundedTeardownStep(state.browser.close(), 'browser.close').catch(
        reportTeardownFailure
      );
    }
    await boundedTeardownStep(stopListening(server), 'stopListening').catch(reportTeardownFailure);
    removeDaemonInfo(projectRoot, sessionId);
    return closed;
  })();
  return state.shutdown;
}
