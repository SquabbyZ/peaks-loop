// src/services/exec/exec-result-render.ts
//
// The ONE renderer of an `exec` CLI outcome. Both the in-process Commander
// action and the session daemon call it, so the daemon's stdout/stderr/exit code
// are byte-identical to today's CLI by construction rather than by a copy of
// the envelope builders.

import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../../cli/cli-helpers.js';
import { ExecInputError, ExecRunnerError } from './exec-types.js';
import type { ExecRunResult } from './exec-service.js';

export const EXEC_COMMAND = 'exec.run';

function errorCode(error: unknown): string {
  if (error instanceof ExecInputError || error instanceof ExecRunnerError) return error.code;
  return 'EXEC_FAILED';
}

function buildNextActions(
  exitCode: number,
  result: { readonly dryRun: boolean; readonly outDir: string }
): string[] {
  if (exitCode !== 0) {
    return [`Inspect task logs under ${result.outDir} and fix the failed tasks before retrying.`];
  }
  if (result.dryRun) return ['Re-run without --dry-run to execute the planned tasks.'];
  return [`Review summary.json under ${result.outDir} for per-task logs and timings.`];
}

function warningText(fallbackReason: string | null): string[] {
  return fallbackReason === null ? [] : [`Go runner unavailable: ${fallbackReason}`];
}

function failureNextActions(error: unknown): string[] {
  const fallback = 'Fix the manifest or environment named in the message, then retry.';
  if (error instanceof ExecInputError && error.nextActions !== undefined) {
    return [...error.nextActions, fallback];
  }
  return [fallback];
}

/** Print a completed run and return the process exit code it implies. */
export function renderExecSuccess(io: ProgramIO, result: ExecRunResult, asJson: boolean): number {
  const exitCode = result.dryRun || result.report?.status === 'pass' ? 0 : 1;
  printResult(
    io,
    ok(
      EXEC_COMMAND,
      result,
      warningText(result.fallbackReason),
      buildNextActions(exitCode, { dryRun: result.dryRun, outDir: result.outDir })
    ),
    asJson
  );
  return exitCode;
}

/** Print a refused/failed run (the exact `fail` envelope today's CLI emits). */
export function renderExecFailure(
  io: ProgramIO,
  error: unknown,
  labels: { readonly manifest: string; readonly projectRoot: string },
  asJson: boolean
): number {
  printResult(
    io,
    fail(EXEC_COMMAND, errorCode(error), getErrorMessage(error), labels, failureNextActions(error)),
    asJson
  );
  return 1;
}
