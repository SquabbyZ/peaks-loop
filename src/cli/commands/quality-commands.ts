/**
 * `peaks quality` — internal primitives for the quality lanes.
 *
 * The user never types these verbs; a skill maps natural language onto them.
 * Each action owns the process exit code; services return reports so tests can
 * call them without touching `process.exitCode`.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { checkEnvelope, exitForStatus } from './quality-check-envelope.js';
import { releaseIdOrLocal, resolveCheckStage, resolveGateStage } from './quality-command-inputs.js';
import { loadFrozenScope } from '../../services/quality/quality-scope-io.js';
import { loadQualityConfig } from '../../services/quality/quality-config.js';
import { runRouteCheck } from '../../services/quality/quality-route-check.js';
import { runStyleCheck } from '../../services/quality/quality-style-report.js';
import { runTestCaseCheck } from '../../services/quality/quality-testcases-report.js';
import {
  runMeasurementKind,
  runDesignKind,
  type MeasurementKind
} from './quality-command-measurements.js';
import { registerScopeCommands } from './quality-scope-commands.js';
import { registerReportCommand } from './quality-report-command.js';
import { registerToolchainCommands } from './quality-toolchain-commands.js';
import { registerIssueCommands } from './quality-issue-commands.js';
import { registerTestcaseGenerateCommands } from './quality-testcase-generate-command.js';
import { registerKnowledgeCommands } from './quality-knowledge-command.js';
import { registerAcceptanceCommand } from './quality-acceptance-command.js';
import { registerQualityBenchmarkCommand } from './quality-benchmark-command.js';
import { runGate, type GateOutcome } from '../../services/quality/quality-gate.js';
import {
  QualityInputError,
  type QualityCheckReport
} from '../../services/quality/quality-types.js';

type CommonOptions = { project?: string; json?: boolean };
type CheckOptions = CommonOptions & {
  kind?: string;
  stage?: string;
  release?: string;
  url?: string;
  input?: string;
  expected?: string;
  actual?: string;
  owner?: string;
  allowLiveAi?: boolean;
  allowLive?: boolean;
  replay?: boolean;
};
type GateOptions = CommonOptions & { release?: string; stage?: string };

function projectRoot(options: CommonOptions): string {
  return options.project ?? process.cwd();
}

function handleCheckError(io: ProgramIO, asJson: boolean, error: unknown): void {
  const code = error instanceof QualityInputError ? error.code : 'QUALITY_ERROR';
  printResult(
    io,
    fail('quality.check', code, getErrorMessage(error), { status: 'not-run', findings: null }, [
      'Verify the quality config, scope, manifests and git history.'
    ]),
    asJson
  );
  process.exitCode = 2;
}

type CheckKind =
  | 'routes'
  | 'style'
  | 'testcases'
  | 'api-latency'
  | 'web-perf'
  | 'contract'
  | 'design'
  | 'load'
  | 'e2e'
  | 'ai-eval'
  | 'side-effects'
  | 'cli';

const MEASUREMENT_KINDS: ReadonlySet<CheckKind> = new Set([
  'api-latency',
  'web-perf',
  'contract',
  'load',
  'e2e',
  'ai-eval',
  'side-effects',
  'cli'
]);

function isMeasurementKind(kind: CheckKind): kind is MeasurementKind {
  return MEASUREMENT_KINDS.has(kind);
}

function resolveKind(raw: string | undefined): CheckKind {
  const kind = raw ?? 'routes';
  const kinds: readonly CheckKind[] = [
    'routes',
    'style',
    'testcases',
    'api-latency',
    'web-perf',
    'contract',
    'design',
    'load',
    'e2e',
    'ai-eval',
    'side-effects',
    'cli'
  ];
  if ((kinds as readonly string[]).includes(kind)) return kind as CheckKind;
  throw new QualityInputError(
    'QUALITY_KIND_UNSUPPORTED',
    `check kind "${kind}" is not implemented; use ${kinds.join(', ')}`
  );
}

type ReportContext = {
  readonly root: string;
  readonly config: ReturnType<typeof loadQualityConfig>;
  readonly releaseId: string;
  readonly stage: ReturnType<typeof resolveCheckStage>;
  readonly options: CheckOptions;
};

async function reportForKind(kind: CheckKind, context: ReportContext): Promise<QualityCheckReport> {
  const { root, config, releaseId, stage, options } = context;
  const owner = options.owner === undefined ? {} : { owner: options.owner };
  if (kind === 'style') {
    return runStyleCheck({ projectRoot: root, config, releaseId, stage, ...owner });
  }
  if (kind === 'testcases') {
    return runTestCaseCheck({
      projectRoot: root,
      config,
      releaseId,
      stage,
      inputPath: options.input ?? '',
      ...owner
    });
  }
  if (kind === 'design') {
    return runDesignKind({
      root,
      config,
      releaseId,
      stage,
      expected: options.expected,
      actual: options.actual,
      url: options.url,
      owner: options.owner
    });
  }
  if (isMeasurementKind(kind)) {
    return runMeasurementKind(kind, {
      root,
      config,
      releaseId,
      stage,
      url: options.url,
      owner: options.owner,
      allowLiveAi: options.allowLiveAi === true,
      allowLive: options.allowLive === true,
      replay: options.replay === true
    });
  }
  const preview = options.url === undefined ? {} : { previewUrl: options.url };
  return runRouteCheck({ projectRoot: root, config, releaseId, stage, ...preview, ...owner });
}

async function runCheckAction(io: ProgramIO, options: CheckOptions): Promise<void> {
  const asJson = options.json ?? false;
  const root = projectRoot(options);
  try {
    const kind = resolveKind(options.kind);
    const stage = resolveCheckStage(options.stage);
    const config = loadQualityConfig(root);
    const releaseId = releaseIdOrLocal(root, config, options.release);
    if (kind === 'testcases' && (options.input === undefined || options.input.length === 0)) {
      throw new QualityInputError(
        'QUALITY_TESTCASES_INPUT_MISSING',
        '--input <cases.md> is required for the testcases kind'
      );
    }
    const report = await reportForKind(kind, { root, config, releaseId, stage, options });
    printResult(io, checkEnvelope(report), asJson);
    process.exitCode = exitForStatus(report.status);
  } catch (error) {
    handleCheckError(io, asJson, error);
  }
}

function gateEnvelope(outcome: GateOutcome): ResultEnvelope<GateOutcome['report']> {
  const { report, code } = outcome;
  if (report.status === 'pass') return { ...ok('quality.gate', report), code };
  const message =
    report.findings[0]?.message ??
    report.checks.find((check) => check.status !== 'pass')?.message ??
    'the release gate did not pass';
  return { ...fail('quality.gate', code, message, report), code };
}

async function runGateAction(io: ProgramIO, options: GateOptions): Promise<void> {
  const root = projectRoot(options);
  try {
    const stage = resolveGateStage(options.stage);
    const config = loadQualityConfig(root);
    const releaseId = options.release ?? loadFrozenScope(root, config).releaseId;
    const outcome = runGate({ projectRoot: root, config, releaseId, stage });
    printResult(io, gateEnvelope(outcome), options.json);
    process.exitCode = outcome.exitCode;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.gate',
        error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
        getErrorMessage(error),
        {
          status: 'blocked'
        }
      ),
      options.json
    );
    process.exitCode = 2;
  }
}

export function registerQualityCommands(program: Command, io: ProgramIO): void {
  const quality = program
    .command('quality')
    .description('Internal quality-lane primitives (the quality skills call these for the user)');

  registerScopeCommands(quality, io);

  addJsonOption(
    quality
      .command('check')
      .description(
        'Run a routes, style, testcases, api-latency, web-perf, contract, design, load, e2e, ai-eval, side-effects or cli check'
      )
      .option(
        '--kind <kind>',
        'check kind (routes | style | testcases | api-latency | web-perf | contract | design | load | e2e | ai-eval | side-effects | cli)',
        'routes'
      )
      .option('--stage <stage>', 'build | pre-release', 'build')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--release <id>', 'release identifier')
      .option('--url <url>', 'preview/staging URL, or page context for the design kind')
      .option('--input <path>', 'Markdown test-case file for the testcases kind')
      .option('--expected <png>', 'design draft PNG for the design kind')
      .option('--actual <png>', 'rendered screenshot PNG for the design kind')
      .option(
        '--allow-live-ai',
        'allow a live model call for an e2e suite; the config must also set allowLiveAi'
      )
      .option('--allow-live', 'allow a live ai-eval run; the config must also set allowLive')
      .option('--replay', 're-score the stored ai-eval samples with no new request')
      .option('--owner <name>', 'person responsible for this run', 'peaks-quality')
  ).action((options: CheckOptions) => runCheckAction(io, options));

  registerReportCommand(quality, io);
  registerToolchainCommands(quality, io);
  registerIssueCommands(quality, io);
  registerTestcaseGenerateCommands(quality, io);
  registerKnowledgeCommands(quality, io);
  registerAcceptanceCommand(quality, io);
  registerQualityBenchmarkCommand(quality, io);

  addJsonOption(
    quality
      .command('gate')
      .description('Evaluate the release gate at pre-release, or verify a promotion artifact')
      .option('--release <id>', 'release identifier')
      .option('--stage <stage>', 'pre-release | promote', 'pre-release')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: GateOptions) => runGateAction(io, options));
}
