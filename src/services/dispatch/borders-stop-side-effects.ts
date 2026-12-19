/**
 * Stop side effects for a record stopped by a border violation: unregister the
 * active-dispatch index entry, best-effort lease release, and terminate a
 * detached child. These are border enforcement only, not a cancel-propagation
 * check.
 */
import { execFileSync } from 'node:child_process';

import { unregisterActiveDispatch } from './active-dispatch-index.js';
import { tryAutoReleaseLease } from './dispatch-record-lease.js';
import { POSIX_KILL_BINARY, taskkillBinary } from './host-binaries.js';
import { verifyPidIdentity } from './borders-pid-identity.js';
import { readDetachedPidSignal } from './dispatch-detached-pid.js';
import type { DispatchRecord } from './dispatch-record-types.js';

export interface TerminateDetachedInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly kill?: (pid: number) => void;
  /** Injectable exec seam used by the default kill branch (absolute binaries). */
  readonly execFile?: DetachedKillExec;
  /** Expected vendor binary name, used for the cross-platform identity check. */
  readonly vendor?: string;
  /** Injectable identity probe; when absent the fail-closed platform check runs. */
  readonly verifyPid?: (pid: number) => boolean;
}

export interface DetachedKillExecOptions {
  readonly stdio: 'ignore';
  readonly windowsHide: boolean;
}

export type DetachedKillExec = (
  file: string,
  args: readonly string[],
  options: DetachedKillExecOptions
) => void;

/** Best-effort side-effect runner; returns false instead of throwing. */
export function bestEffort(action: () => void): boolean {
  try {
    action();
    return true;
  } catch (error) {
    void error;
    return false;
  }
}

function defaultKillExec(file: string, args: readonly string[]): void {
  execFileSync(file, args, { stdio: 'ignore', windowsHide: true });
}

function defaultKill(pid: number, exec: DetachedKillExec = defaultKillExec): void {
  if (process.platform === 'win32') {
    exec(taskkillBinary(), ['/T', '/F', '/PID', String(pid)], {
      stdio: 'ignore',
      windowsHide: true
    });
    return;
  }
  try {
    exec(POSIX_KILL_BINARY, ['-TERM', String(pid)], {
      stdio: 'ignore',
      windowsHide: true
    });
  } catch (error) {
    void error;
    exec(POSIX_KILL_BINARY, ['-KILL', String(pid)], {
      stdio: 'ignore',
      windowsHide: true
    });
  }
}

function defaultVerifyPid(pid: number, vendor: string | undefined): boolean {
  return verifyPidIdentity(pid, vendor);
}

/**
 * Terminate a detached child whose pid signal is recorded under the session's
 * detached runtime dir. The caller only invokes it for detached records.
 */
export function terminateDetachedChild(input: TerminateDetachedInput): {
  terminated: boolean;
  pid: number | null;
} {
  const signal = readDetachedPidSignal(input.projectRoot, input.sessionId, input.requestId);
  const pid = signal.pid;
  if (pid === null || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
    return { terminated: false, pid: null };
  }
  const verify =
    input.verifyPid ?? ((candidate: number) => defaultVerifyPid(candidate, input.vendor));
  if (!verify(pid)) return { terminated: false, pid };
  const kill =
    input.kill ??
    ((candidate: number) => defaultKill(candidate, input.execFile ?? defaultKillExec));
  return { terminated: bestEffort(() => kill(pid)), pid };
}

/** Apply the post-stop side effects that fit the existing lifecycle. */
export function applyStopSideEffects(input: {
  record: DispatchRecord;
  recordPath: string;
  projectRoot?: string;
}): void {
  const projectRoot = input.projectRoot;
  if (typeof projectRoot !== 'string' || projectRoot.length === 0) return;
  bestEffort(() =>
    unregisterActiveDispatch({
      projectRoot,
      sessionId: input.record.sessionId,
      recordPath: input.recordPath,
      status: 'failed'
    })
  );
  if (input.record.leaseId !== null) {
    const leaseId = input.record.leaseId;
    bestEffort(() =>
      tryAutoReleaseLease({ projectRoot, sessionId: input.record.sessionId, leaseId })
    );
  }
  if (input.record.mode === 'detached') {
    terminateDetachedChild({
      projectRoot,
      sessionId: input.record.sessionId,
      requestId: input.record.requestId,
      ...(input.record.vendor !== null ? { vendor: input.record.vendor } : {})
    });
  }
}
