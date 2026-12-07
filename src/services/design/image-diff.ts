/**
 * The measured pixel diff: take two decoded PNGs, optionally fit one to the
 * other, run pixelmatch, and localise the mismatch on a configurable grid.
 *
 * The file half lives in `image-diff-io.ts`; this module is the comparison
 * itself. Every refusal is one of the named `DESIGN_DIFF_*` codes, and a
 * completed comparison is advisory evidence (the CLI exits 0).
 */
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

import { readPng, resizeNearest, safeEncode, type DecodedImage } from './image-diff-io.js';
import {
  CLOSE_MISMATCH_PCT,
  DEFAULT_GRID,
  DEFAULT_THRESHOLD,
  DIFF_FITS,
  IMAGE_DIFF_CODES,
  MISMATCH_DECIMALS,
  TOP_REGION_COUNT,
  imageDiffFailure,
  type DiffFit,
  type GridSize,
  type ImageDiff,
  type ImageDiffFailure,
  type ImageDiffInput,
  type ImageDiffRegion,
  type ImageDiffVerdict
} from './image-diff-model.js';

export { inspectPngImage, readPng } from './image-diff-io.js';

/* eslint-disable no-magic-numbers -- RGBA channel offsets and the diff colours are format facts. */
const PIXEL_BYTES = 4;
const CHANNEL_R = 0;
const CHANNEL_G = 1;
const CHANNEL_B = 2;
const CHANNEL_A = 3;
const OPAQUE = 255;
const TRANSPARENT = 0;
const DECIMAL_BASE = 10;
const DIFF_RED = [255, 0, 0] as const;
const AA_YELLOW = [255, 255, 0] as const;
/* eslint-enable no-magic-numbers */

type FittedPair = { ok: true; expected: DecodedImage; actual: DecodedImage } | ImageDiffFailure;

function fitPair(expected: DecodedImage, actual: DecodedImage, fit: DiffFit): FittedPair {
  if (expected.width === actual.width && expected.height === actual.height) {
    return { ok: true, expected, actual };
  }
  if (fit === 'none') {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.dimensions,
      `The images differ in size (expected ${expected.width}x${expected.height}, actual ${actual.width}x${actual.height}); pass fit=expected or fit=actual to resize, or re-capture at one size.`
    );
  }
  if (fit === 'expected') {
    const resized = resizeNearest(actual, expected.width, expected.height);
    return resized.ok ? { ok: true, expected, actual: resized.image } : resized;
  }
  const resized = resizeNearest(expected, actual.width, actual.height);
  return resized.ok ? { ok: true, expected: resized.image, actual } : resized;
}

function isDiffPixel(data: Buffer, at: number): boolean {
  return (
    data[at + CHANNEL_R] === DIFF_RED[0] &&
    data[at + CHANNEL_G] === DIFF_RED[1] &&
    data[at + CHANNEL_B] === DIFF_RED[2] &&
    data[at + CHANNEL_A] === OPAQUE
  );
}

function round(value: number, decimals: number): number {
  const factor = DECIMAL_BASE ** decimals;
  return Math.round(value * factor) / factor;
}

function verdictOf(diffPixels: number, mismatchPct: number): ImageDiffVerdict {
  if (diffPixels === 0) return 'identical';
  return mismatchPct < CLOSE_MISMATCH_PCT ? 'close' : 'divergent';
}

type Size = { width: number; height: number };

function buildRegions(
  size: Size,
  grid: GridSize,
  diffData: Buffer,
  totalDiff: number
): ImageDiffRegion[] {
  const { width, height } = size;
  const cellWidth = Math.ceil(width / grid.columns);
  const cellHeight = Math.ceil(height / grid.rows);
  const counts = new Array<number>(grid.columns * grid.rows).fill(TRANSPARENT);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isDiffPixel(diffData, (y * width + x) * PIXEL_BYTES)) continue;
      const column = Math.min(grid.columns - 1, Math.floor(x / cellWidth));
      const row = Math.min(grid.rows - 1, Math.floor(y / cellHeight));
      const index = row * grid.columns + column;
      counts[index] = (counts[index] ?? TRANSPARENT) + 1;
    }
  }
  const regions: ImageDiffRegion[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const x = column * cellWidth;
      const y = row * cellHeight;
      const diffPixels = counts[row * grid.columns + column] ?? TRANSPARENT;
      regions.push({
        x,
        y,
        w: Math.max(TRANSPARENT, Math.min(cellWidth, width - x)),
        h: Math.max(TRANSPARENT, Math.min(cellHeight, height - y)),
        diffPixels,
        share:
          totalDiff === 0 ? TRANSPARENT : round((diffPixels / totalDiff) * 100, MISMATCH_DECIMALS)
      });
    }
  }
  return regions;
}

