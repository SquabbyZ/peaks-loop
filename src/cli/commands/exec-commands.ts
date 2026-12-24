// src/cli/commands/exec-commands.ts
//
// `peaks exec` runs independent script/command tasks with OS-level concurrency.
// The Go runner is preferred when usable; the Node runner is the automatic
// fallback and can also be forced with --runner node.

import type { Command } from 'commander';

import { fail, ok } from 'peaks-loop-shared/result';

import { resolveProjectRootFromCwd } from '../../services/perf/perf-baseline-service.js';
import { executeExecRun } from '../../services/exec/exec-service.js';
import {
  EXEC_MAX_JOBS,
  ExecInputError,
  ExecRunnerError,
  type ExecRunnerPreference
} from '../../services/exec/exec-types.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

type ExecCommandOptions = {
  readonly manifest: string;
  readonly project?: string;
  readonly jobs?: string;
  readonly runner?: string;
  readonly dryRun?: boolean;
  readonly json?: boolean;
};

const EXEC_COMMAND = 'exec.run';

function parseJobs(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ExecInputError('EXEC_JOBS_INVALID', 'jobs must be a positive integer');
  }
  const jobs = Number(trimmed);
  if (jobs < 1 || jobs > EXEC_MAX_JOBS) {
    throw new ExecInputError(
      'EXEC_JOBS_INVALID',
      `jobs must be between 1 and ${String(EXEC_MAX_JOBS)}`
    );
  }
  return jobs;
}

function parseRunner(raw: string | undefined): ExecRunnerPreference {
  if (raw === undefined || raw === 'auto') return 'auto';
  if (raw === 'go' || raw === 'node') return raw;
  throw new ExecInputError('EXEC_RUNNER_INVALID', 'runner must be auto, go, or node');
}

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

function registerSignalAbort(controller: AbortController): () => void {
  const onSignal = (): void => controller.abort();
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  return () => {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  };
}

async function runExecAction(io: ProgramIO, options: ExecCommandOptions): Promise<void> {
  const asJson = options.json === true;
  const projectRoot =
    options.project !== undefined ? options.project : resolveProjectRootFromCwd(process.cwd());
  const controller = new AbortController();
  const unregisterSignals = registerSignalAbort(controller);
  try {
    const jobs = parseJobs(options.jobs);
    const runner = parseRunner(options.runner);
    const result = await executeExecRun({
      projectRoot,
      manifestPath: options.manifest,
      ...(jobs === undefined ? {} : { jobs }),
      runner,
      dryRun: options.dryRun === true,
      signal: controller.signal
    });
    const exitCode = result.dryRun || result.report?.status === 'pass' ? 0 : 1;
    process.exitCode = exitCode;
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
  } catch (error) {
    process.exitCode = 1;
    printResult(
      io,
      fail(
        EXEC_COMMAND,
        errorCode(error),
        getErrorMessage(error),
        { manifest: options.manifest, projectRoot },
        ['Fix the manifest or environment named in the message, then retry.']
      ),
      asJson
    );
  } finally {
    unregisterSignals();
  }
}

/** Mount `peaks exec` as a top-level command. */
export function registerExecCommands(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('exec')
      .description(
        'Run independent script or command tasks concurrently (Go runner when usable, Node fallback otherwise).'
      )
      .requiredOption('--manifest <file>', 'path to the JSON task manifest')
      .option('--project <path>', 'project root and session scope (default: git root or cwd)')
      .option('--jobs <n>', `maximum concurrent tasks from 1 to ${String(EXEC_MAX_JOBS)}`)
      .option('--runner <kind>', 'runner selection: auto, go, or node', 'auto')
      .option('--dry-run', 'validate and write plan.json without running tasks', false)
  ).action((options: ExecCommandOptions) => runExecAction(io, options));
}
