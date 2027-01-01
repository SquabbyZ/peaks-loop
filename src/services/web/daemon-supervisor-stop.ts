import {
  isProcessAlive,
  readDaemonInfo,
  releaseSpawnLock,
  removeDaemonInfo
} from './daemon-registry.js';
import {
  delay,
  STOP_EXIT_TIMEOUT_MS,
  STOP_POLL_MS,
  STOP_REQUEST_TIMEOUT_MS
} from './daemon-supervisor-timing.js';
import { WebDaemonClient } from './web-client.js';
import type { WebDaemonInfo } from './web-protocol.js';

export interface StopDaemonResult {
  /** Daemons confirmed GONE at return — not merely asked to stop. */
  readonly stopped: number;
  /** Every pid we asked to stop (gracefully or by signal). */
  readonly pids: readonly number[];
  /** Alive but not answering `/health`: recorded, deliberately not signalled. */
  readonly orphanedPids: readonly number[];
}

/**
 * Stop this session's daemon and clear its records. Scoped to
 * `(projectRoot, sessionId)` by construction — another worktree's daemon is
 * untouched (design §10.2).
 *
 * Ownership is proven before asking the process to stop (R6/R7): a planted
 * `daemon.json` naming an unrelated pid must not make `peaks web stop` kill a
 * process the caller does not own, and on Windows `SIGTERM` is
 * `TerminateProcess` with no chance to say "no". `/health` is NOT evidence —
 * it is answered before the auth check, so any unrelated local listener that
 * returns 2xx for a `GET` satisfies it. The proof is an AUTHENTICATED `/op`
 * whose reply reports the very identity the record claims (`isOwnDaemon`): a
 * recycled pid pointing at somebody else's dev server cannot produce it.
 *
 * The graceful path comes FIRST, and it is not a nicety: on Windows a signal
 * cannot be handled, so signalling would terminate the daemon without running
 * its teardown, leaving its chromium process behind — the exact false pass
 * AC6 is written against. `/op {op:'stop'}` lets the daemon close every context,
 * persist storage state, close the browser and exit on its own terms; the
 * signal is only the fallback for a daemon that accepts the request and then
 * fails to leave.
 *
 * An instance that is alive but cannot be proven ours is **not** signalled and
 * **not** de-recorded. Its record is the only handle on a running process:
 * clearing it would leave the daemon and its chromium detached with no verb
 * able to reach them, and would let the next cold start spawn a second daemon
 * beside a live one (Q8). It is reported in `orphanedPids`, and a daemon that
 * survives its own stop request stays recorded too, so `status` and a second
 * `stop` still see it.
 */
export async function stopDaemon(
  projectRoot: string,
  sessionId: string
): Promise<StopDaemonResult> {
  const info = readDaemonInfo(projectRoot, sessionId);
  const pids: number[] = [];
  const orphanedPids: number[] = [];
  if (info !== null && isProcessAlive(info.pid)) {
    const client = new WebDaemonClient(info);
    if (await isOwnDaemon(client, info)) {
      await requestStop(client);
      pids.push(info.pid);
      if (!(await waitForExit(info.pid, STOP_EXIT_TIMEOUT_MS))) {
        try {
          process.kill(info.pid, 'SIGTERM');
        } catch (error: unknown) {
          void error; // It exited between the probe and the signal.
        }
        await waitForExit(info.pid, STOP_EXIT_TIMEOUT_MS);
      }
    } else {
      orphanedPids.push(info.pid);
    }
  }
  // The record survives whenever something live is still behind it.
  if (info === null || !isProcessAlive(info.pid)) {
    removeDaemonInfo(projectRoot, sessionId);
    releaseSpawnLock(projectRoot, sessionId);
  }
  return { stopped: pids.filter((pid) => !isProcessAlive(pid)).length, pids, orphanedPids };
}

/**
 * True only when an authenticated daemon answers with the identity this record
 * claims. `/health` cannot be used for this: it is unauthenticated by contract
 * and answered before the auth check, so "something answered 2xx" is satisfied
 * by any local HTTP server — which is exactly how a stale record turns a
 * recycled pid into a `TerminateProcess`.
 */
async function isOwnDaemon(client: WebDaemonClient, info: WebDaemonInfo): Promise<boolean> {
  try {
    const response = await client.call<{ pid?: unknown; sessionId?: unknown }>(
      'whoami',
      {},
      STOP_REQUEST_TIMEOUT_MS
    );
    const data = response.data;
    return (
      response.ok &&
      typeof data === 'object' &&
      data !== null &&
      data.pid === info.pid &&
      data.sessionId === info.sessionId
    );
  } catch {
    return false;
  }
}

/** Ask the daemon to shut itself down. A refusal or a timeout means "try the signal". */
async function requestStop(client: WebDaemonClient): Promise<void> {
  try {
    await client.call('stop', {}, STOP_REQUEST_TIMEOUT_MS);
  } catch (error: unknown) {
    // Transport-level failure only: the daemon is gone, or its shutdown raced
    // the response. Either way the exit wait decides what actually happened.
    void error;
  }
}

/** True once `pid` has left the process table, false at the deadline. */
async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true;
    }
    await delay(STOP_POLL_MS);
  }
  return !isProcessAlive(pid);
}
