/**
 * Command runners for the `peaks slice-review` family. Extracted from
 * `slice-review-commands.ts` so that module stays under the 300 raw-line cap;
 * envelopes, messages and exit codes are unchanged.
 */

import { findProjectRoot } from '../../services/config/config-safety.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import {
  buildEmptySliceReview,
  deriveDecision,
  readSliceReview,
  rejectReview,
  renderChecklist,
  writeSliceReview
} from '../../services/slice/slice-review-state.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';

import {
  PENDING_SCORE_HINTS,
  renderRejectionNotes,
  type SliceRejectOpts
} from './slice-review-commands-helpers.js';

export type SliceReviewState = NonNullable<ReturnType<typeof readSliceReview>>;

export function runSliceReview(
  io: ProgramIO,
  sliceId: string,
  opts: { sessionId?: string; project?: string; json?: boolean }
): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  let review = readSliceReview(projectRoot, sessionId, sliceId);
  if (review === null) {
    review = buildEmptySliceReview(sliceId, sessionId);
    writeSliceReview(projectRoot, review);
  }
  const checklist = renderChecklist(review);
  printResult(
    io,
    ok(
      'slice.review',
      {
        sessionId,
        sliceId,
        decision: review.decision,
        derivedDecision: deriveDecision(review),
        items: checklist,
        averageScore:
          review.items.filter((it) => it.score !== null).length === 0
            ? null
            : review.items.reduce((s, it) => s + (it.score ?? 0), 0) /
              review.items.filter((it) => it.score !== null).length
      },
      review.decision === 'pending' ? PENDING_SCORE_HINTS : [],
      review.decision === 'rejected' ? renderRejectionNotes(review.rejectionReason) : []
    ),
    opts.json ?? false
  );
}

export function printSliceScoreInvalid(
  io: ProgramIO,
  rawScore: string,
  projectRoot: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'slice.score',
      'INVALID_SCORE',
      `--score must be 1-5 (got "${rawScore}")`,
      { projectRoot },
      []
    ),
    json
  );
  process.exitCode = 1;
}

export function printSliceAcceptCannotAccept(
  io: ProgramIO,
  projectRoot: string,
  review: SliceReviewState,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'slice.accept',
      'CANNOT_ACCEPT',
      `derived decision is "rejected" (avg < 3 or item <= 2). Run peaks slice reject instead.`,
      { projectRoot, review },
      []
    ),
    json
  );
  process.exitCode = 1;
}

export function runSliceReject(io: ProgramIO, sliceId: string, opts: SliceRejectOpts): void {
  const projectRoot = opts.project ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  const review = readSliceReview(projectRoot, sessionId, sliceId);
  if (review === null) {
    printResult(
      io,
      fail(
        'slice.reject',
        'NO_REVIEW',
        `no review found for slice "${sliceId}"`,
        { projectRoot },
        []
      ),
      opts.json ?? false
    );
    process.exitCode = 1;
    return;
  }
  const next = rejectReview(review, opts.reason);
  writeSliceReview(projectRoot, next);
  printResult(
    io,
    ok(
      'slice.reject',
      {
        sessionId,
        sliceId,
        decision: 'rejected',
        reason: opts.reason,
        updatedAt: next.updatedAt
      },
      [],
      ['Slice rejected. Hand back to peaks-rd repair-loop.']
    ),
    opts.json ?? false
  );
}
