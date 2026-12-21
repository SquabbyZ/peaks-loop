/**
 * The CLI quality check: run every declared case against the project's own
 * command-line entry point and judge exit code, stdout, stderr and a stdout
 * JSON value. Streams are captured separately (never merged), stdin is ignored
 * so a prompt cannot hang the check, the command is an argv array with no
 * shell, and any spawn failure, timeout or signal leaves the case not-run.
 */

import { spawnSync } from 'node:child_process';

import { CLI_CONTROL_LOOP, measurementFinding } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext,
  type MeasurementCheckOptions
} from './quality-measurement-report.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import { dimensionsOf, scorecardOf, statusOf } from './quality-cli-score.js';
import { evaluate, excerpt, expectationsOf } from './quality-cli-evaluate.js';
import type { CliCaseMeasurement, QualityCliCase, QualityCliConfig } from './quality-cli-types.js';
import type { QualityCheckReport, QualityFinding, QualityStatus } from './quality-types.js';

export const CLI_TOOL_VERSION = 'cli@1';

// eslint-disable-next-line no-magic-numbers -- 4 MiB bounds captured CLI output
const CLI_MAX_BUFFER_BYTES = 4 * 1024 * 1024;

function notRun(
  entry: QualityCliCase,
  reasonCode: string,
  message: string,
  startedAt: number
): CliCaseMeasurement {
  return {
    name: entry.name,
    args: entry.args,
    status: 'not-run',
    reasonCode,
    message,
    expected: expectationsOf(entry.expect).join('; '),
    observed: null,
    exitCode: null,
    durationMs: Date.now() - startedAt
  };
}

function reasonForSpawnError(error: Error): { readonly code: string; readonly message: string } {
  const code = (error as NodeJS.ErrnoException).code ?? 'ERROR';
  if (code === 'ETIMEDOUT') return { code: 'QUALITY_CLI_TIMEOUT', message: 'command timed out' };
  if (code === 'ENOBUFS') {
    return { code: 'QUALITY_CLI_OUTPUT_TOO_LARGE', message: 'command output exceeded the buffer' };
  }
  return {
    code: 'QUALITY_CLI_SPAWN_FAILED',
    message: `could not start the command: ${error.message}`
  };
}

function binaryOf(config: QualityCliConfig): string {
  return config.command[0] === 'node' ? process.execPath : (config.command[0] ?? '');
}

function spawnFailure(
  entry: QualityCliCase,
  error: Error,
  timeoutMs: number,
  startedAt: number
): CliCaseMeasurement {
  const reason = reasonForSpawnError(error);
  const suffix = reason.code === 'QUALITY_CLI_TIMEOUT' ? ` after ${timeoutMs}ms` : '';
  return notRun(entry, reason.code, `${reason.message}${suffix}`, startedAt);
}

function observedOf(exitCode: number, stdout: string, stderr: string): string {
  const out = excerpt(stdout) || '(empty)';
  const err = excerpt(stderr) || '(empty)';
  return `exit=${exitCode}; stdout=${out}; stderr=${err}`;
}

type ResultInput = {
  readonly entry: QualityCliCase;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly startedAt: number;
};

function resultMeasurement(input: ResultInput): CliCaseMeasurement {
  const { entry, stdout, stderr, exitCode, startedAt } = input;
  const problems = evaluate(entry.expect, stdout, stderr, exitCode);
  const passed = problems.length === 0;
  return {
    name: entry.name,
    args: entry.args,
    status: passed ? 'pass' : 'fail',
    reasonCode: passed ? null : 'QUALITY_CLI_CASE_FAILED',
    message: passed ? 'matched every expectation' : problems.join('; '),
    expected: expectationsOf(entry.expect).join('; '),
    observed: observedOf(exitCode, stdout, stderr),
    exitCode,
    durationMs: Date.now() - startedAt
  };
}

function runCase(
  projectRoot: string,
  config: QualityCliConfig,
  entry: QualityCliCase
): CliCaseMeasurement {
  const startedAt = Date.now();
  const result = spawnSync(binaryOf(config), [...config.command.slice(1), ...entry.args], {
    cwd: projectRoot,
    timeout: config.timeoutMs,
    encoding: 'utf8',
    maxBuffer: CLI_MAX_BUFFER_BYTES,
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (result.error !== undefined) {
    return spawnFailure(entry, result.error, config.timeoutMs, startedAt);
  }
  if (result.status === null) {
    return notRun(
      entry,
      'QUALITY_CLI_SIGNAL',
      `command was terminated by signal ${result.signal ?? 'unknown'}`,
      startedAt
    );
  }
  return resultMeasurement({
    entry,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    exitCode: result.status,
    startedAt
  });
}

function summaryOf(cases: readonly CliCaseMeasurement[], envHash: string): MeasurementSummary {
  return {
    kind: 'cli',
    toolVersion: CLI_TOOL_VERSION,
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: null,
    contract: null,
    cli: { cases }
  };
}

function findingsOf(cases: readonly CliCaseMeasurement[]): QualityFinding[] {
  return cases
    .filter((entry) => entry.status === 'fail')
    .map((entry) =>
      measurementFinding({
        checkId: 'cli',
        ruleId: 'QUALITY_CLI_CASE_FAILED',
        message: `${entry.name}: ${entry.message}`
      })
    );
}

function reportStatus(cases: readonly CliCaseMeasurement[]): QualityStatus {
  return statusOf(cases);
}

export async function runCliCheck(options: MeasurementCheckOptions): Promise<QualityCheckReport> {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash(CLI_TOOL_VERSION);
  const base = baseMeasurementReport({
    options,
    kind: 'cli',
    controlLoop: CLI_CONTROL_LOOP,
    startedAt
  });
  const configured = options.config.cli;
  if (configured.cases.length === 0) {
    const empty: CliCaseMeasurement[] = [];
    return finishMeasurementReport({
      options,
      context,
      report: {
        ...base,
        measurements: summaryOf(empty, envHash),
        reasonCode: 'QUALITY_CLI_CASES_MISSING',
        warnings: ['config.cli.cases is empty; no CLI case was run'],
        scorecard: scorecardOf(dimensionsOf(empty))
      }
    });
  }
  const cases = configured.cases.map((entry) => runCase(options.projectRoot, configured, entry));
  const status = reportStatus(cases);
  const notRunCase = cases.find((entry) => entry.status === 'not-run');
  const warnings = cases
    .filter((entry) => entry.status === 'not-run')
    .map((entry) => `${entry.name}: ${entry.message}`);
  return finishMeasurementReport({
    options,
    context,
    report: {
      ...base,
      status,
      findings: status === 'fail' ? findingsOf(cases) : [],
      warnings,
      measurements: summaryOf(cases, envHash),
      ...(status === 'not-run'
        ? { reasonCode: notRunCase?.reasonCode ?? 'QUALITY_CLI_NOT_RUN' }
        : {}),
      scorecard: scorecardOf(dimensionsOf(cases))
    }
  });
}