function topRegionsOf(regions: readonly ImageDiffRegion[]): ImageDiffRegion[] {
  return regions
    .filter((region) => region.diffPixels > TRANSPARENT)
    .slice()
    .sort(
      (left, right) => right.diffPixels - left.diffPixels || left.y - right.y || left.x - right.x
    )
    .slice(0, TOP_REGION_COUNT);
}

type Render = { ok: true; diffPixels: number; diffData: Buffer } | ImageDiffFailure;

function renderDiff(expected: DecodedImage, actual: DecodedImage, threshold: number): Render {
  const diff = new PNG({ width: expected.width, height: expected.height });
  try {
    const diffPixels = pixelmatch(
      expected.data,
      actual.data,
      diff.data,
      expected.width,
      expected.height,
      {
        threshold,
        includeAA: false,
        diffColor: [DIFF_RED[0], DIFF_RED[1], DIFF_RED[2]],
        diffColorAlt: [DIFF_RED[0], DIFF_RED[1], DIFF_RED[2]],
        aaColor: [AA_YELLOW[0], AA_YELLOW[1], AA_YELLOW[2]]
      }
    );
    return { ok: true, diffPixels, diffData: diff.data };
  } catch (error) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.decode,
      `The decoded images could not be compared (${error instanceof Error ? error.message : String(error)}).`
    );
  }
}

type ResolvedOptions =
  { ok: true; threshold: number; grid: GridSize; fit: DiffFit } | ImageDiffFailure;

function validGrid(grid: GridSize | undefined): GridSize | null {
  const value = grid ?? DEFAULT_GRID;
  if (!Number.isInteger(value.columns) || !Number.isInteger(value.rows)) return null;
  if (value.columns < 1 || value.rows < 1) return null;
  return value;
}

function validThreshold(threshold: number | undefined): number | null {
  const value = threshold ?? DEFAULT_THRESHOLD;
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function validFit(fit: DiffFit | undefined): DiffFit | null {
  const value = fit ?? 'none';
  return DIFF_FITS.includes(value) ? value : null;
}

function resolveOptions(input: ImageDiffInput): ResolvedOptions {
  const threshold = validThreshold(input.threshold);
  const grid = validGrid(input.grid);
  const fit = validFit(input.fit);
  if (threshold === null || grid === null || fit === null) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.usage,
      'The diff options are invalid: threshold must be 0..1, grid must be positive columns x rows, and fit must be none, expected or actual.'
    );
  }
  return { ok: true, threshold, grid, fit };
}

type ReadPair = { ok: true; expected: DecodedImage; actual: DecodedImage } | ImageDiffFailure;

function readPair(input: ImageDiffInput): ReadPair {
  const expected = readPng(input.projectRoot, input.expected, 'expected');
  if (!expected.ok) return expected;
  const actual = readPng(input.projectRoot, input.actual, 'actual');
  if (!actual.ok) return actual;
  return { ok: true, expected: expected.image, actual: actual.image };
}

function composeSuccess(
  fitted: Extract<FittedPair, { ok: true }>,
  rendered: Extract<Render, { ok: true }>,
  options: Extract<ResolvedOptions, { ok: true }>
): ImageDiff {
  const { width, height } = fitted.expected;
  const totalPixels = width * height;
  const mismatchPct = round((rendered.diffPixels / totalPixels) * 100, MISMATCH_DECIMALS);
  const regions = buildRegions(
    { width, height },
    options.grid,
    rendered.diffData,
    rendered.diffPixels
  );
  const encoded = safeEncode(rendered.diffData, width, height);
  if (!encoded.ok) return encoded;
  return {
    ok: true,
    result: {
      width,
      height,
      diffPixels: rendered.diffPixels,
      totalPixels,
      mismatchPct,
      threshold: options.threshold,
      fit: options.fit,
      regions,
      topRegions: topRegionsOf(regions),
      verdict: verdictOf(rendered.diffPixels, mismatchPct)
    },
    expected: {
      path: fitted.expected.path,
      width: fitted.expected.width,
      height: fitted.expected.height,
      bytes: fitted.expected.bytes
    },
    actual: {
      path: fitted.actual.path,
      width: fitted.actual.width,
      height: fitted.actual.height,
      bytes: fitted.actual.bytes
    },
    diff: { width, height, bytes: encoded.bytes }
  };
}

/** Compare two PNGs and localise the mismatch. */
export function compareImages(input: ImageDiffInput): ImageDiff {
  const options = resolveOptions(input);
  if (!options.ok) return options;
  const pair = readPair(input);
  if (!pair.ok) return pair;
  const fitted = fitPair(pair.expected, pair.actual, options.fit);
  if (!fitted.ok) return fitted;
  const rendered = renderDiff(fitted.expected, fitted.actual, options.threshold);
  if (!rendered.ok) return rendered;
  return composeSuccess(fitted, rendered, options);
}
