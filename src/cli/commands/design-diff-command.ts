/**
 * `peaks design diff` — compare a design draft PNG with an implementation
 * screenshot and write the diff image, a Markdown report, a self-contained HTML
 * report and the JSON result into one dated directory.
 *
 * The comparison is advisory: a completed diff exits 0 whatever its verdict.
 * Only a usage error, an unreadable file or a format/size refusal exits 2, and a
 * refusal writes no report.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Command } from 'commander';

import { fail, ok } from 'peaks-loop-shared/result';

import { repoRelativeKey } from '../../shared/path-utils.js';
import { compareImages } from '../../services/design/image-diff.js';
import {
  buildFidelityEmbedding,
  renderImageDiffHtml
} from '../../services/design/image-diff-html.js';
import {
  DEFAULT_GRID,
  DEFAULT_THRESHOLD,
  DIFF_FITS,
  IMAGE_DIFF_CODES,
  type DiffFit,
  type GridSize,
  type ImageDiffSuccess
} from '../../services/design/image-diff-model.js';
import { imageDiffJson, renderImageDiffMarkdown } from '../../services/design/image-diff-report.js';
import { resolveInsideProject } from '../../services/design/screenshot-inventory.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';

export type DesignDiffCliOptions = {
  project: string;
  expected: string;
  actual: string;
  out?: string;
  threshold?: string;
  grid?: string;
  fit?: string;
  json?: boolean;
};

const COMMAND = 'design.diff';
/** A usage, unreadable or format refusal: no report is written. */
const REFUSAL_EXIT_CODE = 2;
const DIFF_FILE = 'diff.png';
const MARKDOWN_FILE = 'report.md';
const HTML_FILE = 'report.html';
const JSON_FILE = 'result.json';
const DEFAULT_OUT_ROOT = 'design';
const DEFAULT_OUT_PREFIX = 'diff-';

/* eslint-disable no-magic-numbers -- a 10-char ISO date prefix names the dated directory. */
const ISO_DATE_LENGTH = 10;
/* eslint-enable no-magic-numbers */

type ParsedOptions =
  | {
      ok: true;
      threshold: number;
      grid: GridSize;
      fit: DiffFit;
    }
  | { ok: false; message: string };

const GRID_PATTERN = /^(\d+)x(\d+)$/;

