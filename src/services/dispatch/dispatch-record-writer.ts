/**
 * Owns the on-disk format of `.peaks/_sub_agents/<sid>/dispatch-<rid>-<ts>.json`:
 *   - G2: atomic write helper (mkdirSync recursive + tmp + rename) and
 *     R-2 guard (path must live under `.peaks/_sub_agents/<sid>/`).
 *   - G5: lifecycle schema (`createdAt` / `completedAt` / `outcome` /
 *     `lastBeatAt` + `status` aggregate. Read-side backward compat
 *     supplies defaults for old records missing the G6 fields.
 *
 * The write helpers are intentionally small and pure:
 *   - `writeInitialDispatchRecord`: append a new dispatch record at the
 *     start of a sub-agent dispatch (called by `peaks sub-agent dispatch`).
 *   - `appendHeartbeat`: append one heartbeat to an existing record
 *     (called by `peaks sub-agent heartbeat`).
 *   - `markCompleted` / `markFailed` / `markCancelled` / `markNoExecution`:
 *     lifecycle transitions called by the reducer.
 *
 * All writes are atomic (tmp + rename) so a process crash mid-write
 * cannot leave a half-truncated JSON file. All reads tolerate missing
 * G6 fields (backward compat) and the G5 schema fields default to
 * `null` / `false` / `'no-execution'` if the file was written by an
 * older peaks build.
 *
 * The read path, heartbeat append, lifecycle transitions, and lease release
 * live in siblings (`dispatch-record-read.ts` / `-heartbeat.ts` /
 * `-lifecycle.ts` / `-lease.ts`); this module re-exports them so every
 * existing importer keeps its path.
 */
import { existsSync, statSync } from 'node:fs';
import {
  assertSafeDispatchRecordPath,
  dispatchRecordPath
} from '../security/safe-settings-path.js';
import { registerActiveDispatch } from './active-dispatch-index.js';
import { reapStaleQueuedEntries } from './ledger-reaper.js';
import { writeAtomic } from './dispatch-record-atomic-write.js';
import { readRecord } from './dispatch-record-read.js';
import { markCompleted } from './dispatch-record-lifecycle.js';
import { pickControlFields } from './dispatch-record-control-fields.js';
import { resolveBordersDeclaration } from './borders-config.js';
import {
  buildBindingFields,
  buildBorderFields,
  buildIsolationFields,
  buildObservabilityFields,
  buildTelemetryFields,
  type InitialRecord
} from './dispatch-record-writer-initial.js';
import {
  MAX_PROMPT_BYTES,
  MS_PER_DAY,
  type DispatchRecord,
  type WriteInitialDispatchInput
} from './dispatch-record-types.js';

export type {
  AppendHeartbeatInput,
  DispatchOutcome,
  DispatchRecord,
  DispatchRecordStatus,
  Heartbeat,
  HeartbeatStatus,
  LifecycleInput,
  WriteInitialDispatchInput
} from './dispatch-record-types.js';
export { isDispatchStatus, isOutcome } from './dispatch-record-upgrade.js';

/** Write a new dispatch record (G2 + G5 + G6). Returns the absolute path. */
export function writeInitialDispatchRecord(input: WriteInitialDispatchInput): {
  path: string;
  record: DispatchRecord;
  warnings: string[];
} {
  const { projectRoot, sessionId, requestId, role, prompt, batchId } = input;
  const now = input.now ?? (() => new Date());
  if (prompt.length > MAX_PROMPT_BYTES) {
    const err = new Error(
      `prompt exceeds ${MAX_PROMPT_BYTES} bytes (got ${prompt.length}); ` +
        `truncate or split into multiple dispatches`
    ) as Error & { code: string };
    err.code = 'PROMPT_TOO_LARGE';
    throw err;
  }

  const resolved =
    input.borders !== undefined
      ? { declaration: input.borders, warnings: [] }
      : resolveBordersDeclaration({ projectRoot, role, requestId, sessionId });
  const path = input.recordPath ?? dispatchRecordPath(projectRoot, sessionId, requestId, now());
  const safePath = assertSafeDispatchRecordPath(path, projectRoot);
  const record = {
    ...buildInitialDispatchRecord({ ...input, borders: resolved.declaration }, now),
    auditPlan: input.auditPlan ?? null
  };
  writeAtomic(safePath, record);
  // session's active-dispatches index so a future restart can
  // discover in-flight records without scanning the directory.
  // The index is best-effort (no lock): the on-disk record is the
  // source of truth; the index is purely a hint for the LLM-side
  // runner. A crash between writeAtomic and the index write is
  // non-fatal — the next restart scans the directory anyway.
  // Bound the ledger BEFORE this dispatch registers (see the helper below).
  reapLedgerBeforeRegister({ projectRoot, sessionId, now });
  registerActiveDispatch({
    projectRoot,
    sessionId,
    recordPath: safePath,
    requestId,
    role,
    batchId,
    now
  });
  return { path: safePath, record, warnings: resolved.warnings };
}

