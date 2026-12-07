import { printResult, type ProgramIO } from '../cli-helpers.js';
import { fail } from 'peaks-loop-shared/result';

export function printVerdictRidRequired(io: ProgramIO, json: boolean | undefined): void {
  printResult(
    io,
    fail('verdict.aggregate', 'RID_REQUIRED', '--from-rid is required', {}, [
      'Re-run with --from-rid <rid>'
    ]),
    json
  );
  process.exitCode = 1;
}

export function printVerdictRidInvalid(
  io: ProgramIO,
  rid: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'verdict.aggregate',
      'RID_INVALID',
      `Invalid request id: ${rid} (expected letters, digits, dots, underscores, or dashes)`,
      {},
      ['Pass the rid of the slice whose evidence you want aggregated, e.g. 2026-09-14-some-slug']
    ),
    json
  );
  process.exitCode = 1;
}

export function printVerdictSidInvalid(
  io: ProgramIO,
  sid: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'verdict.aggregate',
      'SID_INVALID',
      `Invalid session id: ${sid} (must be a single path segment)`,
      {},
      ['Pass the session id, e.g. 2026-09-14-session-abc123']
    ),
    json
  );
  process.exitCode = 1;
}
