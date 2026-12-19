/**
 * `peaks sub-agent cancel` — cancel in-flight dispatch records of one session,
 * optionally narrowed to one request or one batch, reusing the cancel service.
 */
import type { Command } from 'commander';
import { resolve } from 'node:path';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { isSinglePathSegment } from '../../services/session/getSessionDir.js';
import { IN_PROCESS_BOUNDARY_NOTE } from '../../services/signal/cancel-boundary.js';
import { cancelInFlightDispatches } from '../../services/signal/cancel-handler.js';
import { resolveSessionId } from './share-identity.js';

export interface CancelOptions {
  requestId?: string;
  batch?: string;
  sessionId?: string;
  project?: string;
  json?: boolean;
}

const CANCEL_DESCRIPTION =
  'Cancel in-flight dispatch records of the session (optionally one request or ' +
  'one batch), mark them cancelled + disposed and clean up index, lease and ' +
  'detached child.';

const CANCEL_NEXT_ACTION =
  'Inspect the cancelled dispatch records; do not re-dispatch inside the cancelled slot.';

const INVALID_SESSION_HINT = 'Pass a single session id segment without path separators.';

function refuseInvalidSession(io: ProgramIO, asJson: boolean, sessionId: string): void {
  printResult(
    io,
    fail(
      'sub-agent.cancel',
      'INVALID_SESSION_ID',
      `Invalid session id: ${sessionId} (must be a single path segment)`,
      { ok: false } as never,
      [INVALID_SESSION_HINT]
    ),
    asJson
  );
  process.exitCode = 1;
}

function executeCancel(io: ProgramIO, options: CancelOptions): void {
  const asJson = options.json === true;
  const projectRoot = resolve(options.project ?? process.cwd());
  const sessionId = resolveSessionId(options, projectRoot);
  if (!isSinglePathSegment(sessionId)) {
    refuseInvalidSession(io, asJson, sessionId);
    return;
  }
  try {
    const result = cancelInFlightDispatches(projectRoot, sessionId, {
      ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
      ...(options.batch !== undefined ? { batchId: options.batch } : {})
    });
    printResult(
      io,
      ok(
        'sub-agent.cancel',
        {
          sessionId,
          cancelled: result.cancelled,
          scanned: result.scanned,
          paths: result.paths,
          unterminatedInProcess: result.unterminatedInProcess,
          note: IN_PROCESS_BOUNDARY_NOTE
        },
        [],
        [CANCEL_NEXT_ACTION]
      ),
      asJson
    );
  } catch (error: unknown) {
    printResult(
      io,
      fail('sub-agent.cancel', 'CANCEL_FAILED', getErrorMessage(error), { ok: false } as never, [
        'Verify the project root and session id, then retry.'
      ]),
      asJson
    );
    process.exitCode = 1;
  }
}

export function registerCancelCommand(parent: Command, io: ProgramIO): void {
  addJsonOption(
    parent
      .command('cancel')
      .description(CANCEL_DESCRIPTION)
      .option('--request-id <rid>', 'cancel only records with this request id')
      .option('--batch <batchId>', 'cancel only records with this batch id')
      .option(
        '--session-id <sid>',
        'session id (default: resolve from .peaks/_runtime/session.json; falls back to PEAKS_SESSION_ID; final fallback "unknown-sid")'
      )
      .option('--project <path>', 'target project root (defaults to cwd)')
  ).action((options: CancelOptions) => executeCancel(io, options));
}
