/**
 *
 * The CLI process is short-lived; the daemon is not. `ensureDaemon` is the
 * whole cold-start/warm path from tech-doc §1.4. The lock exists because Q10
 * lets the orchestrator and a sub-agent call `peaks web` concurrently in the
 * same session — without it, two daemons would race into the same session key
 * and Q8 ("one browser process per session") would be violated.
 *
 * The spawn/entry-path helpers live in `./daemon-supervisor-spawn`, the stop
 * path in `./daemon-supervisor-stop`, and the shared timeouts in
 * `./daemon-supervisor-timing`; all public functions are re-exported here.
 */
import { spawn } from 'node:child_process';
import { getErrorMessage } from 'peaks-loop-shared/result';

import {
  acquireSpawnLock,
  isProcessAlive,
  readDaemonInfo,
  releaseSpawnLock,
  removeDaemonInfo
} from './daemon-registry.js';
import { cliEntryPath, interpreterArgs, spawnDaemon } from './daemon-supervisor-spawn.js';
import { delay, READY_POLL_MS, READY_TIMEOUT_MS } from './daemon-supervisor-timing.js';
import { WebDaemonClient } from './web-client.js';
import type { WebDaemonInfo } from './web-protocol.js';

export {
  cliEntryPath,
  daemonEntryPath,
  daemonSpawnCommand,
  interpreterArgs,
  spawnDaemon,
  supportsImportFlag
} from './daemon-supervisor-spawn.js';
export { stopDaemon, type StopDaemonResult } from './daemon-supervisor-stop.js';

/**
 * Return a healthy daemon for this `(projectRoot, sessionId)`, spawning one only
 * when the session has none. A record whose pid is GONE is replaced (a stale
 * file from a SIGKILLed parent, R3); a record whose pid is ALIVE is never
 * replaced, even when `/health` does not answer — see `DaemonProbe`.
 *
 * Cold start is **double-checked locking**: the record, its pid liveness and
 * `/health` are re-probed AFTER the lock is acquired, with the same oracle the
 * pre-lock check used, and the lock is held across the spawn AND the readiness
 * wait. Q10 lets the orchestrator and a sub-agent call
 * `peaks web` at the same moment, and `spawnDaemon` returns as soon as `spawn()`
 * does, so releasing the lock there left the whole ~20 s startup window
 * unprotected: both callers would see no daemon, take the lock in turn, and
 * launch a browser each — two processes per session in violation of Q8, one of
 * them unreachable by `peaks web stop`. With the lock held, the loser waits for
 * the winner's daemon instead of spawning its own.
 */
export async function ensureDaemon(projectRoot: string, sessionId: string): Promise<WebDaemonInfo> {
  const existing = await probeDaemon(projectRoot, sessionId);
  if (existing.state === 'healthy') {
    return existing.info;
  }

  const holdsLock = acquireSpawnLock(projectRoot, sessionId);
  try {
    // Double check under the lock: the winner may have started a daemon while
    // this caller was waiting to acquire it.
    const late = await probeDaemon(projectRoot, sessionId);
    if (late.state === 'healthy') {
      return late.info;
    }
    // ONLY an absent daemon may be replaced. `unreachable` is a LIVE pid whose
    // `/health` missed a 500 ms budget — a daemon blocked in `spawnSync`'s
    // chromium install or in a synchronous `snap` prune, not a dead one.
    // Deleting its record would make it unreachable by every verb, and spawning
    // here would put two daemons (and two browsers) behind one session key, a
    // direct Q8 violation. So this branch waits for the incumbent instead.
    if (late.state === 'absent' && holdsLock) {
      removeDaemonInfo(projectRoot, sessionId);
      spawnDaemon(projectRoot, sessionId);
    }

    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const info = await probeDaemon(projectRoot, sessionId);
      if (info.state === 'healthy') {
        return info.info;
      }
      await delay(READY_POLL_MS);
    }
    throw new Error(
      `WEB_DAEMON_TIMEOUT: no healthy peaks web daemon for session ${sessionId} within ${READY_TIMEOUT_MS} ms` +
        (late.state === 'unreachable'
          ? ` (pid ${String(late.info.pid)} is alive but not answering /health)`
          : '')
    );
  } finally {
    if (holdsLock) {
      releaseSpawnLock(projectRoot, sessionId);
    }
  }
}

/**
 * What this session currently holds. Three states, because "no answer" and "no
 * process" are not the same fact and only one of them is safe to replace:
 *
 *   - `absent`      — no record, or the recorded pid is gone. Replaceable.
 *   - `healthy`     — pid alive and `/health` answers. Reusable.
 *   - `unreachable` — pid ALIVE, `/health` did not answer inside
 *     `HEALTH_TIMEOUT_MS`. NOT replaceable and NOT de-recordable: the process is
 *     still running, and the record is the only handle on it.
 *
 * Process liveness is checked FIRST and unconditionally: a `/health` miss alone
 * is evidence of slowness, not of death, and treating it as death is what let a
 * live daemon be de-recorded and duplicated.
 */
type DaemonProbe =
  | { readonly state: 'absent' }
  | { readonly state: 'healthy'; readonly info: WebDaemonInfo }
  | { readonly state: 'unreachable'; readonly info: WebDaemonInfo };

async function probeDaemon(projectRoot: string, sessionId: string): Promise<DaemonProbe> {
  const info = readDaemonInfo(projectRoot, sessionId);
  if (info === null || !isProcessAlive(info.pid)) {
    return { state: 'absent' };
  }
  if (await new WebDaemonClient(info).health()) {
    return { state: 'healthy', info };
  }
  return { state: 'unreachable', info };
}

/**
 * Best-effort registration with the existing sub-agent shutdown registry
 * (Q7 / tech-doc §7.3).
 *
 * The entry point is `cliEntryPath()`, not `process.argv[1]`: this is called by
 * the daemon, whose `argv[1]` is the daemon entry, so using it spawned a second
 * daemon-entry with CLI arguments instead of registering anything (R8).
 *
 * Registration failing is non-fatal — the caller keeps running — but it must
 * not be silent: the daemon's stderr is `web/daemon/daemon.log`
 * (see `spawnDaemon`), so a spawn failure is written there. A detached child
 * whose `error` event has no listener would otherwise crash the daemon.
 */
export function registerWithParent(daemonPid: number, dispatchId: string): void {
  const report = (reason: string): void => {
    process.stderr.write(`peaks web: parent shutdown registration failed: ${reason}\n`);
  };
  let entry: string;
  try {
    entry = cliEntryPath();
  } catch (error) {
    report(getErrorMessage(error));
    return;
  }
  try {
    const child = spawn(
      process.execPath,
      [
        ...interpreterArgs(entry),
        'sub-agent',
        'shutdown',
        'register',
        '--pid',
        String(daemonPid),
        '--name',
        'peaks-web-daemon',
        '--dispatch-id',
        dispatchId
      ],
      { stdio: 'ignore', detached: true, windowsHide: true }
    );
    child.on('error', (error) => {
      report(getErrorMessage(error));
    });
    child.unref();
  } catch (error) {
    report(getErrorMessage(error));
  }
}
