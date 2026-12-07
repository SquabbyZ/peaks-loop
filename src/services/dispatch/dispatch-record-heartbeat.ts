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

/** Append a heartbeat (G6). Idempotent on (at, status) — append-only. */
export function appendHeartbeat(input: AppendHeartbeatInput): {
  record: DispatchRecord;
  truncated: boolean;
} {
  const { recordPath, status, progress, note } = input;
  const now = input.now ?? (() => new Date());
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

  // Fail before the lock when the record is absent, as this path always has.
  readRecord(recordPath);
  const entry: Heartbeat = {
    at: now().toISOString(),
    status,
    progress,
    note: note ?? null
  };

  // lock. Without the lock, a heartbeat arriving 100ms before
  // markCompleted can be silently discarded — the parent's view of the
  // sub-agent shows "completed" but the last progress update is lost.
  return withFileLockSync(recordPath, () => {
    // Re-read under the lock — the file may have been mutated between
    // our pre-lock read and lock acquisition (heartbeats and
    // markCompleted share the same record file).
    const lockedExisting = readRecord(recordPath);
    const lockedHeartbeats = applyTruncation([...lockedExisting.heartbeats, entry]).heartbeats;
    const lockedNext: DispatchRecord = {
      ...lockedExisting,
      heartbeats: lockedHeartbeats,
      lastBeatAt: entry.at,
      status: mapStatusToAggregate(status, lockedExisting.status)
    };
    writeAtomic(recordPath, lockedNext);
    // Recompute truncated flag from the locked-read result so the
    // caller sees the actual post-lock truncation state.
    return {
      record: lockedNext,
      truncated: lockedHeartbeats.length < lockedExisting.heartbeats.length + 1
    };
  });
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
