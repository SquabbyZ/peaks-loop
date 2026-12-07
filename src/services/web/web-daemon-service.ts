/**
 * The `peaks web` daemon: loopback HTTP server, op routing, shutdown
 *
 * One daemon per `(projectRoot, sessionId)` (design §10.2). It binds
 * `127.0.0.1:0` — an OS-assigned port, loopback only — and writes
 * `web/daemon/daemon.json` with pid/port/token/version (tech-doc §1.3).
 *
 * Two deliberate properties:
 *
 *   - **Chromium is acquired lazily**, on the first op that needs a page. A
 *     daemon that launched a browser at boot would make `peaks web status` and
 *     a cold `stop` pay ~700 MB and a process per session for a session
 *     that may never touch a page — and would make AC6's "no browser survives
 *     the session" unverifiable, because booting would already have started
 *     one.
 *   - **`routeOp` is exported and takes the manager as an argument**, so the
 *     whole op surface is testable without a listening socket.
 *
 * The HTTP plumbing lives in `./web-daemon-http`, the envelope helpers in
 * `./web-daemon-envelope`, and the op router in `./web-daemon-route`; their
 * public functions are re-exported here.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { acquireChromium, type AcquiredChromium } from './browser-acquire.js';
import {
  boundedTeardownStep,
  BrowserSessionManager,
  type CloseAllResult
} from './browser-session-manager.js';
import { removeDaemonInfo, writeDaemonInfo } from './daemon-registry.js';
import type { PwBrowser } from './playwright-loader.js';
import {
  failureResponse,
  isTransientAcquireFailure,
  reportTeardownFailure,
  succeeded
} from './web-daemon-envelope.js';
import {
  DAEMON_HOST,
  isAuthorized,
  listen,
  parseOpRequest,
  readBody,
  sendJson,
  stopListening
} from './web-daemon-http.js';
import { routeOp } from './web-daemon-route.js';
import { PROTOCOL_VERSION, type WebOpResponse } from './web-protocol.js';

export { DAEMON_HOST, routeOp };

export interface WebDaemonConfig {
  readonly projectRoot: string;
  readonly sessionId: string;
  /** `peaks-loop` version written into `daemon.json`. */
  readonly version: string;
}

export interface RunningWebDaemon {
  readonly port: number;
  readonly token: string;
  /**
   * Close every context, persist each dispatch's `storageState.json`, close the
   * browser process, stop listening and remove `daemon.json`.
   *
   * Returns the teardown result rather than swallowing it: a `storageState.json`
   * that could not be written is silent data loss for S4's login profile (R1).
   */
  readonly close: () => Promise<CloseAllResult>;
}

/**
 * Start the daemon. Resolves once the server is listening and `daemon.json`
 * exists, so the caller (and every poller in `ensureDaemon`) can treat the
 * resolution as "reachable".
 */
