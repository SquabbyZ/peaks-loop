/**
 * `peaks quality testcases generate|revise` — internal case-generation
 * primitives. The skills call them; the person never types them.
 *
 * The five-dimension score is the only verdict authority. A below-threshold
 * set is supplemented while the originals stay; a human confirms the final set.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Command } from 'commander';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { isInsidePath } from '../../shared/path-utils.js';
import {
  DEFAULT_KNOWLEDGE_DIR,
  loadKnowledge,
  matchKnowledge
} from '../../services/quality/quality-knowledge-load.js';
import type { KnowledgeMatch } from '../../services/quality/quality-knowledge-types.js';
import {
  generateTestCases,
  reviseTestCases
} from '../../services/quality/quality-testcase-generate.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

type CommonOptions = { project?: string; json?: boolean };
type GenerateOptions = CommonOptions & {
  input?: string;
  apiSpec?: string;
  diff?: string;
  threshold?: number;
  knowledge?: string;
};
type ReviseOptions = CommonOptions & { input?: string; threshold?: number };

const DEFAULT_THRESHOLD = 85;
const MIN_THRESHOLD = 70;
const MAX_THRESHOLD = 100;

function projectFile(projectRoot: string, value: string, flag: string): string {
  const root = resolve(projectRoot);
  const absolute = resolve(root, value);
  if (!isInsidePath(absolute, root)) {
    throw new QualityInputError(
      'QUALITY_TESTCASE_PATH_UNSAFE',
      `${flag} must stay inside the project`
    );
  }
  return absolute;
}

function readText(projectRoot: string, value: string | undefined, flag: string): string {
  if (value === undefined || value.length === 0) {
    throw new QualityInputError('QUALITY_TESTCASE_INPUT_REQUIRED', `${flag} is required`);
  }
  return readFileSync(projectFile(projectRoot, value, flag), 'utf8');
}

function thresholdOf(value: number | undefined): number {
  if (value === undefined) return DEFAULT_THRESHOLD;
  if (!Number.isInteger(value) || value < MIN_THRESHOLD || value > MAX_THRESHOLD) {
    throw new QualityInputError(
      'QUALITY_TESTCASE_THRESHOLD_INVALID',
      '--threshold must be an integer between 70 and 100'
    );
  }
  return value;
}

function summaryOf(input: {
  readonly verdict: string;
  readonly total: number;
  readonly evidencePath: string;
  readonly changed: unknown;
  readonly coverage: unknown;
  readonly supplements: number;
}): unknown {
  return {
    verdict: input.verdict,
    total: input.total,
    evidencePath: input.evidencePath,
    supplements: input.supplements,
    changed: input.changed,
    coverage: input.coverage,
    humanConfirmationRequired: true
  };
}

function knowledgeFor(
  root: string,
  options: GenerateOptions,
  requirementText: string
): KnowledgeMatch | null {
  const report = loadKnowledge({
    projectRoot: root,
    knowledgeDir: options.knowledge ?? DEFAULT_KNOWLEDGE_DIR
  });
  const required = options.knowledge !== undefined;
  if (report.status !== 'ready') {
    if (required) {
      throw new QualityInputError(
        'QUALITY_KNOWLEDGE_NOT_RUN',
        report.gaps[0]?.ask ?? 'the knowledge base is not ready'
      );
    }
    return null;
  }
  const match = matchKnowledge(report, requirementText);
  if (match.status === 'ready') return match;
  if (required) {
    throw new QualityInputError(
      'QUALITY_KNOWLEDGE_NOT_RUN',
      match.gaps[0]?.ask ?? 'no knowledge matches the requirement'
    );
  }
  return null;
}

function generateFor(root: string, options: GenerateOptions): ReturnType<typeof generateTestCases> {
  const requirementText = readText(root, options.input, '--input');
  const knowledge = knowledgeFor(root, options, requirementText);
  const apiSpec =
    options.apiSpec === undefined
      ? null
      : (JSON.parse(readText(root, options.apiSpec, '--api-spec')) as unknown);
  const diff = options.diff === undefined ? null : readText(root, options.diff, '--diff');
  return generateTestCases({
    projectRoot: root,
    requirementText,
    apiSpec,
    diff,
    threshold: thresholdOf(options.threshold),
    now: new Date().toISOString(),
    knowledge
  });
}

function runGenerate(io: ProgramIO, options: GenerateOptions): void {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    const outcome = generateFor(root, options);
    const summary = summaryOf({
      verdict: outcome.evaluation.after.verdict,
      total: outcome.evaluation.after.total,
      evidencePath: outcome.evidencePath,
      changed: outcome.evaluation.changed,
      coverage: outcome.coverage,
      supplements: outcome.evaluation.supplements.length
    });
    const passed = outcome.evaluation.after.verdict === 'pass';
    printResult(
      io,
      passed
        ? ok('quality.testcases.generate', summary)
        : fail(
            'quality.testcases.generate',
            outcome.evaluation.after.verdict === 'reject'
              ? 'QUALITY_TESTCASES_REJECT'
              : 'QUALITY_TESTCASES_NEEDS_SUPPLEMENT',
            `score ${outcome.evaluation.after.total} (${outcome.evaluation.after.verdict}); originals kept; a human must confirm`,
            summary
          ),
      asJson
    );
    process.exitCode = passed ? 0 : 2;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.testcases.generate',
        error instanceof QualityInputError ? error.code : 'QUALITY_TESTCASE_GENERATE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

function reviseFor(root: string, options: ReviseOptions): ReturnType<typeof reviseTestCases> {
  return reviseTestCases({
    projectRoot: root,
    casesText: readText(root, options.input, '--input'),
    threshold: thresholdOf(options.threshold),
    now: new Date().toISOString()
  });
}

function runRevise(io: ProgramIO, options: ReviseOptions): void {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    const outcome = reviseFor(root, options);
    const summary = summaryOf({
      verdict: outcome.evaluation.after.verdict,
      total: outcome.evaluation.after.total,
      evidencePath: outcome.evidencePath,
      changed: outcome.evaluation.changed,
      coverage: outcome.coverage,
      supplements: outcome.evaluation.supplements.length
    });
    const passed = outcome.evaluation.after.verdict === 'pass';
    printResult(
      io,
      passed
        ? ok('quality.testcases.revise', summary)
        : fail(
            'quality.testcases.revise',
            outcome.evaluation.after.verdict === 'reject'
              ? 'QUALITY_TESTCASES_REJECT'
              : 'QUALITY_TESTCASES_NEEDS_SUPPLEMENT',
            `score ${outcome.evaluation.after.total} (${outcome.evaluation.after.verdict}); originals kept; a human must confirm`,
            summary
          ),
      asJson
    );
    process.exitCode = passed ? 0 : 2;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.testcases.revise',
        error instanceof QualityInputError ? error.code : 'QUALITY_TESTCASE_REVISE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

export function registerTestcaseGenerateCommands(quality: Command, io: ProgramIO): void {
  const testcases = quality
    .command('testcases')
    .description('Internal test-case generation and revision (skills call this)');

  addJsonOption(
    testcases
      .command('generate')
      .description('Generate a case set from a requirement and score it')
      .requiredOption('--input <path>', 'requirement Markdown/plain text inside the project')
      .option('--api-spec <path>', 'optional API spec JSON inside the project')
      .option('--diff <path>', 'optional code diff inside the project')
      .option('--knowledge <path>', 'knowledge directory (default: .peaks/quality/knowledge)')
      .option('--threshold <n>', 'score threshold (70-100)', (value) => Number.parseInt(value, 10))
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: GenerateOptions) => runGenerate(io, options));

  addJsonOption(
    testcases
      .command('revise')
      .description('Score an existing case set and supplement the named deductions')
      .requiredOption('--input <path>', 'case Markdown inside the project')
      .option('--threshold <n>', 'score threshold (70-100)', (value) => Number.parseInt(value, 10))
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: ReviseOptions) => runRevise(io, options));
}
