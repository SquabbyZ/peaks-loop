/**
 * Best-effort cleanup side effects after a cancel write: unregister the active
 * dispatch index entry, release a worktree lease, and terminate a detached
 * child with its identity probe and shared kill-wait budget. Split out of
 * cancel-handler.ts for the 300-line cap.
 */
import { unregisterActiveDispatch } from '../dispatch/active-dispatch-index.js';
import { bestEffort, terminateDetachedChild } from '../dispatch/borders-stop-side-effects.js';
import { tryAutoReleaseLease } from '../dispatch/dispatch-record-lease.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import { CANCEL_TERMINATE_WAIT_MS, createCancelKill } from './cancel-kill.js';

export interface CancelSideEffectOptions {
  readonly kill?: (pid: number) => void;
  readonly killFactory?: (waitMs: number) => (pid: number) => void;
  readonly verifyPid?: (pid: number) => boolean;
  readonly releaseLease?: (args: {
    readonly projectRoot: string;
    readonly sessionId: string;
    readonly leaseId: string;
  }) => void;
}

function nextDetachWaitMs(remainingMs: number): number {
  return Math.max(0, Math.min(CANCEL_TERMINATE_WAIT_MS, remainingMs));
}

function resolveDetachedKill(
  options: CancelSideEffectOptions,
  budget: { remaining: number }
): (pid: number) => void {
  if (options.kill !== undefined) return options.kill;
  const waitMs = nextDetachWaitMs(budget.remaining);
  budget.remaining -= waitMs;
  const factory = options.killFactory ?? ((ms: number) => createCancelKill({ waitMs: ms }));
  return factory(waitMs);
}

function resolveSideEffectSession(
  projectRoot: string,
  recordSession: unknown,
  fallback: string
): string {
  const candidate =
    typeof recordSession === 'string' && recordSession.length > 0 ? recordSession : fallback;
  return tryGetSessionDir(projectRoot, candidate).ok ? candidate : fallback;
}

function terminateIfDetached(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly record: Record<string, unknown>;
  readonly options: CancelSideEffectOptions;
  readonly killBudget: { remaining: number };
}): void {
  if (input.record.mode !== 'detached') return;
  const requestId = typeof input.record.requestId === 'string' ? input.record.requestId : '';
  const vendor = typeof input.record.vendor === 'string' ? input.record.vendor : undefined;
  const kill = resolveDetachedKill(input.options, input.killBudget);
  bestEffort(() =>
    terminateDetachedChild({
      projectRoot: input.projectRoot,
      sessionId: input.sessionId,
      requestId,
      ...(vendor !== undefined ? { vendor } : {}),
      kill,
      ...(input.options.verifyPid !== undefined ? { verifyPid: input.options.verifyPid } : {})
    })
  );
}

export function applyCancelSideEffects(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly recordPath: string;
  readonly record: Record<string, unknown>;
  readonly options: CancelSideEffectOptions;
  readonly killBudget: { remaining: number };
}): void {
  const sessionId = resolveSideEffectSession(
    input.projectRoot,
    input.record.sessionId,
    input.sessionId
  );
  bestEffort(() =>
    unregisterActiveDispatch({
      projectRoot: input.projectRoot,
      sessionId,
      recordPath: input.recordPath,
      status: 'cancelled'
    })
  );
  const leaseId = input.record.leaseId;
  if (typeof leaseId === 'string' && leaseId.length > 0) {
    const release = input.options.releaseLease ?? tryAutoReleaseLease;
    bestEffort(() => release({ projectRoot: input.projectRoot, sessionId, leaseId }));
  }
  terminateIfDetached({
    projectRoot: input.projectRoot,
    sessionId,
    record: input.record,
    options: input.options,
    killBudget: input.killBudget
  });
}
