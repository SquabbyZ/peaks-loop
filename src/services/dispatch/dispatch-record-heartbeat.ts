/**
 * Heartbeat append path for a dispatch record.
 *
 * Split out of `dispatch-record-writer.ts`: the append is a file-locked
 * read-modify-write with its own truncation policy, and keeping it beside
 * the writer made both files carry the lock + truncation contract.
 */
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { writeAtomic } from './dispatch-record-atomic-write.js';
import { readRecord } from './dispatch-record-read.js';
import { applyBorderUpdateToRecord, applyStopSideEffects } from './borders-enforcement.js';
import { isCancelledRecord } from './cancel-guard.js';
import type { BorderViolation } from './borders-types.js';
import {
  NOTE_MAX_CHARS,
  type AppendHeartbeatInput,
  type DispatchRecord,
  type DispatchRecordStatus,
  type Heartbeat,
  type HeartbeatStatus
} from './dispatch-record-types.js';

/** Most recent heartbeats kept on a record; older entries are dropped. */
const HEARTBEAT_KEEP_COUNT = 100;

function assertHeartbeatInput(progress: number, note: string | undefined): void {
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
    const err = new Error(`progress must be integer 0..100 (got ${progress})`) as Error & {
      code: string;
    };
    err.code = 'INVALID_PROGRESS';
    throw err;
  }
  if (note !== undefined && note.length > NOTE_MAX_CHARS) {
    const err = new Error(`note must be ≤ 200 chars (got ${note.length})`) as Error & {
      code: string;
    };
    err.code = 'NOTE_TOO_LONG';
    throw err;
  }
}

interface LockedHeartbeatWrite {
  readonly record: DispatchRecord;
  readonly truncated: boolean;
  readonly borderViolation?: BorderViolation;
}

function applyLockedHeartbeat(
  input: AppendHeartbeatInput,
  recordPath: string,
  status: HeartbeatStatus,
  entry: Heartbeat
): LockedHeartbeatWrite {
  // Re-read under the lock — the file may have been mutated between our
  // pre-lock read and lock acquisition.
  const lockedExisting = readRecord(recordPath);
  if (isCancelledRecord(lockedExisting)) {
    const err = new Error(`dispatch record is cancelled: ${recordPath}`) as Error & {
      code: string;
    };
    err.code = 'RECORD_CANCELLED';
    throw err;
  }
  const lockedHeartbeats = applyTruncation([...lockedExisting.heartbeats, entry]).heartbeats;
  const withBeat: DispatchRecord = {
    ...lockedExisting,
    heartbeats: lockedHeartbeats,
    lastBeatAt: entry.at
  };
  const update = applyBorderUpdateToRecord(withBeat, {
    ...(input.steps !== undefined ? { steps: input.steps } : {}),
    ...(input.costUsd !== undefined ? { costUsd: input.costUsd } : {}),
    at: entry.at,
    recordPath,
    evidence: `heartbeat#${lockedHeartbeats.length}`
  });
  const lockedNext: DispatchRecord =
    update.violation !== null
      ? update.record
      : { ...update.record, status: mapStatusToAggregate(status, lockedExisting.status) };
  writeAtomic(recordPath, lockedNext);
  return {
    record: lockedNext,
    truncated: lockedHeartbeats.length < lockedExisting.heartbeats.length + 1,
    ...(update.violation !== null ? { borderViolation: update.violation } : {})
  };
}

/** Append a heartbeat (G6). Idempotent on (at, status) — append-only. */
export function appendHeartbeat(input: AppendHeartbeatInput): LockedHeartbeatWrite {
  const { recordPath, status, progress, note } = input;
  const now = input.now ?? (() => new Date());
  assertHeartbeatInput(progress, note);
  // Fail before the lock when the record is absent, as this path always has.
  readRecord(recordPath);
  const entry: Heartbeat = {
    at: now().toISOString(),
    status,
    progress,
    note: note ?? null
  };
  // Without the lock, a heartbeat arriving just before markCompleted can be
  // silently discarded and the last progress update is lost.
  const written = withFileLockSync(recordPath, () =>
    applyLockedHeartbeat(input, recordPath, status, entry)
  );
  if (written.borderViolation !== undefined) {
    applyStopSideEffects({
      record: written.record,
      recordPath,
      ...(input.projectRoot !== undefined ? { projectRoot: input.projectRoot } : {})
    });
  }
  return written;
}

/** Apply truncation: keep most recent 100, mark truncated flag. */
export function applyTruncation(entries: readonly Heartbeat[]): {
  heartbeats: Heartbeat[];
  truncated: boolean;
} {
  if (entries.length <= HEARTBEAT_KEEP_COUNT) {
    return { heartbeats: [...entries], truncated: false };
  }
  return { heartbeats: entries.slice(-HEARTBEAT_KEEP_COUNT), truncated: true };
}

function mapStatusToAggregate(
  latest: HeartbeatStatus,
  current: DispatchRecordStatus
): DispatchRecordStatus {
  // 'stale' is a poller-driven warning and must not be overwritten by
  // a normal heartbeat that arrives after the stale flag was set.
  if (current === 'stale') {
    return 'stale';
  }
  return latest;
}