function parseThreshold(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_THRESHOLD;
  const value = Number(raw);
  return raw.trim().length > 0 && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function parseGrid(raw: string | undefined): GridSize | null {
  if (raw === undefined) return DEFAULT_GRID;
  const match = GRID_PATTERN.exec(raw.trim());
  if (match === null) return null;
  const columns = Number(match[1]);
  const rows = Number(match[2]);
  return Number.isSafeInteger(columns) && Number.isSafeInteger(rows) && columns > 0 && rows > 0
    ? { columns, rows }
    : null;
}

function parseFit(raw: string | undefined): DiffFit | null {
  const value = raw ?? 'none';
  return DIFF_FITS.includes(value as DiffFit) ? (value as DiffFit) : null;
}

function parseOptions(options: DesignDiffCliOptions): ParsedOptions {
  const threshold = parseThreshold(options.threshold);
  const grid = parseGrid(options.grid);
  const fit = parseFit(options.fit);
  if (threshold === null || grid === null || fit === null) {
    return {
      ok: false,
      message:
        'Invalid diff options: --threshold must be 0..1, --grid must be <columns>x<rows> with positive integers, and --fit must be none, expected or actual.'
    };
  }
  return { ok: true, threshold, grid, fit };
}

function refusal(
  io: ProgramIO,
  options: DesignDiffCliOptions,
  code: string,
  message: string
): void {
  printResult(
    io,
    fail(COMMAND, code, message, { projectRoot: options.project }),
    options.json === true
  );
  process.exitCode = REFUSAL_EXIT_CODE;
}

function outDirectory(projectRoot: string, out: string | undefined, now: Date): string | null {
  const requested =
    out ??
    join(DEFAULT_OUT_ROOT, `${DEFAULT_OUT_PREFIX}${now.toISOString().slice(0, ISO_DATE_LENGTH)}`);
  return resolveInsideProject(projectRoot, requested);
}

type ArtifactPaths = {
  diffAbsolute: string;
  markdownAbsolute: string;
  htmlAbsolute: string;
  jsonAbsolute: string;
  diff: string;
  markdown: string;
  html: string;
  json: string;
};

function artifactPaths(projectRoot: string, directory: string): ArtifactPaths {
  const absolute = {
    diffAbsolute: join(directory, DIFF_FILE),
    markdownAbsolute: join(directory, MARKDOWN_FILE),
    htmlAbsolute: join(directory, HTML_FILE),
    jsonAbsolute: join(directory, JSON_FILE)
  };
  return {
    ...absolute,
    diff: repoRelativeKey(absolute.diffAbsolute, projectRoot),
    markdown: repoRelativeKey(absolute.markdownAbsolute, projectRoot),
    html: repoRelativeKey(absolute.htmlAbsolute, projectRoot),
    json: repoRelativeKey(absolute.jsonAbsolute, projectRoot)
  };
}

/** The envelope data is the measured result plus the four artifact paths. */
function successData(compared: ImageDiffSuccess, paths: ArtifactPaths): Record<string, unknown> {
  return {
    advisory: true,
    ...compared.result,
    expected: compared.expected.path,
    actual: compared.actual.path,
    diffImage: paths.diff,
    reportPath: paths.markdown,
    htmlReportPath: paths.html,
    resultPath: paths.json
  };
}

/** Write the diff PNG and its three reports; a write failure throws to the caller. */
async function writeArtifacts(
  compared: ImageDiffSuccess,
  paths: ArtifactPaths,
  directory: string,
  now: Date
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const embedding = buildFidelityEmbedding([
    { ...compared.expected, label: 'Expected' },
    { ...compared.actual, label: 'Actual' },
    { ...compared.diff, label: 'Diff', path: paths.diff }
  ]);
  const input = {
    result: compared.result,
    expected: compared.expected.path,
    actual: compared.actual.path,
    diffImage: paths.diff,
    now
  };
  await Promise.all([
    writeFile(paths.diffAbsolute, compared.diff.bytes),
    writeFile(paths.markdownAbsolute, renderImageDiffMarkdown(input), 'utf8'),
    writeFile(paths.htmlAbsolute, renderImageDiffHtml({ ...input, ...embedding }), 'utf8'),
    writeFile(paths.jsonAbsolute, JSON.stringify(imageDiffJson(input), null, 2), 'utf8')
  ]);
}

/** Execute one completed comparison and write its four artifacts. */
export async function runDesignDiff(options: DesignDiffCliOptions, io: ProgramIO): Promise<void> {
  const parsed = parseOptions(options);
  if (!parsed.ok) {
    refusal(io, options, IMAGE_DIFF_CODES.usage, parsed.message);
    return;
  }
  const now = new Date();
  const directory = outDirectory(options.project, options.out, now);
  if (directory === null) {
    refusal(
      io,
      options,
      IMAGE_DIFF_CODES.usage,
      `The output directory escapes the project root: ${options.out ?? 'default'}`
    );
    return;
  }
  const compared = compareImages({
    projectRoot: options.project,
    expected: options.expected,
    actual: options.actual,
    threshold: parsed.threshold,
    grid: parsed.grid,
    fit: parsed.fit
  });
  if (!compared.ok) {
    refusal(io, options, compared.code, compared.message);
    return;
  }
  const paths = artifactPaths(options.project, directory);
  try {
    await writeArtifacts(compared, paths, directory, now);
    printResult(io, ok(COMMAND, successData(compared, paths), [], []), options.json === true);
    process.exitCode = 0;
  } catch (error) {
    refusal(io, options, IMAGE_DIFF_CODES.write, getErrorMessage(error));
  }
}

export function registerDesignDiffCommand(design: Command, io: ProgramIO): void {
  addJsonOption(
    design
      .command('diff')
      .description('Compare two PNGs pixel by pixel and write a diff image and hotspot report')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--expected <png>', 'the design draft PNG')
      .requiredOption('--actual <png>', 'the implementation screenshot PNG')
      .option('--out <dir>', 'output directory (default design/diff-<yyyy-mm-dd>/)')
      .option('--threshold <n>', 'pixelmatch threshold 0..1 (default 0.1)')
      .option('--grid <columns>x<rows>', 'hotspot grid (default 8x4)')
      .option('--fit <mode>', 'none | expected | actual (default none)')
  ).action((options: DesignDiffCliOptions) => runDesignDiff(options, io));
}
