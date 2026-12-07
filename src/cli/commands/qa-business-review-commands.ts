/**
 * v2.15.0 follow-up — G5: QA business-perspective review CLI.
 *
 *   - `peaks qa business-review <request-id>`        — show the 6-item
 *                                                    business checklist
 *   - `peaks qa business-score <rid> --item --score` — record a single
 *                                                    item score (1-5)
 *   - `peaks qa business-accept <rid>`              — mark accepted
 *   - `peaks qa business-reject <rid> --reason`     — mark rejected
 *
 * The 12 Gaps positioning memory: QA business layer (user reviews
 * 6 product items) is decoupled from QA technical layer (AI
 * auto-decides coverage / P99 / security).
 */

import type { Command } from 'commander';
import { findProjectRoot } from '../../services/config/config-safety.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import {
  buildEmptyQaReview,
  deriveQaDecision,
  QA_BUSINESS_ITEMS,
  readQaReview,
  writeQaReview
} from '../../services/qa/qa-business-review-state.js';
import { ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';

import {
  runQaBusinessAccept,
  runQaBusinessReject,
  runQaBusinessScore
} from './qa-business-review-commands-runners.js';

function runQaBusinessReview(
  io: ProgramIO,
  requestId: string,
  opts: { sessionId?: string; project?: string; json?: boolean }
): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  let review = readQaReview(projectRoot, sessionId, requestId);
  if (review === null) {
    review = buildEmptyQaReview(requestId, sessionId);
    writeQaReview(projectRoot, review);
  }
  const scoredCount = review.items.filter((it) => it.score !== null).length;
  const avg =
    review.items.filter((it) => it.score !== null).length === 0
      ? null
      : review.items.reduce((s, it) => s + (it.score ?? 0), 0) / scoredCount;
  printResult(
    io,
    ok(
      'qa.business-review',
      {
        sessionId,
        requestId,
        decision: review.decision,
        derivedDecision: deriveQaDecision(review),
        items: review.items,
        scoredCount,
        averageScore: avg
      },
      review.decision === 'pending'
        ? [
            `Score each item with: peaks qa business-score <rid> --item <id> --score <1-5>`,
            'When all items are scored, run: peaks qa business-accept <rid>'
          ]
        : [],
      review.decision === 'rejected' ? [`Rejected: ${review.rejectionReason ?? '(no reason)'}`] : []
    ),
    opts.json ?? false
  );
}

function addQaBusinessReviewCommand(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('qa-business-review <request-id>')
      .description(
        'Show the 6-item business checklist for a request (the 12 Gaps ' +
          'QA perspective). If no review exists, a new one is created ' +
          '(pending state).'
      )
      .option('--session-id <sid>', 'session id (default: read from .peaks/_runtime/session.json)')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((requestId: string, opts: { sessionId?: string; project?: string; json?: boolean }) =>
    runQaBusinessReview(io, requestId, opts)
  );
}

function addQaBusinessScoreCommand(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('qa-business-score <request-id>')
      .description(
        'Record a single business item score (1-5). Threshold: avg >= 3 ' +
          'AND no item <= 2 → accepted; otherwise rejected.'
      )
      .requiredOption('--item <id>', `item id (${QA_BUSINESS_ITEMS.map((i) => i.id).join(' | ')})`)
      .requiredOption('--score <1-5>', 'score (1-5)')
      .option('--note <text>', 'optional note')
      .option('--session-id <sid>', 'session id')
      .option('--project <path>', 'project root')
  ).action(
    (
      requestId: string,
      opts: {
        item: string;
        score: string;
        note?: string;
        sessionId?: string;
        project?: string;
        json?: boolean;
      }
    ) => runQaBusinessScore(io, requestId, opts)
  );
}

function addQaBusinessAcceptCommand(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('qa-business-accept <request-id>')
      .description('Mark the QA business review as accepted (derived decision must be "accepted").')
      .option('--session-id <sid>', 'session id')
      .option('--project <path>', 'project root')
  ).action((requestId: string, opts: { sessionId?: string; project?: string; json?: boolean }) =>
    runQaBusinessAccept(io, requestId, opts)
  );
}

function addQaBusinessRejectCommand(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('qa-business-reject <request-id>')
      .description('Mark the QA business review as rejected with a reason. Back to RD repair-loop.')
      .requiredOption('--reason <text>', 'rejection reason (required)')
      .option('--session-id <sid>', 'session id')
      .option('--project <path>', 'project root')
  ).action(
    (
      requestId: string,
      opts: { reason: string; sessionId?: string; project?: string; json?: boolean }
    ) => runQaBusinessReject(io, requestId, opts)
  );
}

export function registerQaBusinessReviewCommands(program: Command, io: ProgramIO): void {
  // G5 commands registered as TOP-LEVEL commands prefixed with `qa-business-`
  // to avoid colliding with the existing `peaks qa` role commands
  // (registered by qa-commands.ts, used for qa subcommands on qa artifacts).
  // See similar approach in user-touchpoint-commands.ts.

  addQaBusinessReviewCommand(program, io);
  addQaBusinessScoreCommand(program, io);
  addQaBusinessAcceptCommand(program, io);
  addQaBusinessRejectCommand(program, io);
}
