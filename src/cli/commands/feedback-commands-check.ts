/**
 * `peaks feedback check-unpromoted` — the Gate H scan and its two render paths,
 * split out of `feedback-commands.ts` to keep that module under the raw-line
 * cap. Behaviour is unchanged; the command registration stays in the parent.
 */

import {
  listPromotionExempt,
  listUnpromotedFeedback
} from '../../services/feedback/feedback-promotion-service.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

import { formatExemptHint, UNPROMOTED_NEXT_ACTIONS } from './feedback-commands-helpers.js';

export type CheckUnpromotedOpts = { project: string; strict?: boolean; json?: boolean };

function printNoUnpromoted(
  io: ProgramIO,
  opts: CheckUnpromotedOpts,
  exempt: ReturnType<typeof listPromotionExempt>
): void {
  printResult(
    io,
    ok(
      'feedback.check-unpromoted',
      { count: 0, unpromoted: [], exempt },
      [],
      [
        `No unpromoted feedback found in .peaks/memory/.`,
        ...(exempt.length === 0 ? [] : [formatExemptHint(exempt)])
      ]
    ),
    opts.json
  );
}

function reportUnpromoted(
  io: ProgramIO,
  opts: CheckUnpromotedOpts,
  unpromoted: ReturnType<typeof listUnpromotedFeedback>,
  exempt: ReturnType<typeof listPromotionExempt>
): void {
  const count = unpromoted.length;
  if (count === 0) {
    printNoUnpromoted(io, opts, exempt);
    return;
  }
  const message = `${count} feedback memor${count === 1 ? 'y is' : 'ies are'} not yet promoted to an enforcement layer.`;
  const nextActions = UNPROMOTED_NEXT_ACTIONS;
  if (opts.strict === true) {
    printResult(
      io,
      fail(
        'feedback.check-unpromoted',
        'UNPROMOTED_FEEDBACK_FOUND',
        message,
        { count, unpromoted, exempt },
        nextActions
      ),
      opts.json
    );
    process.exitCode = 1;
    return;
  }
  printResult(
    io,
    ok(
      'feedback.check-unpromoted',
      { count, unpromoted, exempt },
      [message, ...(exempt.length === 0 ? [] : [formatExemptHint(exempt)])],
      nextActions
    ),
    opts.json
  );
}

export function runCheckUnpromoted(io: ProgramIO, opts: CheckUnpromotedOpts): void {
  try {
    const unpromoted = listUnpromotedFeedback({ projectRoot: opts.project });
    const exempt = listPromotionExempt({ projectRoot: opts.project });
    reportUnpromoted(io, opts, unpromoted, exempt);
  } catch (err) {
    printResult(
      io,
      fail(
        'feedback.check-unpromoted',
        'CHECK_FAILED',
        getErrorMessage(err),
        { project: opts.project },
        ['Verify --project path and re-run']
      ),
      opts.json
    );
    process.exitCode = 1;
  }
}
