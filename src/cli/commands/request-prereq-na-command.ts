/**
 * `peaks request prereq-na` — record a session-scoped N/A for a prerequisite.
 *
 * The tracked `.peaks/lint/backcompat-expired-acceptance.json` remains the
 * repository-wide decision. This verb is the per-session alternative a
 * greenfield run needs: it writes
 * `.peaks/_runtime/<sid>/prereq-na/<rid>.json`, which the commit leg's closed
 * back-compat windows consult. It never edits the tracked list and never
 * suppresses an artifact existence or body check.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import { isSinglePathSegment } from '../../services/session/getSessionDir.js';
import {
  PrereqNaInputError,
  recordPrereqNa,
  withdrawPrereqNa
} from '../../services/artifacts/prereq-na-store.js';

type PrereqNaOptions = {
  readonly rid: string;
  readonly prereq: string;
  /** Required for a recording; `--withdraw` needs no reason (it removes one). */
  readonly reason?: string;
  readonly project: string;
  readonly sessionId?: string;
  readonly withdraw?: boolean;
  readonly json?: boolean;
};

const DESCRIPTION =
  'Record a session-scoped N/A for one prerequisite that a closed back-compat window would otherwise demand. ' +
  'The record lands under .peaks/_runtime/<sid>/prereq-na/<rid>.json and is read by the commit leg only; ' +
  'artifact existence and body checks stay hard. Use --withdraw to remove it.';

type Refusal = {
  readonly io: ProgramIO;
  readonly asJson: boolean;
  readonly code: string;
  readonly message: string;
  readonly data: Record<string, unknown>;
};

function refusal({ io, asJson, code, message, data }: Refusal): void {
  printResult(
    io,
    fail('request.prereq-na', code, message, data, [
      'Pass a relative --prereq path; a recording also needs a non-empty --reason (--withdraw does not).'
    ]),
    asJson
  );
  process.exitCode = 1;
}

function resolveSession(options: PrereqNaOptions): string | null {
  if (options.sessionId !== undefined) {
    const explicit = options.sessionId.trim();
    return isSinglePathSegment(explicit) ? explicit : null;
  }
  const recorded = getCurrentSessionId(options.project);
  return recorded !== null && isSinglePathSegment(recorded) ? recorded : null;
}

function printRecorded(
  options: PrereqNaOptions,
  io: ProgramIO,
  sessionId: string,
  recorded: ReturnType<typeof recordPrereqNa>
): void {
  printResult(
    io,
    ok('request.prereq-na', {
      action: 'recorded',
      rid: options.rid,
      prereq: options.prereq.trim(),
      reason: options.reason?.trim() ?? '',
      sessionId,
      path: recorded.path,
      entries: recorded.entries
    }),
    options.json === true
  );
}

function printWithdrawn(
  options: PrereqNaOptions,
  io: ProgramIO,
  sessionId: string,
  result: ReturnType<typeof withdrawPrereqNa>
): void {
  printResult(
    io,
    ok(
      'request.prereq-na',
      {
        action: result.removed ? 'withdrawn' : 'absent',
        rid: options.rid,
        prereq: options.prereq,
        sessionId,
        path: result.path,
        entries: result.entries
      },
      result.removed ? [] : [`No N/A record for ${options.prereq}; nothing changed`]
    ),
    options.json === true
  );
}

function runRecord(options: PrereqNaOptions, io: ProgramIO, sessionId: string): void {
  if (options.withdraw === true) {
    printWithdrawn(
      options,
      io,
      sessionId,
      withdrawPrereqNa({
        projectRoot: options.project,
        sessionId,
        rid: options.rid,
        prereq: options.prereq
      })
    );
    return;
  }
  printRecorded(
    options,
    io,
    sessionId,
    recordPrereqNa({
      projectRoot: options.project,
      sessionId,
      rid: options.rid,
      prereq: options.prereq,
      reason: options.reason?.trim() ?? ''
    })
  );
}

function runPrereqNa(options: PrereqNaOptions, io: ProgramIO): void {
  const asJson = options.json === true;
  const sessionId = resolveSession(options);
  if (sessionId === null) {
    refusal({
      io,
      asJson,
      code: 'SESSION_ID_REQUIRED',
      message: 'no usable session id resolved',
      data: { project: options.project }
    });
    return;
  }
  // A RECORDING needs the reason; a WITHDRAWAL removes one and has nothing to
  // explain. The store still enforces a non-empty reason for every entry it
  // writes (`assertReason`), so this guard only decides which mode needs it.
  const reason = (options.reason ?? '').trim();
  if (options.withdraw !== true && reason.length === 0) {
    refusal({
      io,
      asJson,
      code: 'PREREQ_NA_REASON_REQUIRED',
      message: '--reason must not be empty when recording (it is not needed with --withdraw)',
      data: { rid: options.rid, prereq: options.prereq }
    });
    return;
  }
  try {
    runRecord(options, io, sessionId);
  } catch (error: unknown) {
    if (error instanceof PrereqNaInputError) {
      refusal({ io, asJson, code: 'PREREQ_NA_INVALID_INPUT', message: error.message, data: {} });
      return;
    }
    refusal({
      io,
      asJson,
      code: 'PREREQ_NA_FAILED',
      message: getErrorMessage(error),
      data: { rid: options.rid, prereq: options.prereq }
    });
  }
}

export function registerRequestPrereqNaCommand(request: Command, io: ProgramIO): void {
  addJsonOption(
    request
      .command('prereq-na')
      .description(DESCRIPTION)
      .requiredOption('--rid <request-id>', 'request id the N/A belongs to')
      .requiredOption('--prereq <path>', 'prerequisite path, e.g. mut/mut-report.json')
      .option('--reason <text>', 'why this prerequisite does not apply (required to record)')
      .requiredOption('--project <path>', 'target project root')
      .option('--session-id <session>', 'session the record lands in (default: active session)')
      .option('--withdraw', 'remove a previously recorded N/A')
  ).action((options: PrereqNaOptions) => runPrereqNa(options, io));
}
