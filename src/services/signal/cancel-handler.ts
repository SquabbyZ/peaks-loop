/**
 * User-cancel helper: mark in-flight dispatch records as cancelled + disposed,
 * then run best-effort cleanup (active-dispatch index, worktree lease, detached
 * child termination). Reached from `peaks sub-agent cancel` and directly by
 * callers that need the data operation.
 *
 * "In-flight" = a record with `createdAt` populated, `completedAt: null`, and a
 * status outside the terminal skip set. Records that already reached a terminal
 * state are skipped byte-for-byte. The record write is the source of truth; the
 * cleanup side effects never roll it back.
 *
 * The kill wait budget is shared across all detached records in one call: the
 * sum of per-record waits never exceeds CANCEL_TIME_BUDGET_MS (each record takes
 * at most CANCEL_TERMINATE_WAIT_MS, and an earlier wait reduces the remainder).
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { unregisterActiveDispatch } from '../dispatch/active-dispatch-index.js';
import { bestEffort, terminateDetachedChild } from '../dispatch/borders-stop-side-effects.js';
import { writeAtomic } from '../dispatch/dispatch-record-atomic-write.js';
import { tryAutoReleaseLease } from '../dispatch/dispatch-record-lease.js';
import type { DispatchRecord } from '../dispatch/dispatch-record-writer.js';
import { writeLogEntry } from '../log/logger.js';
import { assertSafeDispatchRecordPath } from '../security/safe-settings-path.js';
import { isSinglePathSegment, tryGetSessionDir } from '../session/getSessionDir.js';
import { CANCEL_TERMINATE_WAIT_MS, createCancelKill } from './cancel-kill.js';

export { CANCEL_TERMINATE_WAIT_MS };

export const CANCEL_TIME_BUDGET_MS = 2_000;

export interface CancelInFlightOptions {
  readonly now?: () => Date;
  /** Cancel only records whose `requestId` matches this value. */
  readonly requestId?: string;
  /** Cancel only records whose `batchId` matches this value. */
  readonly batchId?: string;
  /** Injectable kill seam forwarded to `terminateDetachedChild`. */
  readonly kill?: (pid: number) => void;
  /** Test seam: build the kill seam from the remaining shared wait budget. */
  readonly killFactory?: (waitMs: number) => (pid: number) => void;
  /** Injectable identity probe forwarded to `terminateDetachedChild`. */
  readonly verifyPid?: (pid: number) => boolean;
  /** Test seam: defaults to the existing `tryAutoReleaseLease`. */
  readonly releaseLease?: (args: {
    readonly projectRoot: string;
    readonly sessionId: string;
    readonly leaseId: string;
  }) => void;
}

export interface CancelResult {
  readonly cancelled: number;
  readonly scanned: number;
  readonly paths: readonly string[];
}

type TolerantRecord = Record<string, unknown> & {
  createdAt: string;
  completedAt: string | null;
  role: string;
};

type PathCheck =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string };

const SKIP_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'failed',
  'cancelled',
  'no-execution',
  'never-started',
  'unreadable'
]);

function isDispatchFile(name: string): boolean {
  return name.startsWith('dispatch-') && name.endsWith('.json');
}

function canonicalRecordPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** True when `candidate` resolves strictly inside `directory`. */
export function isPathInsideDirectory(directory: string, candidate: string): boolean {
  const rel = relative(resolve(directory), resolve(candidate));
  if (rel.length === 0 || isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../');
}

function validateRecordPath(
  fullPath: string,
  projectRoot: string,
  canonicalSessionDir: string
): PathCheck {
  try {
    const safePath = assertSafeDispatchRecordPath(fullPath, projectRoot);
    const canonical = canonicalRecordPath(safePath);
    if (!isPathInsideDirectory(canonicalSessionDir, canonical)) {
      return { ok: false, reason: 'record resolves outside the session directory' };
    }
    return { ok: true, path: canonical };
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function traceSkippedRecord(
  projectRoot: string,
  sessionId: string,
  entry: string,
  reason: string
): void {
  writeLogEntry({
    ts: new Date().toISOString(),
    level: 'warn',
    command: 'sub-agent.cancel',
    msg: 'skipped-unsafe-record',
    sessionId,
    data: { projectRoot, entry, reason }
  });
}

function readRecordOrNull(path: string): TolerantRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.createdAt !== 'string') return null;
    if (typeof obj.completedAt !== 'string' && obj.completedAt !== null) return null;
    if (typeof obj.role !== 'string') return null;
    return obj as TolerantRecord;
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    return null;
  }
}

