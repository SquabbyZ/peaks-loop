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

import type { BrowserSessionManager, CloseAllResult } from './browser-session-manager.js';
import { writeDaemonInfo } from './daemon-registry.js';
import { failureResponse, succeeded } from './web-daemon-envelope.js';
import {
  DAEMON_HOST,
  isAuthorized,
  listen,
  parseOpRequest,
  readBody,
  sendJson
} from './web-daemon-http.js';
import { routeOp } from './web-daemon-route.js';
import { PROTOCOL_VERSION, type WebOpResponse } from './web-protocol.js';
import { acquireManager, closeDaemon, createDaemonState } from './web-daemon-state.js';

export { DAEMON_HOST, routeOp };

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_INTERNAL_SERVER_ERROR = 500;
const TOKEN_BYTES = 32;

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
 * Answer the `stop` op FIRST, then tear down: the caller must learn that the
 * stop was accepted even though the socket is about to disappear.
 */
function scheduleStop(response: ServerResponse, close: () => Promise<CloseAllResult>): void {
  sendJson(response, HTTP_OK, {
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
        // handler is the single place that ends the process, so the graceful
        // HTTP path and an OS signal take the same route. In a test (no
        // listener) this is a no-op and the teardown above is what the
        // assertions see.
        process.emit('SIGTERM');
      });
  });
}

interface RequestContext {
  readonly token: string;
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly managerFor: () => Promise<BrowserSessionManager>;
  readonly close: () => Promise<CloseAllResult>;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  ctx: RequestContext
): Promise<void> {
  const url = request.url ?? '';
  // `/health` is unauthenticated by contract (tech-doc §1.3): it answers
  // liveness, and the caller already proved ownership by reading daemon.json.
  if (request.method === 'GET' && url === '/health') {
    sendJson(response, HTTP_OK, { ok: true });
    return;
  }
  if (request.method !== 'POST' || url !== '/op') {
    sendJson(
      response,
      HTTP_NOT_FOUND,
      failureResponse(new Error('WEB_DAEMON_NOT_FOUND: no such endpoint'))
    );
    return;
  }
  if (!isAuthorized(request, ctx.token)) {
    sendJson(
      response,
      HTTP_UNAUTHORIZED,
      failureResponse(new Error('WEB_DAEMON_UNAUTHORIZED: bad or missing bearer token'))
    );
    return;
  }
  const request_ = parseOpRequest(await readBody(request));
  if (request_ === null) {
    sendJson(
      response,
      HTTP_BAD_REQUEST,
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
    sendJson(
      response,
      HTTP_OK,
      succeeded({ pid: process.pid, projectRoot: ctx.projectRoot, sessionId: ctx.sessionId })
    );
    return;
  }
  if (request_.op === 'stop') {
    scheduleStop(response, ctx.close);
    return;
  }
  sendJson(response, HTTP_OK, await routeOp(request_.op, request_.args, ctx.managerFor));
}

/**
 * Start the daemon. Resolves once the server is listening and `daemon.json`
 * exists, so the caller (and every poller in `ensureDaemon`) can treat the
 * resolution as "reachable".
 */
export async function startWebDaemon(config: WebDaemonConfig): Promise<RunningWebDaemon> {
  const { projectRoot, sessionId } = config;
  const token = randomBytes(TOKEN_BYTES).toString('hex');
  const state = createDaemonState();

  const managerFor = (): Promise<BrowserSessionManager> =>
    acquireManager(state, projectRoot, sessionId);

  const server = createServer((request, response) => {
    void handleRequest(request, response, {
      token,
      projectRoot,
      sessionId,
      managerFor,
      close: () => closeDaemon(state, projectRoot, sessionId, server)
    }).catch((error: unknown) => {
      sendJson(response, HTTP_INTERNAL_SERVER_ERROR, failureResponse(error));
    });
  });

  const close = (): Promise<CloseAllResult> => closeDaemon(state, projectRoot, sessionId, server);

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
