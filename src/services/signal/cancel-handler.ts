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
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { writeAtomic } from '../dispatch/dispatch-record-atomic-write.js';
import type { DispatchRecord } from '../dispatch/dispatch-record-writer.js';
import { writeLogEntry } from '../log/logger.js';
import { isSinglePathSegment } from '../session/getSessionDir.js';
import {
  EMPTY_UNTERMINATED_IN_PROCESS,
  logUnterminatedInProcess,
  type UnterminatedInProcess
} from './cancel-boundary.js';
import { CANCEL_TERMINATE_WAIT_MS } from './cancel-kill.js';
import { canonicalRecordPath, validateRecordPath } from './cancel-record-path.js';
import { applyCancelSideEffects } from './cancel-side-effects.js';

export { CANCEL_TERMINATE_WAIT_MS };
export { isPathInsideDirectory } from './cancel-record-path.js';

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
  /** Test seam: override the boundary log directory. */
  readonly logDir?: string;
}

export interface CancelResult {
  readonly cancelled: number;
  readonly scanned: number;
  readonly paths: readonly string[];
  /**
   * Additive honest boundary: newly cancelled records whose effective mode is
   * not `detached` are hosted in-process by the external IDE runtime and cannot
   * be terminated by peaks-loop (record-layer cancel only).
   */
  readonly unterminatedInProcess: UnterminatedInProcess;
}

type TolerantRecord = Record<string, unknown> & {
  createdAt: string;
  completedAt: string | null;
  role: string;
};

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
  } catch (error: unknown) {
    // Missing or malformed cancel record: treat as absent.
    void error;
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

interface CancelRunContext {
  readonly root: string;
  readonly sessionId: string;
  readonly canonicalSessionDir: string;
  readonly now: () => Date;
  readonly options: CancelInFlightOptions;
  readonly killBudget: { remaining: number };
}

function emptyCancelResult(): CancelResult {
  return {
    cancelled: 0,
    scanned: 0,
    paths: [],
    unterminatedInProcess: EMPTY_UNTERMINATED_IN_PROCESS
  };
}

function cancelCandidate(input: {
  readonly dir: string;
  readonly entry: string;
  readonly context: CancelRunContext;
}): { readonly path: string; readonly unterminated: boolean } | null {
  const { dir, entry, context } = input;
  const checked = validateRecordPath(join(dir, entry), context.root, context.canonicalSessionDir);
  if (!checked.ok) {
    traceSkippedRecord(context.root, context.sessionId, entry, checked.reason);
    return null;
  }
  const record = cancelOneLocked(checked.path, context.options, context.now);
  if (record === null) return null;
  applyCancelSideEffects({
    projectRoot: context.root,
    sessionId: context.sessionId,
    recordPath: checked.path,
    record,
    options: context.options,
    killBudget: context.killBudget
  });
  return { path: checked.path, unterminated: record.mode !== 'detached' };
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
  if (!isSinglePathSegment(sessionId)) return emptyCancelResult();
  const root = resolve(projectRoot);
  const dir = join(root, '.peaks', '_sub_agents', sessionId);
  if (!existsSync(dir)) return emptyCancelResult();
  const context: CancelRunContext = {
    root,
    sessionId,
    canonicalSessionDir: canonicalRecordPath(dir),
    now: options.now ?? (() => new Date()),
    options,
    killBudget: { remaining: CANCEL_TIME_BUDGET_MS }
  };
  let scanned = 0;
  const cancelledPaths: string[] = [];
  const unterminatedPaths: string[] = [];
  for (const entry of readdirSync(dir).filter(isDispatchFile).sort()) {
    scanned += 1;
    const outcome = cancelCandidate({ dir, entry, context });
    if (outcome === null) continue;
    cancelledPaths.push(outcome.path);
    if (outcome.unterminated) unterminatedPaths.push(outcome.path);
  }
  logUnterminatedInProcess({
    sessionId,
    paths: unterminatedPaths,
    ...(options.logDir !== undefined ? { logDir: options.logDir } : {})
  });
  return {
    cancelled: cancelledPaths.length,
    scanned,
    paths: cancelledPaths,
    unterminatedInProcess: { count: unterminatedPaths.length, paths: unterminatedPaths }
  };
}
