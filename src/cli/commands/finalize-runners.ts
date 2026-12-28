/**
 * The `finalize` action body for `peaks sub-agent`, split out of
 * `share-commands.ts` so that registrar file stays under the line cap. The
 * registrar fires this runner without awaiting it (the original fired a
 * floating async IIFE in the same way).
 *
 * `runFinalizeSweep` builds the accumulator, applies the outcome mapping and
 * prints the envelope; the three selection branches live in
 * `finalize-branches.ts` and the selection rule itself in
 * `finalize-selection.ts`.
 */
import { resolve } from 'node:path';

import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import { isSinglePathSegment } from '../../services/session/getSessionDir.js';
import type { DispatchRecord } from '../../services/dispatch/dispatch-record-writer.js';
import {
  parseFinalizeTokenUsage,
  type FinalizeOptions,
  type FinalizeSelection,
  type FinalizeTokenUsage
} from './finalize-selection.js';
import {
  OUTCOME_MAP,
  buildFinalizeHints,
  makeAccumulator,
  tryReadRecord,
  type FinalizeAccumulator,
  type MappedOutcome
} from './finalize-accumulator.js';
import { finalizeAllStale, finalizeByBatch, finalizeByRequestId } from './finalize-branches.js';
import { finalizeBorderPrecheck } from './finalize-borders.js';
import { runQuietSweep } from './finalize-quiet-runner.js';

export async function runFinalize(options: FinalizeOptions, io: ProgramIO): Promise<void> {
  const asJson = options.json === true;
  try {
    const projectRoot = resolve(options.project ?? process.cwd());
    const sessionId = options.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
    const problem = targetProblem(options, sessionId);
    if (problem !== null) {
      printResult(
        io,
        fail(
          'sub-agent.finalize',
          problem.code,
          problem.message,
          { ok: false } as never,
          problem.hints
        ),
        asJson
      );
      process.exitCode = 1;
      return;
    }
    await runFinalizeSweep({ options, io, asJson, projectRoot, sessionId });
  } catch (error: unknown) {
    printResult(
      io,
      fail('sub-agent.finalize', 'FINALIZE_ERROR', getErrorMessage(error), { ok: false } as never, [
        'Inspect the error.'
      ]),
      asJson
    );
    process.exitCode = 1;
  }
}

interface TargetProblem {
  readonly code: string;
  readonly message: string;
  readonly hints: string[];
}

/** The one refusal `finalize` can make before it scans: bad session, bad or conflicting targets. */
function targetProblem(options: FinalizeOptions, sessionId: string): TargetProblem | null {
  // The session id is the last caller-supplied segment of the scan dir
  // (`.peaks/_sub_agents/<sid>`); validate it before any filesystem scan so a
  // `--session-id ..` cannot reach a record outside the ledger.
  if (!isSinglePathSegment(sessionId)) {
    return {
      code: 'INVALID_SESSION_ID',
      message: '--session-id must be a single path segment (no separators or "..").',
      hints: ['Pass the session id alone, or omit --session-id to use the active session.']
    };
  }
  const tokens = parseFinalizeTokenUsage(options);
  if (!tokens.ok) {
    return {
      code: 'INVALID_TOKEN_USAGE',
      message: tokens.message,
      hints: ['Pass both --prompt-tokens and --completion-tokens as non-negative integers.']
    };
  }
  if (options.allStale && options.allQuiet) {
    return {
      code: 'CONFLICTING_TARGETS',
      message: 'Pass only one of --all-stale or --all-quiet.',
      hints: ['Use --all-stale for queued rows, or --all-quiet for records that look dead.']
    };
  }
  if (options.allStale || options.requestId || options.batch || options.allQuiet) return null;
  return {
    code: 'MISSING_TARGET',
    message: 'Pass --request-id, --batch, --all-stale or --all-quiet',
    hints: ['Call finalize after each Task completes.']
  };
}