export async function startWebDaemon(config: WebDaemonConfig): Promise<RunningWebDaemon> {
  const { projectRoot, sessionId } = config;
  const token = randomBytes(32).toString('hex');
  let browser: PwBrowser | null = null;
  let manager: BrowserSessionManager | null = null;
  let shutdown: Promise<CloseAllResult> | null = null;
  /** Set synchronously by `close()` before it awaits anything. */
  let shuttingDown = false;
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
  let acquireFailure: unknown = null;
  /**
   * The acquisition already under way, so two ops arriving together share one
   * launch instead of both passing the `manager === null` check and starting a
   * browser each — the loser's handle would be overwritten and never closed.
   */
  let acquiring: Promise<AcquiredChromium> | null = null;

  const managerFor = async (): Promise<BrowserSessionManager> => {
    if (acquireFailure !== null) {
      throw acquireFailure;
    }
    if (manager === null) {
      // The shutdown check lives INSIDE the shared promise, so it runs once for
      // every caller waiting on it.
      acquiring ??= (async (): Promise<AcquiredChromium> => {
        let acquired: AcquiredChromium;
        try {
          acquired = await acquireChromium();
        } catch (error) {
          // Only a failure that cannot heal is latched; a transient one is
          // re-attempted on the next op (R5, see the field's docstring).
          if (!isTransientAcquireFailure(error)) {
            acquireFailure = error;
          }
          throw error;
        }
        if (shuttingDown) {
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
      })();
      let acquired: AcquiredChromium;
      try {
        acquired = await acquiring;
      } finally {
        // Released on FAILURE too. Leaving a rejected promise in place meant
        // every later op awaited it and re-threw the same error without ever
        // retrying, so a transient failure was permanent in practice whatever
        // the latch did (R5).
        acquiring = null;
      }
      browser = acquired.browser;
      manager = new BrowserSessionManager(acquired.browser, { projectRoot, sessionId });
    }
    return manager;
  };

  const close = async (): Promise<CloseAllResult> => {
    shuttingDown = true;
    if (shutdown !== null) {
      return shutdown;
    }
    shutdown = (async (): Promise<CloseAllResult> => {
      const closed: CloseAllResult =
        manager === null ? { closedContexts: 0, stateWriteFailures: [] } : await manager.closeAll();
      if (browser !== null) {
        // Closing the browser ends the chromium process. Without this the
        // daemon could record a clean stop while the browser outlived it —
        // the exact false pass AC6 is written against.
        await boundedTeardownStep(browser.close(), 'browser.close').catch(reportTeardownFailure);
      }
      await boundedTeardownStep(stopListening(server), 'stopListening').catch(
        reportTeardownFailure
      );
      removeDaemonInfo(projectRoot, sessionId);
      return closed;
    })();
    return shutdown;
  };

  const server = createServer((request, response) => {
    void handleRequest(request, response).catch((error: unknown) => {
      sendJson(response, 500, failureResponse(error));
    });
  });

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = request.url ?? '';
    // `/health` is unauthenticated by contract (tech-doc §1.3): it answers
    // liveness, and the caller already proved ownership by reading daemon.json.
    if (request.method === 'GET' && url === '/health') {
      sendJson(response, 200, { ok: true });
      return;
    }
    if (request.method !== 'POST' || url !== '/op') {
      sendJson(response, 404, failureResponse(new Error('WEB_DAEMON_NOT_FOUND: no such endpoint')));
      return;
    }
    if (!isAuthorized(request, token)) {
      sendJson(
        response,
        401,
        failureResponse(new Error('WEB_DAEMON_UNAUTHORIZED: bad or missing bearer token'))
      );
      return;
    }
    const request_ = parseOpRequest(await readBody(request));
    if (request_ === null) {
      sendJson(
        response,
        400,
        failureResponse(new Error('WEB_DAEMON_BAD_REQUEST: body is not a WebOpRequest'))
      );
      return;
    }
    if (request_.op === 'whoami') {
      // The ownership proof `stopDaemon` needs, answered from this process's
      // own identity. Handled here rather than in `routeOp` for the same reason
      // `stop` is: it must answer without ever acquiring a browser, and only the
      // daemon knows who it is. It sits behind the bearer check above, which is
      // what makes it evidence and `/health` not.
      sendJson(response, 200, succeeded({ pid: process.pid, projectRoot, sessionId }));
      return;
    }
    if (request_.op === 'stop') {
      // Answer FIRST, then tear down: the caller must learn that the stop was
      // accepted even though the socket is about to disappear.
      sendJson(response, 200, {
        ok: true,
        data: null,
        code: null,
        message: null,
        warnings: [],
        nextActions: []
      } satisfies WebOpResponse);
      response.once('finish', () => {
        void close()
          .catch((error: unknown) => {
            process.stderr.write(`peaks web: daemon shutdown failed: ${getErrorMessage(error)}\n`);
          })
          .then(() => {
            // Re-raise the signal instead of exiting here: `daemon-entry.ts`'s
            // handler is the single place that ends the process, so the
            // graceful HTTP path and an OS signal take the same route. In a
            // test (no listener) this is a no-op and the teardown above is
            // what the assertions see.
            process.emit('SIGTERM');
          });
      });
      return;
    }
    sendJson(response, 200, await routeOp(request_.op, request_.args, managerFor));
  }

  const port = await listen(server);
  writeDaemonInfo(projectRoot, sessionId, {
    protocolVersion: PROTOCOL_VERSION,
    pid: process.pid,
    port,
    token,
    version: config.version,
    projectRoot,
    sessionId,
    startedAt: new Date().toISOString()
  });
  // One line per boot, on the daemon's stderr (= `daemon.log`). It is the only
  // surviving record of how many daemons have started for this session:
  // `daemon.json` holds the LAST writer, so a second, racing daemon would
  // otherwise leave no trace beyond an orphaned port.
  process.stderr.write(
    `peaks web daemon listening on ${DAEMON_HOST}:${String(port)} (pid ${String(process.pid)}, session ${sessionId})\n`
  );
  return { port, token, close };
}
