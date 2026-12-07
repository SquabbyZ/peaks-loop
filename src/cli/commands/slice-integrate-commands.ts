/**
 * v2.15.0 follow-up — G6: peaks slice integrate CLI.
 *
 *   - `peaks slice integrate --slices <id1,id2,...> --project <path>`
 *     Verifies that the public contracts of multiple completed slices
 *     integrate cleanly (no duplicate exports, no signature drift).
 *     Pure read of .peaks/_runtime/<sid>/dispatch/contracts/.
 */

import type { Command } from 'commander';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getCurrentSessionId } from '../../services/skills/skill-presence-service.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { SLICE_ID_PATTERN } from '../../services/sc/sc-service.js';
import { integrateSlices } from '../../services/slice/slice-integration.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import type { SliceContract } from '../../services/dispatch/contract-store.js';

function loadContractsForSlices(
  projectRoot: string,
  sessionId: string,
  sliceIds: readonly string[]
): SliceContract[] {
  // Sid axis: `--session-id` reaches this join unmodified.
  if (isUnsafePathInput(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId} (must be a single path segment)`);
  }
  const dir = resolve(projectRoot, '.peaks', '_runtime', sessionId, 'dispatch', 'contracts');
  if (!existsSync(dir)) return [];
  const result: SliceContract[] = [];
  for (const sliceId of sliceIds) {
    // Slice-id axis: the id becomes the FILENAME below, so `--slices a,../..`
    // reads a JSON file outside the contracts dir. Guarded 2026-09-14 (repair
    // the session guard above covers the other axis and this one was open.
    // Skipped with a warning rather than thrown, matching this function's
    // existing contract for a contract it cannot read.
    //
    // NOTE for the instrument: rule D in
    // `tests/unit/runtime/no-runtime-input-guard.test.ts` does NOT see this
    // site — its root is the local `const dir` above, not a same-file call, so
    // it is that rule's limit (m). The guard is real; the coverage is not
    // claimed.
    if (!SLICE_ID_PATTERN.test(sliceId)) {
      console.warn(
        `loadContractsForSlices: skipping invalid slice id ${JSON.stringify(sliceId)} (must be a single filename segment)`
      );
      continue;
    }
    const file = join(dir, `${sliceId}.json`);
    if (!existsSync(file)) continue;
    try {
      const raw = readFileSync(file, 'utf8');
      result.push(JSON.parse(raw) as SliceContract);
    } catch (err) {
      // skip malformed contracts but warn (silent-warning-detector)
      console.warn(
        `loadContractsForSlices: skipping malformed contract at ${file}: ${(err as Error).message}`
      );
    }
  }
  return result;
}

type SliceIntegrateContext = {
  projectRoot: string;
  sessionId: string;
  sliceIds: string[];
};

function printSliceIntegrateTooFew(
  io: ProgramIO,
  context: SliceIntegrateContext,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'slice-integrate',
      'TOO_FEW_SLICES',
      'need at least 2 slice ids to verify integration',
      context,
      ['Pass --slices id1,id2,id3 (at least 2).']
    ),
    json
  );
  process.exitCode = 1;
}

function printSliceIntegrateNoContracts(
  io: ProgramIO,
  context: SliceIntegrateContext,
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(
      'slice-integrate',
      'NO_CONTRACTS',
      `no contracts found for the given slice ids under session ${context.sessionId}`,
      context,
      ['Run `peaks contract write` first, or check --session-id.']
    ),
    json
  );
  process.exitCode = 1;
}

function printSliceIntegrateReport(
  io: ProgramIO,
  context: SliceIntegrateContext,
  report: ReturnType<typeof integrateSlices>,
  json: boolean | undefined
): void {
  printResult(
    io,
    ok(
      'slice-integrate',
      { projectRoot: context.projectRoot, sessionId: context.sessionId, report },
      [],
      report.ok
        ? []
        : [
            `${report.summary.errors} integration error(s) found.`,
            'Address duplicate exports / signature drift before merging slices.'
          ]
    ),
    json
  );
  if (!report.ok) process.exitCode = 1;
}

function runSliceIntegrate(
  io: ProgramIO,
  opts: { slices: string; sessionId?: string; project?: string; json?: boolean }
): void {
  const projectRoot = opts.project ?? resolve(process.cwd());
  const sessionId = opts.sessionId ?? getCurrentSessionId(projectRoot) ?? 'unknown-sid';
  const sliceIds = opts.slices
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const context = { projectRoot, sessionId, sliceIds };
  if (sliceIds.length < 2) {
    printSliceIntegrateTooFew(io, context, opts.json ?? false);
    return;
  }
  const contracts = loadContractsForSlices(projectRoot, sessionId, sliceIds);
  if (contracts.length === 0) {
    printSliceIntegrateNoContracts(io, context, opts.json ?? false);
    return;
  }
  const report = integrateSlices({ contracts });
  printSliceIntegrateReport(io, context, report, opts.json ?? false);
}

export function registerSliceIntegrateCommands(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('slice-integrate')
      .description(
        'v2.15.0 follow-up G6: verify that multiple completed slice contracts integrate cleanly. ' +
          'Reads the contracts of the given slice ids (from .peaks/_runtime/<sid>/dispatch/contracts/) ' +
          'and reports duplicate exports / signature drift. The 12 Gaps memory: in the layered-parallel ' +
          'execution model (G12), slices complete out of order — this catches the integration breaks ' +
          'before downstream consumers see them.'
      )
      .requiredOption('--slices <list>', 'comma-separated slice ids to integrate-verify')
      .option('--session-id <sid>', 'session id (default: read from .peaks/_runtime/session.json)')
      .option('--project <path>', 'project root (default: cwd)')
  ).action((opts: { slices: string; sessionId?: string; project?: string; json?: boolean }) =>
    runSliceIntegrate(io, opts)
  );
}