function createFinalizeApply(input: {
  projectRoot: string;
  acc: FinalizeAccumulator;
  mapped: MappedOutcome;
  markCompleted: (input: {
    recordPath: string;
    now: () => Date;
    status: 'done' | 'failed' | 'cancelled';
    outcome: 'success' | 'failed' | 'cancelled';
    projectRoot: string;
    tokenUsage?: FinalizeTokenUsage;
  }) => unknown;
  tokenUsage: FinalizeTokenUsage | null;
}): (recordPath: string, rid: string) => Promise<void> {
  const { projectRoot, acc, mapped, markCompleted, tokenUsage } = input;
  return async (recordPath, rid) => {
    if (mapped.outcome === 'success') {
      const precheck = await finalizeBorderPrecheck({ recordPath, projectRoot });
      if (precheck.blocked) {
        acc.finalized.push({ recordPath, requestId: rid, status: 'failed' });
        return;
      }
    }
    markCompleted({
      recordPath,
      now: () => new Date(),
      status: mapped.status,
      outcome: mapped.outcome,
      projectRoot,
      ...(tokenUsage !== null ? { tokenUsage } : {})
    });
    acc.finalized.push({
      recordPath,
      requestId: rid,
      status: mapped.status,
      ...(tokenUsage !== null ? { tokenUsage } : {})
    });
  };
}

async function runFinalizeSweep(input: {
  options: FinalizeOptions;
  io: ProgramIO;
  asJson: boolean;
  projectRoot: string;
  sessionId: string;
}): Promise<void> {
  const { options, io, asJson, projectRoot, sessionId } = input;
  // `--all-quiet`'s default terminal is `failed`/`timeout`, so the envelope must
  // not report the `done` default while the rows it finalized are failed.
  const outcome = (options.outcome ?? (options.allQuiet ? 'failed' : 'done')) as
    'done' | 'failed' | 'cancelled';
  const writerMod = await import('../../services/dispatch/dispatch-record-writer.js');
  const { readRecord, markCompleted, readActiveDispatchIndex } = writerMod;
  const mapped: MappedOutcome = OUTCOME_MAP[outcome] ?? { status: 'done', outcome: 'success' };
  const tokenCheck = parseFinalizeTokenUsage(options);
  const tokenUsage = tokenCheck.ok ? tokenCheck.tokenUsage : null;
  const acc = makeAccumulator();
  const readOne = (recordPath: string): DispatchRecord | null =>
    tryReadRecord(recordPath, readRecord, acc);
  const apply = createFinalizeApply({ projectRoot, acc, mapped, markCompleted, tokenUsage });
  let selection: FinalizeSelection | null = null;
  if (options.allStale) {
    await finalizeAllStale({ readActiveDispatchIndex, projectRoot, sessionId, apply, acc });
  } else if (options.allQuiet) {
    await runQuietSweep({ options, projectRoot, sessionId, readOne, acc, tokenUsage });
  } else if (options.requestId) {
    const result = await finalizeByRequestId({
      projectRoot,
      sessionId,
      requestId: options.requestId,
      io,
      asJson,
      readOne,
      apply,
      acc
    });
    if (result.kind === 'not-found') return;
    selection = result.selection;
  } else {
    await finalizeByBatch({ projectRoot, sessionId, batchId: options.batch, readOne, apply, acc });
  }
  printFinalizeResult({ io, asJson, sessionId, outcome, acc, selection });
  if (acc.errors.length > 0) process.exitCode = 1;
}

/** Print the `sub-agent.finalize` envelope and its hints. */
function printFinalizeResult(input: {
  io: ProgramIO;
  asJson: boolean;
  sessionId: string;
  outcome: 'done' | 'failed' | 'cancelled';
  acc: FinalizeAccumulator;
  selection: FinalizeSelection | null;
}): void {
  const { acc } = input;
  printResult(
    input.io,
    ok(
      'sub-agent.finalize',
      {
        finalized: acc.finalized,
        skipped: acc.skipped,
        errors: acc.errors,
        selection: input.selection,
        sessionId: input.sessionId,
        outcome: input.outcome
      },
      acc.errors.length > 0 ? [acc.errors.length + ' failed'] : [],
      buildFinalizeHints(acc, input.selection)
    ),
    input.asJson
  );
}
