/**
 * Shared option parsing and error printers for the `peaks polyrepo` commands.
 * Extracted from `polyrepo-commands.ts` so that module stays under the 300
 * raw-line cap; messages and exit codes are unchanged.
 */

import { fail } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';

export function parseChildren(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function resolveRoot(explicit: string | undefined): string {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  return process.cwd();
}

export function printPolyrepoDispatchInvalidRole(
  io: ProgramIO,
  role: string | undefined,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail('polyrepo.dispatch', 'INVALID_ROLE', `--role must be prd | rd | qa (got "${role}")`, {}, [
      'Re-run with --role prd (or rd / qa).'
    ]),
    json
  );
  process.exitCode = 1;
}

export function printPolyrepoDispatchArtifactNotFound(
  io: ProgramIO,
  artifact: string,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'polyrepo.dispatch',
      'ARTIFACT_NOT_FOUND',
      `source artifact does not exist: ${artifact}`,
      {},
      ['Verify the path or pass an absolute path.']
    ),
    json
  );
  process.exitCode = 1;
}
