/**
 * `peaks design critique` — validate a judged critique (schema v2), compute the
 * deterministic weighted score and write the advisory Markdown + HTML reports.
 *
 * It reads screenshots through the same measured inventory as `design check`
 * (path safety, PNG/JPEG/WebP header, 2 MiB cap), so it works with or without a
 * frontend app root and never touches the v1 `screenshot-review` semantics.
 * `--url` adds measured DOM facts and `--before`/`--after` add a side-by-side
 * visual; both are evidence only and never change the judged score.
 *
 * Advisory only: the envelope reports `verdict: critique` and the exit code is 0
 * on success, 1 on a blocked review. It is never a design gate.
 */
import { resolve } from 'node:path';
import type { Command } from 'commander';

import { fail, ok } from 'peaks-loop-shared/result';

import {
  measureCritiqueFidelity,
  type CritiqueFidelityDeps
} from '../../services/design/critique-fidelity.js';
import { resolveVisualPair, type VisualComparison } from '../../services/design/critique-visual.js';
import {
  captureDomMeasure,
  type DomMeasureFailure,
  type DomMeasureResult
} from '../../services/design/dom-measure-capture.js';
import { compactFidelity, type FidelitySection } from '../../services/design/image-diff-model.js';
import type { DomMeasurement } from '../../services/design/dom-measure.js';
import {
  buildDesignCritique,
  type CritiqueMatchedImage,
  type CritiqueScore,
  type DesignCritique,
  type DesignCritiqueBuild
} from '../../services/design/screenshot-critique.js';
import { SCREENSHOT_CRITIQUE_CODES } from '../../services/design/screenshot-critique-schema.js';
import { writeCritiqueReport } from '../../services/design/screenshot-critique-report.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { collectList } from './design-check-input.js';

export type DesignCritiqueCliOptions = {
  project: string;
  screenshots: string[];
  review: string;
  url?: string;
  design?: string;
  before?: string;
  after?: string;
  out?: string;
  json?: boolean;
};

export type DesignCritiqueDeps = {
  /** Injected by a test so no unit test launches a browser. */
  measureUrl?: (url: string) => Promise<DomMeasureResult>;
  /** The fidelity capture and clock; injected so no test launches a browser. */
  fidelity?: CritiqueFidelityDeps;
};

const COMMAND = 'design.critique';
const PICK_DIRECTION =
  'Pick one of the three directions yourself; the critique is advisory, not a gate.';

type CliFailure = { code: string; message: string; nextActions?: string[] };

function failWith(
  io: ProgramIO,
  json: boolean | undefined,
  failure: CliFailure,
  projectRoot: string
): void {
  printResult(
    io,
    fail(COMMAND, failure.code, failure.message, { projectRoot }, failure.nextActions ?? []),
    json === true
  );
  process.exitCode = 1;
}

type SuccessInput = {
  critique: DesignCritique;
  images: readonly CritiqueMatchedImage[];
  score: CritiqueScore;
  written: { reportPath: string; htmlReportPath: string };
  measured: DomMeasurement | null;
  visual: VisualComparison | null;
  fidelity: FidelitySection | null;
};

function successData(input: SuccessInput): Record<string, unknown> {
  const { critique, images, score, written, measured, visual, fidelity } = input;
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
    measured,
    fidelity: fidelity === null ? null : compactFidelity(fidelity),
    visualBefore: visual?.before.path ?? null,
    visualAfter: visual?.after.path ?? null,
    reportPath: written.reportPath,
    htmlReportPath: written.htmlReportPath
  };
}

async function measureUrl(
  options: DesignCritiqueCliOptions,
  deps: DesignCritiqueDeps
): Promise<DomMeasurement | DomMeasureFailure | null> {
  if (options.url === undefined) return null;
  const measure =
    deps.measureUrl ??
    ((url: string) => captureDomMeasure({ url, projectRoot: resolve(options.project) }));
  const result = await measure(options.url);
  return result.ok ? result.measurement : result.failure;
}

function isFailure(value: DomMeasurement | DomMeasureFailure): value is DomMeasureFailure {
  return 'code' in value;
}

type Prepared =
  | {
      ok: true;
      built: Extract<DesignCritiqueBuild, { ok: true }>;
      visual: VisualComparison | null;
      measured: DomMeasurement | null;
      fidelity: FidelitySection | null;
    }
  | { ok: false; failure: CliFailure };

async function measureFidelity(
  options: DesignCritiqueCliOptions,
  deps: DesignCritiqueDeps
): Promise<FidelitySection | null | CliFailure> {
  const design = options.design;
  const url = options.url;
  if (design === undefined) return null;
  if (url === undefined) {
    return {
      code: SCREENSHOT_CRITIQUE_CODES.designRequiresUrl,
      message: '--design requires --url: the URL is what gets rendered for the pixel diff.'
    };
  }
  return measureCritiqueFidelity({
    projectRoot: options.project,
    url,
    designPath: design,
    deps: deps.fidelity
  });
}

async function prepare(
  options: DesignCritiqueCliOptions,
  deps: DesignCritiqueDeps
): Promise<Prepared> {
  const built = buildDesignCritique({
    projectRoot: options.project,
    screenshots: options.screenshots,
    review: options.review
  });
  if (!built.ok) return { ok: false, failure: built.failure };
  const visual = resolveVisualPair(options.project, {
    before: options.before,
    after: options.after
  });
  if (!visual.ok) return { ok: false, failure: visual.failure };
  const measured = await measureUrl(options, deps);
  if (measured !== null && isFailure(measured)) return { ok: false, failure: measured };
  const fidelity = await measureFidelity(options, deps);
  if (fidelity !== null && !('status' in fidelity)) return { ok: false, failure: fidelity };
  return { ok: true, built, visual: visual.visual, measured, fidelity };
}

export async function runDesignCritique(
  options: DesignCritiqueCliOptions,
  io: ProgramIO,
  deps: DesignCritiqueDeps = {}
): Promise<void> {
  try {
    const prepared = await prepare(options, deps);
    if (!prepared.ok) {
      failWith(io, options.json, prepared.failure, options.project);
      return;
    }
    const { built, visual, measured, fidelity } = prepared;
    const written = await writeCritiqueReport({
      projectRoot: options.project,
      out: options.out,
      critique: built.critique,
      images: built.images,
      score: built.score,
      measured,
      visual,
      fidelity
    });
    if (!written.ok) {
      failWith(io, options.json, written.failure, options.project);
      return;
    }
    const data = successData({
      critique: built.critique,
      images: built.images,
      score: built.score,
      written,
      measured,
      visual,
      fidelity
    });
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
      .option('--url <url>', 'render this URL and add measured DOM facts (evidence only)')
      .option('--design <png>', 'design draft PNG for a measured pixel diff (requires --url)')
      .option('--before <path>', 'before screenshot for the side-by-side visual comparison')
      .option('--after <path>', 'after screenshot for the side-by-side visual comparison')
      .option('--out <path>', 'report path (default design/critique-<yyyy-mm-dd>.md)')
  ).action((options: DesignCritiqueCliOptions) => runDesignCritique(options, io));
}
