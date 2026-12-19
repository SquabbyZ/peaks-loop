/**
 * Shared cancellation guard for late writes: once a dispatch record is
 * cancelled it is terminal and must not be overwritten by a late heartbeat,
 * completion or border-violation write.
 */
import type { DispatchRecord } from './dispatch-record-types.js';

type CancelFields = Pick<DispatchRecord, 'status' | 'outcome' | 'completedAt'>;

export function isCancelledRecord(record: CancelFields): boolean {
  return (
    record.status === 'cancelled' || (record.outcome === 'cancelled' && record.completedAt !== null)
  );
}
