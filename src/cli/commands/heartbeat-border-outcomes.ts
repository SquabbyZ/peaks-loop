/**
 * Failure outcomes for `peaks sub-agent heartbeat` when a bounded-subtask
 * border stops the record: the stop-assertion precheck and the failure
 * envelope carrying the violation trace and the existing failure-exit hint.
 */
import { fail } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { recordBorderViolation } from '../../services/dispatch/borders-enforcement.js';
import { isCancelledRecord } from '../../services/dispatch/cancel-guard.js';
import { FAILURE_EXIT_REF, type BorderViolation } from '../../services/dispatch/borders-types.js';
import { readRecord } from '../../services/dispatch/dispatch-record-writer.js';
import {
  buildStopAssertionViolation,
  evaluateStopAssertionGate
} from '../../services/dispatch/stop-assertion.js';

export interface HeartbeatBorderContext {
  readonly asJson: boolean;
  readonly recordPath: string;
  readonly trustedRoot: string;
}

export function failureExitNextAction(recordPath: string): string {
  return `Record the blocked reason with the existing \`peaks job block\` (reference ${recordPath} trace); emit the existing blocked TXT handoff; do not re-dispatch inside the slot.`;
}

/** Check the declared stop assertion before a `done` heartbeat; block on failure. */
export async function stopAssertionBlocksDone(
  io: ProgramIO,
  ctx: HeartbeatBorderContext
): Promise<boolean> {
  const existing = readRecord(ctx.recordPath);
  if (isCancelledRecord(existing)) return false;
  if ((existing.borderViolations ?? []).length > 0) return false;
  if (existing.borders === undefined) return false;
  const evaluation = await evaluateStopAssertionGate(existing, ctx.trustedRoot);
  if (!evaluation.applicable || evaluation.satisfied) return false;
  const violation = buildStopAssertionViolation(existing, evaluation);
  const stored = recordBorderViolation({
    recordPath: ctx.recordPath,
    violation,
    projectRoot: ctx.trustedRoot
  });
  printResult(
    io,
    fail(
      'sub-agent.heartbeat',
      'STOP_ASSERTION_UNMET',
      evaluation.reason,
      {
        recordPath: ctx.recordPath,
        borderViolation: stored.violation,
        failureExit: FAILURE_EXIT_REF
      } as never,
      [failureExitNextAction(ctx.recordPath)]
    ),
    ctx.asJson
  );
  process.exitCode = 1;
  return true;
}

export function printBorderViolationFailure(
  io: ProgramIO,
  ctx: HeartbeatBorderContext,
  violation: BorderViolation
): void {
  printResult(
    io,
    fail(
      'sub-agent.heartbeat',
      'BORDER_VIOLATION',
      violation.message,
      {
        recordPath: ctx.recordPath,
        borderViolation: violation,
        failureExit: FAILURE_EXIT_REF
      } as never,
      [failureExitNextAction(ctx.recordPath)]
    ),
    ctx.asJson
  );
  process.exitCode = 1;
}
