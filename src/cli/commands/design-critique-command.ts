/**
 * `peaks design critique` — validate a judged critique (schema v2), compute the
 * deterministic weighted score and write the advisory Markdown + HTML reports.
 *
 * It reads screenshots through the same measured inventory as `design check`
 * (path safety, PNG/JPEG/WebP header, 2 MiB cap), so it works with or without a
 * frontend app root and never touches the v1 `screenshot-review` semantics.
 * Advisory only: the envelope reports `verdict: critique` and the exit code is 0
 * on success, 1 on a blocked review. It is never a design gate.
 */
import type { Command } from 'commander';

import { fail, ok } from 'peaks-loop-shared/result';

import {
  buildDesignCritique,
  type CritiqueFailure,
  type CritiqueMatchedImage,
  type CritiqueScore,
  type DesignCritique
} from '../../services/design/screenshot-critique.js';
import { writeCritiqueReport } from '../../services/design/screenshot-critique-report.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { collectList } from './design-check-input.js';

export type DesignCritiqueCliOptions = {
  project: string;
  screenshots: string[];
  review: string;
  out?: string;
  json?: boolean;
};

const COMMAND = 'design.critique';
const PICK_DIRECTION =
  'Pick one of the three directions yourself; the critique is advisory, not a gate.';

function failWith(
  io: ProgramIO,
  json: boolean | undefined,
  failure: CritiqueFailure,
  projectRoot: string
): void {
  printResult(io, fail(COMMAND, failure.code, failure.message, { projectRoot }), json === true);
  process.exitCode = 1;
}

function successData(
  critique: DesignCritique,
  images: readonly CritiqueMatchedImage[],
  score: CritiqueScore,
  written: { reportPath: string; htmlReportPath: string }
): Record<string, unknown> {
  return {
    verdict: 'critique',
    advisory: true,
    total: score.total,
    ninety: score.ninety,
    preset: score.preset,
    dimensions: score.dimensions,
    weights: score.weights,
    topFindings: score.topFindings,
    directions: critique.directions,
    images,
    reportPath: written.reportPath,
    htmlReportPath: written.htmlReportPath
  };
}

export async function runDesignCritique(
  options: DesignCritiqueCliOptions,
  io: ProgramIO
): Promise<void> {
  try {
    const built = buildDesignCritique({
      projectRoot: options.project,
      screenshots: options.screenshots,
      review: options.review
    });
    if (!built.ok) {
      failWith(io, options.json, built.failure, options.project);
      return;
    }
    const written = await writeCritiqueReport({
      projectRoot: options.project,
      out: options.out,
      critique: built.critique,
      images: built.images,
      score: built.score
    });
    if (!written.ok) {
      failWith(io, options.json, written.failure, options.project);
      return;
    }
    const data = successData(built.critique, built.images, built.score, written);
    printResult(io, ok(COMMAND, data, [], [PICK_DIRECTION]), options.json === true);
  } catch (error) {
    failWith(
      io,
      options.json,
      {
        code: 'DESIGN_CRITIQUE_FAILED',
        message: error instanceof Error ? error.message : 'Unexpected failure'
      },
      options.project
    );
  }
}

export function registerDesignCritiqueCommand(design: Command, io: ProgramIO): void {
  addJsonOption(
    design
      .command('critique')
      .description(
        'Validate a judged critique, compute the weighted score and write an advisory report'
      )
      .requiredOption('--project <path>', 'project root')
      .requiredOption(
        '--screenshots <paths>',
        'comma-separated (or repeatable) screenshots to critique',
        collectList
      )
      .requiredOption('--review <json>', 'judged critique JSON (schemaVersion 2)')
      .option('--out <path>', 'report path (default design/critique-<yyyy-mm-dd>.md)')
  ).action((options: DesignCritiqueCliOptions) => runDesignCritique(options, io));
}
