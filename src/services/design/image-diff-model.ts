/**
 * The vocabulary of the pixel fidelity diff: the stable codes, the declared
 * defaults and the measured result shape.
 *
 * A diff is advisory evidence, never a gate. The verdict bands are named here
 * so neither the core nor a report can inline a threshold: `identical` is a
 * zero mismatch, `close` is under one percent, and `divergent` is everything
 * else. Codes are values, not thrown errors, so a refusal can never read as a
 * completed comparison.
 */

export const IMAGE_DIFF_CODES = {
  unreadable: 'DESIGN_DIFF_UNREADABLE',
  format: 'DESIGN_DIFF_FORMAT',
  dimensions: 'DESIGN_DIFF_DIMENSIONS',
  decode: 'DESIGN_DIFF_DECODE',
  /** A caller-supplied option is malformed; refused before any file is read. */
  usage: 'DESIGN_DIFF_USAGE',
  /** The comparison completed but its artifacts could not be written. */
  write: 'DESIGN_DIFF_WRITE'
} as const;

export type ImageDiffCode = (typeof IMAGE_DIFF_CODES)[keyof typeof IMAGE_DIFF_CODES];

/* eslint-disable no-magic-numbers -- declared defaults; these are values, not arithmetic. */
/** pixelmatch's own default sensitivity (OKLab HyAB distance). */
export const DEFAULT_THRESHOLD = 0.1;
export const DEFAULT_GRID_COLUMNS = 8;
export const DEFAULT_GRID_ROWS = 4;
/** A hotspot table longer than this stops pointing at the fix. */
export const TOP_REGION_COUNT = 5;
/** Below one percent the pages read as the same page. */
export const CLOSE_MISMATCH_PCT = 1;
export const MISMATCH_DECIMALS = 2;
/* eslint-enable no-magic-numbers */

export const DEFAULT_GRID: GridSize = {
  columns: DEFAULT_GRID_COLUMNS,
  rows: DEFAULT_GRID_ROWS
};

/** Which image is resized when the two sizes differ. */
export type DiffFit = 'none' | 'expected' | 'actual';

export const DIFF_FITS: readonly DiffFit[] = ['none', 'expected', 'actual'];

export type GridSize = { columns: number; rows: number };

/** One cell of the hotspot grid; `share` is its percent of all diff pixels. */
export type ImageDiffRegion = {
  x: number;
  y: number;
  w: number;
  h: number;
  diffPixels: number;
  share: number;
};

export type ImageDiffVerdict = 'identical' | 'close' | 'divergent';

export type ImageDiffResult = {
  /** The comparison size, after any fit resize. */
  width: number;
  height: number;
  diffPixels: number;
  totalPixels: number;
  /** Diff pixels as a percentage of the image, two decimals. */
  mismatchPct: number;
  threshold: number;
  fit: DiffFit;
  regions: ImageDiffRegion[];
  topRegions: ImageDiffRegion[];
  verdict: ImageDiffVerdict;
};

export type ImageDiffInput = {
  projectRoot: string;
  expected: string;
  actual: string;
  threshold?: number | undefined;
  grid?: GridSize | undefined;
  fit?: DiffFit | undefined;
};

export type ImageDiffFailure = {
  ok: false;
  code: ImageDiffCode;
  message: string;
};

/** One refusal, so the core and its IO half cannot disagree about the shape. */
export function imageDiffFailure(code: ImageDiffCode, message: string): ImageDiffFailure {
  return { ok: false, code, message };
}

/** One decoded image kept for display, with the bytes actually shown. */
export type ImageDiffImage = {
  path: string;
  width: number;
  height: number;
  bytes: Buffer;
};

/** The diff render has no source path; its writer names it. */
export type DiffImagePayload = { width: number; height: number; bytes: Buffer };

export type ImageDiffSuccess = {
  ok: true;
  result: ImageDiffResult;
  expected: ImageDiffImage;
  actual: ImageDiffImage;
  diff: DiffImagePayload;
};

export type ImageDiff = ImageDiffSuccess | ImageDiffFailure;

/** A base64 image for the self-contained HTML; null when it exceeded the cap. */
export type FidelityImage = {
  label: 'Expected' | 'Actual' | 'Diff';
  path: string;
  width: number;
  height: number;
  dataUri: string | null;
};

export type FidelityEmbedding = {
  images: FidelityImage[];
  embedded: boolean;
  note: string | null;
};

/** The critique's additive, advisory pixel section: measured or named-blocked. */
export type FidelitySection =
  | ({
      status: 'measured';
      expected: string;
      actual: string;
      diffImage: string;
      result: ImageDiffResult;
    } & FidelityEmbedding)
  | { status: 'blocked'; code: string; message: string };

/** The compact, serialisable half of a measured section (no base64 payloads). */
export function compactFidelity(section: FidelitySection): Record<string, unknown> {
  if (section.status === 'blocked') {
    return { status: 'blocked', code: section.code, message: section.message };
  }
  return {
    status: 'measured',
    expected: section.expected,
    actual: section.actual,
    diffImage: section.diffImage,
    embedded: section.embedded,
    note: section.note,
    result: section.result
  };
}
