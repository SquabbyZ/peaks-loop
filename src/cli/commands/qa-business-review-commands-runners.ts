/**
 * QA business-review runners — score / accept / reject. Split out of
 * `qa-business-review-commands.ts` to keep that module under the raw-line cap;
 * the command registration and the read-only review runner stay in the parent.
 */

import { findProjectRoot } from '../../services/config/config-safety.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import {
  acceptQaReview,
  buildEmptyQaReview,
  deriveQaDecision,
  QA_BUSINESS_ITEMS,
  readQaReview,
  rejectQaReview,
  scoreQaItem,
  writeQaReview
} from '../../services/qa/qa-business-review-state.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';

function printQaScoreInvalid(
  io: ProgramIO,
  rawScore: string,
  projectRoot: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'qa.business-score',
      'INVALID_SCORE',
      `--score must be 1-5 (got "${rawScore}")`,
      { projectRoot },
      []
    ),
    json
  );
  process.exitCode = 1;
}

function printQaScoreUnknownItem(
  io: ProgramIO,
  item: string,
  validIds: string[],
  projectRoot: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'qa.business-score',
      'UNKNOWN_ITEM',
      `unknown item "${item}" (valid: ${validIds.join(', ')})`,
      { projectRoot },
      []
    ),
    json
  );
  process.exitCode = 1;
}

export function runQaBusinessScore(
  io: ProgramIO,
  requestId: string,
  opts: {
    item: string;
    score: string;
    note?: string;
    sessionId?: string;
    project?: string;
    json?: boolean;
  }
): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  const score = Number.parseInt(opts.score, 10);
  if (Number.isNaN(score) || score < 1 || score > 5) {
    printQaScoreInvalid(io, opts.score, projectRoot, opts.json ?? false);
    return;
  }
  let review = readQaReview(projectRoot, sessionId, requestId);
  if (review === null) {
    review = buildEmptyQaReview(requestId, sessionId);
  }
  const validIds = QA_BUSINESS_ITEMS.map((i) => i.id);
  if (!validIds.includes(opts.item)) {
    printQaScoreUnknownItem(io, opts.item, validIds, projectRoot, opts.json ?? false);
    return;
  }
  const next = scoreQaItem(review, opts.item, score, opts.note);
  writeQaReview(projectRoot, next);
  printQaScoreSuccess(io, {
    sessionId,
    requestId,
    item: opts.item,
    score,
    next,
    json: opts.json ?? false
  });
}

export function runQaBusinessAccept(
  io: ProgramIO,
  requestId: string,
  opts: { sessionId?: string; project?: string; json?: boolean }
): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  const review = readQaReview(projectRoot, sessionId, requestId);
  if (review === null) {
    printResult(
      io,
      fail(
        'qa.business-accept',
        'NO_REVIEW',
        `no review found for request "${requestId}"`,
        { projectRoot },
        []
      ),
      opts.json ?? false
    );
    process.exitCode = 1;
    return;
  }
  const derived = deriveQaDecision(review);
  if (derived !== 'accepted') {
    printResult(
      io,
      fail(
        'qa.business-accept',
        'CANNOT_ACCEPT',
        `derived decision is "${derived}" — cannot accept`,
        { projectRoot, review },
        []
      ),
      opts.json ?? false
    );
    process.exitCode = 1;
    return;
  }
  const next = acceptQaReview(review);
  writeQaReview(projectRoot, next);
  printQaAcceptSuccess(io, { sessionId, requestId, next, json: opts.json ?? false });
}

export function runQaBusinessReject(
  io: ProgramIO,
  requestId: string,
  opts: { reason: string; sessionId?: string; project?: string; json?: boolean }
): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  const review = readQaReview(projectRoot, sessionId, requestId);
  if (review === null) {
    printResult(
      io,
      fail(
        'qa.business-reject',
        'NO_REVIEW',
        `no review found for request "${requestId}"`,
        { projectRoot },
        []
      ),
      opts.json ?? false
    );
    process.exitCode = 1;
    return;
  }
  const next = rejectQaReview(review, opts.reason);
  writeQaReview(projectRoot, next);
  printResult(
    io,
    ok(
      'qa.business-reject',
      {
        sessionId,
        requestId,
        decision: 'rejected',
        reason: opts.reason,
        updatedAt: next.updatedAt
      },
      [],
      ['QA business layer rejected. Hand back to RD repair-loop.']
    ),
    opts.json ?? false
  );
}

type QaReview = ReturnType<typeof scoreQaItem>;

function printQaScoreSuccess(
  io: ProgramIO,
  result: {
    sessionId: string;
    requestId: string;
    item: string;
    score: number;
    next: QaReview;
    json: boolean | undefined;
  }
): void {
  printResult(
    io,
    ok(
      'qa.business-score',
      {
        sessionId: result.sessionId,
        requestId: result.requestId,
        item: result.item,
        score: result.score,
        derivedDecision: deriveQaDecision(result.next)
      },
      [],
      [
        deriveQaDecision(result.next) === 'accepted'
          ? 'All items now average >= 3. Run `peaks qa business-accept` to confirm.'
          : 'Score recorded. Continue scoring other items.'
      ]
    ),
    result.json
  );
}

function printQaAcceptSuccess(
  io: ProgramIO,
  result: {
    sessionId: string;
    requestId: string;
    next: QaReview;
    json: boolean | undefined;
  }
): void {
  printResult(
    io,
    ok(
      'qa.business-accept',
      {
        sessionId: result.sessionId,
        requestId: result.requestId,
        decision: 'accepted',
        updatedAt: result.next.updatedAt
      },
      [],
      ['QA business layer accepted. Proceed to final review.']
    ),
    result.json
  );
}