function matchesFilters(record: TolerantRecord, options: CancelInFlightOptions): boolean {
  if (options.requestId !== undefined && record.requestId !== options.requestId) return false;
  if (options.batchId !== undefined && record.batchId !== options.batchId) return false;
  return true;
}

function isInFlight(record: TolerantRecord): boolean {
  if (record.completedAt !== null) return false;
  if (typeof record.status === 'string' && SKIP_STATUSES.has(record.status)) return false;
  return true;
}

function cancelOneLocked(
  fullPath: string,
  options: CancelInFlightOptions,
  now: () => Date
): TolerantRecord | null {
  return withFileLockSync(fullPath, () => {
    const locked = readRecordOrNull(fullPath);
    if (locked === null || !matchesFilters(locked, options) || !isInFlight(locked)) return null;
    const at = now().toISOString();
    const next: Record<string, unknown> = {
      ...locked,
      completedAt: at,
      outcome: 'cancelled',
      status: 'cancelled',
      disposed: true,
      disposedAt: at
    };
    writeAtomic(fullPath, next as unknown as DispatchRecord);
    return next as TolerantRecord;
  });
}

function nextDetachWaitMs(remainingMs: number): number {
  return Math.max(0, Math.min(CANCEL_TERMINATE_WAIT_MS, remainingMs));
}

function resolveDetachedKill(
  options: CancelInFlightOptions,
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

function applyCancelSideEffects(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly recordPath: string;
  readonly record: TolerantRecord;
  readonly options: CancelInFlightOptions;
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
  if (input.record.mode === 'detached') {
    const requestId = typeof input.record.requestId === 'string' ? input.record.requestId : '';
    const vendor = typeof input.record.vendor === 'string' ? input.record.vendor : undefined;
    const kill = resolveDetachedKill(input.options, input.killBudget);
    bestEffort(() =>
      terminateDetachedChild({
        projectRoot: input.projectRoot,
        sessionId,
        requestId,
        ...(vendor !== undefined ? { vendor } : {}),
        kill,
        ...(input.options.verifyPid !== undefined ? { verifyPid: input.options.verifyPid } : {})
      })
    );
  }
}

/**
 * Walk `.peaks/_sub_agents/<sid>/`, cancel every in-flight matching record
 * under its file lock with an atomic write, then run best-effort cleanup.
 */
export function cancelInFlightDispatches(
  projectRoot: string,
  sessionId: string,
  options: CancelInFlightOptions = {}
): CancelResult {
  if (!isSinglePathSegment(sessionId)) {
    return { cancelled: 0, scanned: 0, paths: [] };
  }
  const root = resolve(projectRoot);
  const now = options.now ?? (() => new Date());
  const dir = join(root, '.peaks', '_sub_agents', sessionId);
  if (!existsSync(dir)) {
    return { cancelled: 0, scanned: 0, paths: [] };
  }
  const canonicalSessionDir = canonicalRecordPath(dir);
  const killBudget = { remaining: CANCEL_TIME_BUDGET_MS };
  let scanned = 0;
  const cancelledPaths: string[] = [];
  const entries = readdirSync(dir).filter(isDispatchFile).sort();
  for (const entry of entries) {
    scanned += 1;
    const checked = validateRecordPath(join(dir, entry), root, canonicalSessionDir);
    if (!checked.ok) {
      traceSkippedRecord(root, sessionId, entry, checked.reason);
      continue;
    }
    const record = cancelOneLocked(checked.path, options, now);
    if (record === null) continue;
    applyCancelSideEffects({
      projectRoot: root,
      sessionId,
      recordPath: checked.path,
      record,
      options,
      killBudget
    });
    cancelledPaths.push(checked.path);
  }
  return { cancelled: cancelledPaths.length, scanned, paths: cancelledPaths };
}
