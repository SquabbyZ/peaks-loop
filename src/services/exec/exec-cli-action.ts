// src/services/exec/exec-cli-action.ts
//
// The body of the `peaks exec` action, shared by the in-process Commander
// command and the session daemon. It parses the CLI option strings, calls the
// existing exec service, and renders the one shared envelope (see
// `exec-result-render.ts`); the daemon never re-implements error codes.

import type { ProgramIO } from '../../cli/cli-helpers.js';
import { resolveProjectRootFromCwd } from '../perf/perf-baseline-service.js';
import { renderExecFailure, renderExecSuccess } from './exec-result-render.js';
import { executeExecRun } from './exec-service.js';
import { EXEC_MAX_JOBS, ExecInputError, type ExecRunnerPreference } from './exec-types.js';

export type ExecCliActionOptions = {
  readonly manifest: string;
  readonly project?: string;
  readonly jobs?: string;
  readonly runner?: string;
  readonly dryRun?: boolean;
  readonly json?: boolean;
};

/**
 * What a caller outside the CLI process knows that the action cannot recompute:
 * the daemon passes the already-resolved absolute root/manifest path plus the
 * labels the CLI would have printed in an error envelope.
 */
export type ExecCliResolvedContext = {
  readonly projectRoot: string;
  readonly manifestPath: string;
  readonly projectLabel: string;
  readonly manifestLabel: string;
};

export type ExecCliActionContext = {
  readonly cwd?: string;
  readonly signal?: AbortSignal;
  readonly sessionId?: string;
  readonly resolved?: ExecCliResolvedContext;
};

export function parseExecJobs(raw: string | undefined): number | undefined {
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

export function parseExecRunner(raw: string | undefined): ExecRunnerPreference {
  if (raw === undefined || raw === 'auto') return 'auto';
  if (raw === 'go' || raw === 'node') return raw;
  throw new ExecInputError('EXEC_RUNNER_INVALID', 'runner must be auto, go, or node');
}

function resolveRoots(
  options: ExecCliActionOptions,
  context: ExecCliActionContext
): { projectRoot: string; projectLabel: string; manifestPath: string; manifestLabel: string } {
  if (context.resolved !== undefined) {
    return {
      projectRoot: context.resolved.projectRoot,
      projectLabel: context.resolved.projectLabel,
      manifestPath: context.resolved.manifestPath,
      manifestLabel: context.resolved.manifestLabel
    };
  }
  const projectRoot =
    options.project !== undefined
      ? options.project
      : resolveProjectRootFromCwd(context.cwd ?? process.cwd());
  return {
    projectRoot,
    projectLabel: projectRoot,
    manifestPath: options.manifest,
    manifestLabel: options.manifest
  };
}

/** Run one `peaks exec` invocation: parse, execute, render, return the exit code. */
export async function runExecCliAction(
  io: ProgramIO,
  options: ExecCliActionOptions,
  context: ExecCliActionContext = {}
): Promise<number> {
  const asJson = options.json === true;
  const roots = resolveRoots(options, context);
  try {
    const jobs = parseExecJobs(options.jobs);
    const runner = parseExecRunner(options.runner);
    const result = await executeExecRun({
      projectRoot: roots.projectRoot,
      manifestPath: roots.manifestPath,
      ...(jobs === undefined ? {} : { jobs }),
      runner,
      dryRun: options.dryRun === true,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
      ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId })
    });
    return renderExecSuccess(io, result, asJson);
  } catch (error) {
    return renderExecFailure(
      io,
      error,
      { manifest: roots.manifestLabel, projectRoot: roots.projectLabel },
      asJson
    );
  }
}
