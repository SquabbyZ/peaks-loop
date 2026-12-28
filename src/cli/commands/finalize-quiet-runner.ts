/**
 * Wiring for `peaks sub-agent finalize --all-quiet`. It is split from
 * `finalize-runners.ts` so the shared runner stays under the function-length
 * ceiling: this module owns the judge construction (detached pid resolution
 * included), the honest terminal mapping, and the delegation to
 * `finalizeAllQuiet`.
 */
import type { DispatchRecord } from '../../services/dispatch/dispatch-record-writer.js';
import {
  judgeDispatchLiveness,
  readDetachedPidSignal,
  type DispatchLivenessVerdict
} from '../../services/dispatch/dispatch-liveness.js';
import { finalizeAllQuiet } from './finalize-branches.js';
import { OUTCOME_MAP, type FinalizeAccumulator } from './finalize-accumulator.js';
import { finalizeBorderPrecheck } from './finalize-borders.js';
import type { FinalizeOptions, FinalizeTokenUsage } from './finalize-selection.js';

export async function runQuietSweep(input: {
  options: FinalizeOptions;
  projectRoot: string;
  sessionId: string;
  readOne: (recordPath: string) => DispatchRecord | null;
  acc: FinalizeAccumulator;
  tokenUsage?: FinalizeTokenUsage | null;
}): Promise<void> {
  const tokenUsage = input.tokenUsage ?? null;
  const { markCompleted } = await import('../../services/dispatch/dispatch-record-writer.js');
  await finalizeAllQuiet({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    readOne: input.readOne,
    judge: (record) => judgeFor(input, record),
    apply: async (recordPath, rid, verdict) => {
      const mapped = quietTerminal(input.options.outcome, verdict);
      if (mapped.outcome === 'success') {
        const precheck = await finalizeBorderPrecheck({
          recordPath,
          projectRoot: input.projectRoot
        });
        if (precheck.blocked) {
          input.acc.finalized.push({ recordPath, requestId: rid, status: 'failed' });
          return;
        }
      }
      markCompleted({
        recordPath,
        now: () => new Date(),
        status: mapped.status,
        outcome: mapped.outcome,
        projectRoot: input.projectRoot,
        ...(tokenUsage !== null ? { tokenUsage } : {})
      });
      input.acc.finalized.push({
        recordPath,
        requestId: rid,
        status: mapped.status,
        ...(tokenUsage !== null ? { tokenUsage } : {})
      });
    },
    acc: input.acc
  });
}

function judgeFor(
  input: { projectRoot: string; sessionId: string },
  record: DispatchRecord
): DispatchLivenessVerdict {
  const detached =
    record.mode === 'detached'
      ? readDetachedPidSignal(input.projectRoot, input.sessionId, record.requestId)
      : null;
  return judgeDispatchLiveness(record, new Date(), {
    ...(detached !== null
      ? { detachedPid: detached.pid, detachedPidUnreadable: detached.unreadable }
      : {})
  });
}

/**
 * Terminal state for an `--all-quiet` record. An explicit `--outcome` wins; the
 * default never claims success, because a quiet dispatch did not report one.
 * `never-started` is its own honest terminal state; a quiet running record is
 * `failed` / `timeout`.
 */
function quietTerminal(
  explicitOutcome: string | undefined,
  verdict: DispatchLivenessVerdict
): {
  status: 'done' | 'failed' | 'cancelled' | 'never-started';
  outcome: 'success' | 'failed' | 'cancelled' | 'no-execution' | 'timeout';
} {
  if (explicitOutcome !== undefined) {
    const mapped = OUTCOME_MAP[explicitOutcome];
    if (mapped !== undefined) return mapped;
  }
  return verdict.state === 'never-started'
    ? { status: 'never-started', outcome: 'no-execution' }
    : { status: 'failed', outcome: 'timeout' };
}
