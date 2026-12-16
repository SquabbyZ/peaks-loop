/**
 * `peaks quality api|e2e|ui|doctor` — internal toolchain primitives.
 *
 * The user never types these; the quality skills call them. A run that cannot
 * start is NOT-RUN (exit 2), never green. The doctor only reports and prints a
 * remediation; it never installs.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { registerScreenCommand } from './quality-screen-command.js';
import { runQualityTool } from '../../services/quality/quality-tool-adapters.js';
import { formatDoctorLine, runToolDoctor } from '../../services/quality/quality-tool-doctor.js';
import type {
  ToolAdapterId,
  ToolDoctorReport,
  ToolRunOptions,
  ToolRunReport
} from '../../services/quality/quality-tool-types.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

type ToolOptions = {
  project?: string;
  json?: boolean;
  collection?: string;
  env?: string;
  junit?: string;
  delay?: number;
  iterations?: number;
  config?: string;
  grep?: string;
  tag?: string;
  headed?: boolean;
  resultDir?: string;
  reporter?: string;
  allowExternal?: boolean;
  reuse?: string;
};

type DoctorOptions = { project?: string; json?: boolean };

type LegacyAdapterId = Exclude<ToolAdapterId, 'clipy'>;

const COMMANDS: Readonly<Record<LegacyAdapterId, string>> = {
  hoppscotch: 'quality.tool.api',
  e2e: 'quality.tool.e2e',
  midscene: 'quality.tool.ui'
};

function projectRoot(options: { project?: string }): string {
  return options.project ?? process.cwd();
}

function runOptions(id: LegacyAdapterId, options: ToolOptions): ToolRunOptions {
  if (id === 'hoppscotch') {
    return {
      collection: options.collection,
      env: options.env,
      junit: options.junit,
      delayMs: options.delay,
      iterations: options.iterations,
      reuse: options.reuse
    };
  }
  if (id === 'e2e') {
    return {
      config: options.config,
      grep: options.grep,
      tag: options.tag,
      headed: options.headed,
      allowExternal: options.allowExternal,
      reuse: options.reuse
    };
  }
  return {
    config: options.config,
    resultDir: options.resultDir,
    reporter: options.reporter,
    allowExternal: options.allowExternal,
    reuse: options.reuse
  };
}

function toolEnvelope(id: LegacyAdapterId, report: ToolRunReport): ResultEnvelope<ToolRunReport> {
  if (report.status === 'pass') return { ...ok(COMMANDS[id], report), code: 'QUALITY_TOOL_PASS' };
  return {
    ...fail(COMMANDS[id], report.reasonCode ?? 'QUALITY_TOOL_NOT_RUN', report.message, report),
    code: report.reasonCode ?? 'QUALITY_TOOL_NOT_RUN'
  };
}

async function runToolAction(
  io: ProgramIO,
  id: LegacyAdapterId,
  options: ToolOptions,
  payload: { readonly files?: readonly string[]; readonly input?: string } = {}
): Promise<void> {
  const asJson = options.json ?? false;
  try {
    const base = runOptions(id, options);
    const adapterOptions =
      id === 'e2e'
        ? { ...base, files: payload.files ?? [] }
        : id === 'midscene'
          ? { ...base, input: payload.input }
          : base;
    const report = await runQualityTool({
      id,
      projectRoot: projectRoot(options),
      options: adapterOptions
    });
    printResult(io, toolEnvelope(id, report), asJson);
    process.exitCode = report.status === 'pass' ? 0 : 2;
  } catch (error) {
    printResult(
      io,
      fail(
        COMMANDS[id],
        error instanceof QualityInputError ? error.code : 'QUALITY_TOOL_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

function doctorEnvelope(report: ToolDoctorReport): ResultEnvelope<ToolDoctorReport> {
  if (report.status === 'ready')
    return { ...ok('quality.doctor', report), code: 'QUALITY_TOOL_READY' };
  return {
    ...fail('quality.doctor', 'QUALITY_TOOL_NOT_RUN', report.summary, report),
    code: 'QUALITY_TOOL_NOT_RUN'
  };
}

function runDoctorAction(io: ProgramIO, options: DoctorOptions): void {
  const report = runToolDoctor({ projectRoot: projectRoot(options) });
  if (options.json === true) {
    printResult(io, doctorEnvelope(report), true);
  } else {
    for (const row of report.rows) io.stdout(formatDoctorLine(row));
    io.stdout(report.summary);
  }
  process.exitCode = report.status === 'ready' ? 0 : 2;
}

function registerApiCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('api')
      .description(
        'Internal: run a Hoppscotch collection as supplemental evidence (skills call this)'
      )
      .option('--collection <path>', 'Hoppscotch collection JSON inside the project')
      .option('--env <path>', 'Hoppscotch environment JSON inside the project')
      .option('--junit <path>', 'write a JUnit report to this project path')
      .option('--delay <ms>', 'delay between requests', (value) => Number.parseInt(value, 10))
      .option('--iterations <n>', 'iteration count', (value) => Number.parseInt(value, 10))
      .option('--reuse <path>', 'reuse evidence only when the tool version still matches')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: ToolOptions) => runToolAction(io, 'hoppscotch', options));
}

function registerE2ECommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('e2e')
      .description(
        'Internal: run the e2e agentic suite as supplemental evidence (skills call this)'
      )
      .argument('[files...]', 'test files or directories inside the project')
      .option('--config <path>', 'e2e config file')
      .option('--grep <pattern>', 'only tests whose title matches')
      .option('--tag <tags>', 'only tests carrying these tags')
      .option('--headed', 'show the UI while tests run')
      .option('--allow-external', 'consent to external model calls for this run only')
      .option('--reuse <path>', 'reuse evidence only when the tool version still matches')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((files: string[], options: ToolOptions) => runToolAction(io, 'e2e', options, { files }));
}

function registerUiCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('ui')
      .description('Internal: run a Midscene UI case as supplemental evidence (skills call this)')
      .argument('<input>', 'YAML file or directory inside the project')
      .option('--config <path>', 'Midscene config file')
      .option('--result-dir <path>', 'project path for result artifacts')
      .option('--reporter <name>', 'default | verbose')
      .option('--allow-external', 'consent to external AI calls for this run only')
      .option('--reuse <path>', 'reuse evidence only when the tool version still matches')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((input: string, options: ToolOptions) =>
    runToolAction(io, 'midscene', options, { input })
  );
}

function registerDoctorCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('doctor')
      .description('Internal: report tool availability and versions as READY or NOT-RUN')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: DoctorOptions) => runDoctorAction(io, options));
}

export function registerToolchainCommands(quality: Command, io: ProgramIO): void {
  registerApiCommand(quality, io);
  registerE2ECommand(quality, io);
  registerUiCommand(quality, io);
  registerScreenCommand(quality, io);
  registerDoctorCommand(quality, io);
}
