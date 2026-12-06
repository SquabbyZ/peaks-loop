/**
 * `peaks evaluate` — the generic 90-point evaluation surface. It validates a
 * judged review (schemaVersion 1) for one of six presets, computes the
 * deterministic weighted score and writes the advisory Markdown + HTML reports.
 *
 * Advisory only: the exit code is 0 on success and 1 on a blocked review, and an
 * unknown preset, a malformed review or a dimension that does not match the
 * preset is a blocked failure with a stable `EVALUATE_*` code.
 */
import type { Command } from 'commander';

import { fail, ok } from 'peaks-loop-shared/result';

import {
  buildEvaluation,
  writeEvaluationReport,
  type EvaluationFailure,
  type EvaluationReview,
  type EvaluationScore
} from '../../services/evaluation/evaluate.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';

export type EvaluateCliOptions = {
  project: string;
  preset: string;
  input: string;
  out?: string;
  json?: boolean;
};

const COMMAND = 'evaluate';
const PICK_DIRECTION =
  'Pick one of the three directions yourself; the evaluation is advisory, not a gate.';

function failWith(
  io: ProgramIO,
  json: boolean | undefined,
  failure: EvaluationFailure,
  projectRoot: string
): void {
  printResult(io, fail(COMMAND, failure.code, failure.message, { projectRoot }), json === true);
  process.exitCode = 1;
}

function successData(
  review: EvaluationReview,
  score: EvaluationScore,
  written: { reportPath: string; htmlReportPath: string }
): Record<string, unknown> {
  return {
    advisory: review.advisory,
    preset: score.preset,
    subject: review.subject,
    total: score.total,
    ninety: score.ninety,
    dimensions: score.dimensions,
    weights: score.weights,
    topFindings: score.topFindings,
    directions: review.directions,
    reportPath: written.reportPath,
    htmlReportPath: written.htmlReportPath
  };
}

export async function runEvaluate(options: EvaluateCliOptions, io: ProgramIO): Promise<void> {
  try {
    const built = buildEvaluation({
      projectRoot: options.project,
      preset: options.preset,
      input: options.input
    });
    if (!built.ok) {
      failWith(io, options.json, built.failure, options.project);
      return;
    }
    const written = await writeEvaluationReport({
      projectRoot: options.project,
      out: options.out,
      review: built.review,
      score: built.score
    });
    if (!written.ok) {
      failWith(io, options.json, written.failure, options.project);
      return;
    }
    const data = successData(built.review, built.score, written);
    printResult(io, ok(COMMAND, data, [], [PICK_DIRECTION]), options.json === true);
  } catch (error) {
    failWith(
      io,
      options.json,
      {
        code: 'EVALUATE_FAILED',
        message: error instanceof Error ? error.message : 'Unexpected failure'
      },
      options.project
    );
  }
}

export function registerEvaluationCommand(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('evaluate')
      .description(
        'Score a judged review against a 90-point preset and write advisory Markdown + HTML reports'
      )
      .requiredOption('--project <path>', 'project root')
      .requiredOption(
        '--preset <preset>',
        'evaluation preset: product, design, engineering, data, ops or business'
      )
      .requiredOption('--input <json>', 'judged evaluation JSON (schemaVersion 1)')
      .option('--out <path>', 'report path (default design/evaluation-<yyyy-mm-dd>.md)')
  ).action((options: EvaluateCliOptions) => runEvaluate(options, io));
}