/**
 * Bound the dispatch ledger before a new record registers: index rows left
 * `queued` past the bound, whose record is still `queued`, are finalized by the
 * tooling rather than by a remembered `peaks sub-agent finalize` call (measured:
 * 39/39, 2/2, 9/9, 23/23 rows across four sessions had never been finalized).
 *
 * The RECORD decides, not the index row. Nothing writes a mid-flight status into
 * a row — `registerActiveDispatch` hardcodes `queued` and the only unregister
 * caller deletes the row — so a row reads `queued` for a sub-agent that is
 * heartbeating right now, and a row-keyed guard would reap a live dispatch.
 * `no-execution` is terminal for the heartbeat pollers, so that would stop a
 * watcher waiting on work that is still running.
 *
 * The clock passed in is the SAME one that stamps this dispatch's `createdAt`,
 * so the bound is judged on one clock and a caller that injects a clock (every
 * test, and any replay) sees a consistent frame.
 */
/**
 * The record's own status, or `null` when the record file is absent. An
 * unparseable file reports `unreadable` — a real terminal status — rather than
 * `null`, so a caller can tell "no record here" from "a record I may not
 * rewrite"; the reaper drops a row only for the first.
 *
 * Exported because the reaper takes it as its reader, so production and its
 * tests judge on the same implementation rather than on two copies of it.
 */
export function readRecordStatus(recordPath: string): string | null {
  if (!existsSync(recordPath)) return null;
  try {
    return readRecord(recordPath).status;
  } catch {
    return 'unreadable';
  }
}

function reapLedgerBeforeRegister(input: {
  projectRoot: string;
  sessionId: string;
  now: () => Date;
}): void {
  reapStaleQueuedEntries({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    now: input.now,
    readStatus: readRecordStatus,
    finalize: (recordPath) =>
      markCompleted({
        recordPath,
        outcome: 'no-execution',
        status: 'no-execution',
        projectRoot: input.projectRoot
      })
  });
}

/**
 * Construct the initial record from a `WriteInitialDispatchInput`, minus the
 * `auditPlan` the caller attaches (S2.2: the plan is dispatch policy, not input
 * normalization). The body is the previous inline literal, byte for byte.
 * PRD-002b slice 6: extracted to stay under the `max-lines-per-function` ceiling.
 */
function buildInitialDispatchRecord(
  input: WriteInitialDispatchInput,
  now: () => Date
): InitialRecord {
  const { role, requestId, sessionId, prompt, toolCall, batchId } = input;
  return {
    version: '4.1.0',
    createdAt: now().toISOString(),
    completedAt: null,
    outcome: 'no-execution',
    artifactPaths: [],
    disposed: false,
    disposedAt: null,
    role,
    requestId,
    sessionId,
    prompt,
    // The dispatcher's buildToolCall already stamps it (claude-code 2.0.0
    // etc.); we re-default to '2.0.0' if absent so the on-disk record
    // is self-describing without reading the dispatcher source.
    toolCall: { ...toolCall, toolCallVersion: toolCall.toolCallVersion ?? '2.0.0' },
    batchId,
    heartbeats: [],
    lastBeatAt: null,
    status: 'queued',
    // records start with `stage: null`; the sub-agent promotes it
    // through `setStage` / the heartbeat CLI's `--stage` flag.
    stage: null,
    ...buildIsolationFields(input),
    ...buildBindingFields(input),
    ...buildTelemetryFields(input),
    ...buildBorderFields(input),
    ...buildObservabilityFields(input),
    // Each decision-chain field is spread only when the caller defined it, so
    // an absent field never lands in the JSON and a legacy record keeps its shape.
    ...pickControlFields(input)
  };
}

/**
 * The active-dispatches index lives in `./active-dispatch-index.ts` (split out
 * to keep this file under its size cap). Re-exported here so every existing
 * importer keeps its path.
 */
export { readActiveDispatchIndex, type ActiveDispatchEntry } from './active-dispatch-index.js';

export const DISPATCH_RECORD_TTL_DAYS = 30;

/**
 * (older than DISPATCH_RECORD_TTL_DAYS or already GC'd)? Mirrors
 * `isOrphanChannel` in shared-channel.ts so a future
 * `peaks sub-agent cleanup` umbrella can run all three sweeps
 * (shared channel + dispatch record + contract) in one pass.
 */
export function isOrphanDispatchRecord(opts: {
  projectRoot: string;
  sid: string;
  rid: string;
  recordPath: string;
  now?: Date;
}): boolean {
  if (!existsSync(opts.recordPath)) return true;
  const s = statSync(opts.recordPath);
  const now = opts.now ?? new Date();
  const ageMs = now.getTime() - s.mtimeMs;
  const ttlMs = DISPATCH_RECORD_TTL_DAYS * MS_PER_DAY;
  return ageMs > ttlMs;
}

export { appendHeartbeat, applyTruncation } from './dispatch-record-heartbeat.js';
export { markCompleted, markDisposed, setStage } from './dispatch-record-lifecycle.js';
export { tryAutoReleaseLease } from './dispatch-record-lease.js';
export { readRecord, readRecords } from './dispatch-record-read.js';
