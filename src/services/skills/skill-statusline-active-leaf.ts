/**
 * The statusline's active-leaf read, split out of `skill-statusline-model.ts`
 * for the 300-raw-line cap. The model re-exports every public name here, so
 * existing import paths keep working.
 *
 * READ-ONLY: it reads `.peaks/_sub_agents/<sid>/active-dispatches.json` and the
 * dispatch records it names. It never mutates either.
 */
import { readActiveDispatchIndex } from '../dispatch/dispatch-record-writer.js';
import type { ActiveDispatchEntry } from '../dispatch/active-dispatch-index.js';
import type { DispatchRecord } from '../dispatch/dispatch-record-types.js';
import { readRecord } from '../dispatch/dispatch-record-read.js';
import { judgeDispatchLiveness, readDetachedPidSignal } from '../dispatch/dispatch-liveness.js';

export type StatusLineActiveLeaf = {
  role: string;
  pendingCount: number;
};

export interface ActiveLeafReadOptions {
  /** Clock override (tests / replay). */
  readonly now?: () => Date;
  /** Record reader seam (tests). Defaults to the production `readRecord`. */
  readonly readRecord?: (recordPath: string) => DispatchRecord;
  /** Override the 5-minute quiet threshold. */
  readonly quietAfterMs?: number;
  /** Injectable process-existence probe (tests). */
  readonly isProcessAlive?: (pid: number) => boolean;
}

/**
 * Read the active-dispatch index, then judge each non-terminal row through
 * `judgeDispatchLiveness` and keep only rows whose verdict is `live`. Returns
 * the most-recent live leaf role plus the live count, or `null` when no row is
 * live.
 *
 * WHY IT READS THE RECORD. An index row is a hint: `registerActiveDispatch`
 * hardcodes `queued`, and nothing writes a mid-flight status back into the row,
 * so a row's `status` is NOT the dispatch's status. Only the on-disk record can
 * be judged. A `running` record with no heartbeat for five minutes is `quiet`
 * and is no longer rendered as an active leaf — the false-active defect.
 */
const TERMINAL_INDEX_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'failed',
  'cancelled',
  'no-execution',
  'never-started',
  'unreadable',
  'stale'
  // NOT `queued`: a row reads `queued` even for a dispatch that is running
  // right now, so it must be judged from its record, not skipped.
]);

interface LiveRow {
  readonly role: string;
  readonly createdAt: string;
}

interface LeafContext {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly options: ActiveLeafReadOptions;
  readonly read: (recordPath: string) => DispatchRecord;
  readonly now: () => Date;
}

export function readActiveLeaf(
  projectRoot: string,
  sessionId: string | null,
  options: ActiveLeafReadOptions = {}
): StatusLineActiveLeaf | null {
  if (sessionId === null) return null;
  const index = tryReadIndex(projectRoot, sessionId);
  if (index === null) return null;
  const context: LeafContext = {
    projectRoot,
    sessionId,
    options,
    read: options.readRecord ?? readRecord,
    now: options.now ?? (() => new Date())
  };
  return pickLatest(collectLive(index, context));
}

function tryReadIndex(
  projectRoot: string,
  sessionId: string
): Record<string, ActiveDispatchEntry> | null {
  let index: Record<string, ActiveDispatchEntry> = {};
  let unreadable = false;
  try {
    index = readActiveDispatchIndex(projectRoot, sessionId);
  } catch {
    unreadable = true;
  }
  return unreadable ? null : index;
}

function collectLive(index: Record<string, ActiveDispatchEntry>, context: LeafContext): LiveRow[] {
  const live: LiveRow[] = [];
  for (const entry of Object.values(index)) {
    if (TERMINAL_INDEX_STATUSES.has(entry.status)) continue;
    const record = tryReadRecord(entry.recordPath, context.read);
    if (record === null) continue;
    if (isLive(record, context)) live.push({ role: record.role, createdAt: record.createdAt });
  }
  return live;
}

function pickLatest(live: readonly LiveRow[]): StatusLineActiveLeaf | null {
  if (live.length === 0) return null;
  const sorted = live.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = sorted[0];
  return latest === undefined ? null : { role: latest.role, pendingCount: live.length };
}

function tryReadRecord(
  recordPath: string,
  read: (recordPath: string) => DispatchRecord
): DispatchRecord | null {
  let record: DispatchRecord | null = null;
  try {
    record = read(recordPath);
  } catch {
    // A row whose record is gone or corrupt proves nothing is live.
    record = null;
  }
  return record;
}

function isLive(record: DispatchRecord, context: LeafContext): boolean {
  const detached =
    record.mode === 'detached'
      ? readDetachedPidSignal(context.projectRoot, context.sessionId, record.requestId)
      : null;
  const judged = judgeDispatchLiveness(record, context.now(), {
    ...(context.options.quietAfterMs !== undefined
      ? { quietAfterMs: context.options.quietAfterMs }
      : {}),
    ...(context.options.isProcessAlive !== undefined
      ? { isProcessAlive: context.options.isProcessAlive }
      : {}),
    ...(detached !== null
      ? { detachedPid: detached.pid, detachedPidUnreadable: detached.unreadable }
      : {})
  });
  return judged.state === 'live';
}
