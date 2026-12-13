/**
 * `peaks quality accept` — internal product-acceptance primitive.
 *
 * It maps each acceptance criterion to its evidence and proposes accept,
 * reject or not-run. A final accept/reject is recorded only with explicit human
 * confirmation; a not-run is never an accept.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Command } from 'commander';
import { fail, getErrorMessage, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { isInsidePath } from '../../shared/path-utils.js';
import { safeFileStem } from '../../services/quality/quality-evidence.js';
import { evaluateAcceptance } from '../../services/quality/quality-acceptance-evaluate.js';
import type {
  AcceptanceReport,
  RecordedDecision
} from '../../services/quality/quality-acceptance-types.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

type AcceptOptions = {
  requirement?: string;
  criteria?: string;
  cases?: string;
  release?: string;
  stage?: string;
  confirm?: boolean;
  decision?: string;
  project?: string;
  json?: boolean;
};

function projectFile(projectRoot: string, value: string, flag: string): string {
  const root = resolve(projectRoot);
  const absolute = resolve(root, value);
  if (!isInsidePath(absolute, root)) {
    throw new QualityInputError(
      'QUALITY_ACCEPTANCE_PATH_UNSAFE',
      `${flag} must stay inside the project`
    );
  }
  return absolute;
}

function readText(projectRoot: string, value: string | undefined, flag: string): string {
  if (value === undefined || value.length === 0) {
    throw new QualityInputError('QUALITY_ACCEPTANCE_INPUT_MISSING', `${flag} is required`);
  }
  return readFileSync(projectFile(projectRoot, value, flag), 'utf8');
}

function releaseOf(value: string | undefined): string {
  const release = value ?? 'local';
  // The release id becomes part of an evidence filename. It is reduced to one
  // safe segment here AND again where the stem is built, so a separator or a
  // parent segment can never leave the quality directory.
  const safe = safeFileStem(release);
  if (safe === '.' || safe === '..' || safe.length === 0) {
    throw new QualityInputError(
      'QUALITY_ACCEPTANCE_RELEASE_UNSAFE',
      '--release has no usable file id'
    );
  }
  return safe;
}

function decisionOf(options: AcceptOptions): RecordedDecision | null {
  if (options.confirm !== true) return null;
  if (options.decision === 'accept' || options.decision === 'reject') return options.decision;
  throw new QualityInputError(
    'QUALITY_ACCEPTANCE_DECISION_REQUIRED',
    '--confirm needs --decision accept or --decision reject'
  );
}

function reportFor(
  root: string,
  options: AcceptOptions,
  decision: RecordedDecision | null
): AcceptanceReport {
  return evaluateAcceptance({
    projectRoot: root,
    releaseId: releaseOf(options.release),
    stage: options.stage ?? 'pre-release',
    criteriaText: readText(root, options.criteria, '--criteria'),
    casesText: options.cases === undefined ? null : readText(root, options.cases, '--cases'),
    casesPath: options.cases ?? null,
    decision,
    now: new Date().toISOString()
  });
}

function envelopeFor(
  report: AcceptanceReport,
  decision: RecordedDecision | null,
  requirement: string
): ResultEnvelope<AcceptanceReport> {
  if (decision === null) {
    return fail(
      'quality.accept',
      'QUALITY_ACCEPTANCE_CONFIRMATION_REQUIRED',
      `proposed verdict: ${report.proposedVerdict}; a human must confirm before acceptance`,
      report
    );
  }
  const title = requirement.split(/\r?\n/)[0] ?? '';
  return {
    ...ok('quality.accept', report),
    message: `requirement ${title}; decision: ${decision}`
  };
}

function runAccept(io: ProgramIO, options: AcceptOptions): void {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    const requirement = readText(root, options.requirement, '--requirement');
    const decision = decisionOf(options);
    const report = reportFor(root, options, decision);
    printResult(io, envelopeFor(report, decision, requirement), asJson);
    process.exitCode = decision === null ? 2 : 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.accept',
        error instanceof QualityInputError ? error.code : 'QUALITY_ACCEPTANCE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

export function registerAcceptanceCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('accept')
      .description('Internal product acceptance: map criteria to evidence and require confirmation')
      .requiredOption('--requirement <path>', 'requirement Markdown inside the project')
      .requiredOption('--criteria <path>', 'acceptance criteria Markdown inside the project')
      .option('--cases <path>', 'optional linked test-case set inside the project')
      .option('--release <id>', 'release identifier', 'local')
      .option('--stage <stage>', 'build | pre-release', 'pre-release')
      .option('--confirm', 'record the human decision')
      .option('--decision <decision>', 'accept | reject')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: AcceptOptions) => runAccept(io, options));
}
