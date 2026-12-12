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
import {
  buildDraftScope,
  draftScopePath,
  freezeScope,
  loadFrozenScope,
  readDraftScope,
  writeScope
} from '../../services/quality/quality-scope-io.js';
import { loadQualityConfig } from '../../services/quality/quality-config.js';
import { runRouteCheck } from '../../services/quality/quality-route-check.js';
import { runStyleCheck } from '../../services/quality/quality-style-report.js';
import { runTestCaseCheck } from '../../services/quality/quality-testcases-report.js';
import { runGate, type GateOutcome } from '../../services/quality/quality-gate.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type ReleaseScope
} from '../../services/quality/quality-types.js';

type CommonOptions = { project?: string; json?: boolean };
type ScopeDraftOptions = CommonOptions & { release?: string; write?: boolean };
type ScopeFreezeOptions = CommonOptions & { by?: string };
type CheckOptions = CommonOptions & {
  kind?: string;
  stage?: string;
  release?: string;
  url?: string;
  input?: string;
  owner?: string;
};
type GateOptions = CommonOptions & { release?: string; stage?: string };

function projectRoot(options: CommonOptions): string {
  return options.project ?? process.cwd();
}

function summary(scope: ReleaseScope): {
  production: number;
  inTest: number;
  blocked: number;
  unknown: number;
} {
  const count = (decision: string): number =>
    scope.routeDecisions.filter((entry) => entry.decision === decision).length;
  return {
    production: count('production'),
    inTest: count('in-test'),
    blocked: count('blocked'),
    unknown: count('unknown')
  };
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

async function runDraftAction(io: ProgramIO, options: ScopeDraftOptions): Promise<void> {
  const root = projectRoot(options);
  try {
    if (options.release === undefined || options.release.length === 0) {
      throw new QualityInputError('QUALITY_RELEASE_ID_MISSING', '--release <id> is required');
    }
    const config = loadQualityConfig(root);
    const scope = buildDraftScope({ projectRoot: root, config, releaseId: options.release });
    const draftPath = draftScopePath(config);
    if (options.write === true) writeScope(root, draftPath, scope);
    printResult(
      io,
      {
        ...ok('quality.scope.draft', {
          scope,
          summary: summary(scope),
          draftPath: options.write === true ? draftPath : null
        }),
        nextActions: ['Ask the person to confirm the draft; the tool must not freeze it for them.']
      },
      options.json
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.scope.draft',
        error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
        getErrorMessage(error),
        {
          summary: null
        }
      ),
      options.json
    );
    process.exitCode = 2;
  }
}

async function runFreezeAction(io: ProgramIO, options: ScopeFreezeOptions): Promise<void> {
  const root = projectRoot(options);
  try {
    if (options.by === undefined || options.by.trim().length === 0) {
      throw new QualityInputError('QUALITY_SCOPE_FREEZE_REFUSED', '--by <person> is required');
    }
    const config = loadQualityConfig(root);
    const frozen = freezeScope(readDraftScope(root, config), options.by, new Date().toISOString());
    writeScope(root, config.scopePath, frozen);
    printResult(
      io,
      { ...ok('quality.scope.freeze', { scope: frozen, summary: summary(frozen) }) },
      options.json
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.scope.freeze',
        error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
        getErrorMessage(error),
        {
          scope: null
        }
      ),
      options.json
    );
    process.exitCode = 2;
  }
}

function resolveKind(raw: string | undefined): 'routes' | 'style' | 'testcases' {
  const kind = raw ?? 'routes';
  if (kind === 'routes' || kind === 'style' || kind === 'testcases') return kind;
  throw new QualityInputError(
    'QUALITY_KIND_UNSUPPORTED',
    `check kind "${kind}" is not implemented; use routes, style or testcases`
  );
}

type ReportContext = {
  readonly root: string;
  readonly config: ReturnType<typeof loadQualityConfig>;
  readonly releaseId: string;
  readonly stage: ReturnType<typeof resolveCheckStage>;
  readonly options: CheckOptions;
};

async function reportForKind(
  kind: 'routes' | 'style' | 'testcases',
  context: ReportContext
): Promise<QualityCheckReport> {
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

  const scope = quality.command('scope').description('Generate and freeze the release scope draft');
  addJsonOption(
    scope
      .command('draft')
      .description(
        'Generate the read-only release-scope draft from tickets, git diff and build manifests'
      )
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--release <id>', 'release identifier')
      .option('--write', 'write the draft next to the frozen scope', false)
  ).action((options: ScopeDraftOptions) => runDraftAction(io, options));

  addJsonOption(
    scope
      .command('freeze')
      .description('Freeze a confirmed draft and write release-scope.json')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--by <person>', 'person who confirmed the draft')
  ).action((options: ScopeFreezeOptions) => runFreezeAction(io, options));

  addJsonOption(
    quality
      .command('check')
      .description('Run the routes, style or testcases check at the build or pre-release stage')
      .option('--kind <kind>', 'check kind (routes | style | testcases)', 'routes')
      .option('--stage <stage>', 'build | pre-release', 'build')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--release <id>', 'release identifier')
      .option('--url <url>', 'preview/staging URL for the pre-release sentinel')
      .option('--input <path>', 'Markdown test-case file for the testcases kind')
      .option('--owner <name>', 'person responsible for this run', 'peaks-quality')
  ).action((options: CheckOptions) => runCheckAction(io, options));

  addJsonOption(
    quality
      .command('gate')
      .description('Evaluate the release gate at pre-release, or verify a promotion artifact')
      .option('--release <id>', 'release identifier')
      .option('--stage <stage>', 'pre-release | promote', 'pre-release')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: GateOptions) => runGateAction(io, options));
}
