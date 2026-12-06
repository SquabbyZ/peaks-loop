/**
 * Judged half of the advisory design critique (schema v2): load the review,
 * match it against the measured screenshot inventory and compute the
 * deterministic weighted score.
 *
 * The CLI never judges design: every score comes from the supplied review, and an
 * entry that does not match an inspected screenshot is a `blocked` failure with a
 * stable code. With several screenshots (desktop, phone) each dimension takes the
 * FLOOR across them — the page is only as good as its weakest view — and the
 * report states that rule.
 */
import { readFileSync } from 'node:fs';

import {
  CRITIQUE_DIMENSIONS,
  MAX_SCORE,
  NINETY_MIN_DIMENSION,
  NINETY_TOTAL,
  PRESET_WEIGHTS,
  SCREENSHOT_CRITIQUE_CODES,
  TOP_FINDINGS,
  isRecord,
  nonEmptyString,
  parseDirections,
  parseReviewImage,
  type CritiqueFailure,
  type CritiqueFinding,
  type CritiquePreset,
  type CritiqueReviewImage,
  type DesignCritique,
  type DimensionScores
} from './screenshot-critique-schema.js';
import {
  inspectScreenshot,
  resolveInsideProject,
  type ScreenshotFormat,
  type ScreenshotInventoryEntry
} from './screenshot-inventory.js';

export * from './screenshot-critique-schema.js';
export type { ScreenshotFormat, ScreenshotInventoryEntry } from './screenshot-inventory.js';

type ParseResult = { ok: true; critique: DesignCritique } | { ok: false; failure: CritiqueFailure };

function invalid(message: string): ParseResult {
  return { ok: false, failure: { code: SCREENSHOT_CRITIQUE_CODES.reviewInvalid, message } };
}

function unreadable(message: string): ParseResult {
  return { ok: false, failure: { code: SCREENSHOT_CRITIQUE_CODES.reviewUnreadable, message } };
}

function parsePreset(value: unknown): CritiquePreset | null {
  if (value === undefined) return 'b2b-workbench';
  return value === 'b2b-workbench' || value === 'marketing' ? value : null;
}

function parseDocument(value: unknown): ParseResult {
  if (!isRecord(value)) return invalid('The critique review must be a JSON object.');
  if (value.schemaVersion !== 2) {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_CRITIQUE_CODES.schemaUnsupported,
        message: 'The critique review schemaVersion must be 2.'
      }
    };
  }
  const reviewedBy = nonEmptyString(value.reviewedBy);
  if (reviewedBy === null) return invalid('reviewedBy must name who judged the screenshots.');
  const preset = parsePreset(value.preset);
  if (preset === null) return invalid('preset must be "b2b-workbench" or "marketing".');
  const images =
    Array.isArray(value.images) && value.images.length > 0
      ? value.images.map(parseReviewImage)
      : null;
  if (images === null || images.some((image) => image === null)) {
    return invalid('images must hold a path, a 1..5 rubric and at least one finding each.');
  }
  const directions = parseDirections(value.directions);
  if (directions === null) {
    return invalid(
      'directions must be exactly conservative, balanced and bold, each with changes and tradeoffs.'
    );
  }
  return {
    ok: true,
    critique: {
      schemaVersion: 2,
      reviewedBy,
      preset,
      images: images as CritiqueReviewImage[],
      directions
    }
  };
}

function loadReview(projectRoot: string, reviewPath: string): ParseResult {
  const absolute = resolveInsideProject(projectRoot, reviewPath);
  if (absolute === null) {
    return unreadable(`The critique review path escapes the project root: ${reviewPath}`);
  }
  let raw: string;
  try {
    raw = readFileSync(absolute, 'utf8');
  } catch {
    return unreadable(`The critique review could not be read: ${reviewPath}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalid('The critique review is not valid JSON.');
  }
  return parseDocument(parsed);
}

export type CritiqueMatchedImage = {
  path: string;
  sha256: string;
  width: number;
  height: number;
  format: ScreenshotFormat;
  rubric: DimensionScores;
  findings: CritiqueFinding[];
  limitations: string[];
};

type MatchResult =
  { ok: true; images: CritiqueMatchedImage[] } | { ok: false; failure: CritiqueFailure };

function blocked(code: string, message: string): { ok: false; failure: CritiqueFailure } {
  return { ok: false, failure: { code, message } };
}

function matchReview(
  entries: readonly ScreenshotInventoryEntry[],
  review: DesignCritique
): MatchResult {
  const remaining = [...review.images];
  const matched: CritiqueMatchedImage[] = [];
  for (const entry of entries) {
    const index = remaining.findIndex(
      (image) => image.path === entry.path || (image.sha256 !== '' && image.sha256 === entry.sha256)
    );
    if (index === -1) {
      return blocked(
        SCREENSHOT_CRITIQUE_CODES.imageMissing,
        `The critique review has no entry for ${entry.path} (sha256 ${entry.sha256}).`
      );
    }
    const image = remaining.splice(index, 1)[0];
    if (image === undefined) {
      return blocked(
        SCREENSHOT_CRITIQUE_CODES.imageMissing,
        `The critique review has no entry for ${entry.path}.`
      );
    }
    if (image.sha256 !== '' && image.sha256 !== entry.sha256) {
      return blocked(
        SCREENSHOT_CRITIQUE_CODES.imageMismatch,
        `The critique digest for ${entry.path} does not match the inspected screenshot.`
      );
    }
    matched.push({
      path: entry.path,
      sha256: entry.sha256,
      width: entry.width,
      height: entry.height,
      format: entry.format,
      rubric: image.rubric,
      findings: image.findings,
      limitations: image.limitations
    });
  }
  if (remaining.length > 0) {
    return blocked(
      SCREENSHOT_CRITIQUE_CODES.imageExtra,
      `The critique review names screenshots that were not supplied: ${remaining
        .map((image) => image.path)
        .join(', ')}`
    );
  }
  return { ok: true, images: matched };
}

export type CritiqueTopFinding = CritiqueFinding & { priority: number };

export type CritiqueScore = {
  preset: CritiquePreset;
  dimensions: DimensionScores;
  weights: DimensionScores;
  total: number;
  ninety: boolean;
  topFindings: CritiqueTopFinding[];
};

function floorScores(images: readonly CritiqueMatchedImage[]): DimensionScores {
  const scores = {} as DimensionScores;
  for (const dimension of CRITIQUE_DIMENSIONS) {
    scores[dimension] = Math.min(...images.map((image) => image.rubric[dimension]));
  }
  return scores;
}

function weightedTotal(dimensions: DimensionScores, weights: DimensionScores): number {
  let sum = 0;
  for (const dimension of CRITIQUE_DIMENSIONS) {
    sum += dimensions[dimension] * weights[dimension];
  }
  return Math.round(sum / MAX_SCORE);
}

function reachesNinety(total: number, dimensions: DimensionScores): boolean {
  return (
    total >= NINETY_TOTAL &&
    CRITIQUE_DIMENSIONS.every((dimension) => dimensions[dimension] >= NINETY_MIN_DIMENSION)
  );
}

function topFindingsOf(
  images: readonly CritiqueMatchedImage[],
  dimensions: DimensionScores,
  weights: DimensionScores
): CritiqueTopFinding[] {
  const findings: CritiqueTopFinding[] = [];
  for (const image of images) {
    for (const finding of image.findings) {
      findings.push({
        ...finding,
        priority: weights[finding.dimension] * (MAX_SCORE - dimensions[finding.dimension])
      });
    }
  }
  return findings
    .sort((a, b) => {
      const gap = b.priority - a.priority;
      if (gap !== 0) return gap;
      return CRITIQUE_DIMENSIONS.indexOf(a.dimension) - CRITIQUE_DIMENSIONS.indexOf(b.dimension);
    })
    .slice(0, TOP_FINDINGS);
}

export type BuildDesignCritiqueInput = {
  projectRoot: string;
  screenshots: readonly string[];
  review: string;
};

export type DesignCritiqueBuild =
  | { ok: true; critique: DesignCritique; images: CritiqueMatchedImage[]; score: CritiqueScore }
  | { ok: false; failure: CritiqueFailure };

type InspectionResult =
  { ok: true; entries: ScreenshotInventoryEntry[] } | { ok: false; failure: CritiqueFailure };

function inspectAll(projectRoot: string, screenshots: readonly string[]): InspectionResult {
  const entries: ScreenshotInventoryEntry[] = [];
  for (const raw of screenshots) {
    const inspected = inspectScreenshot(projectRoot, raw);
    if (!inspected.ok) return inspected;
    entries.push(inspected.entry);
  }
  return { ok: true, entries };
}

/** Inspect the screenshots, load the judged review, match them and score. */
export function buildDesignCritique(input: BuildDesignCritiqueInput): DesignCritiqueBuild {
  const inspected = inspectAll(input.projectRoot, input.screenshots);
  if (!inspected.ok) return inspected;
  const loaded = loadReview(input.projectRoot, input.review);
  if (!loaded.ok) return loaded;
  const matched = matchReview(inspected.entries, loaded.critique);
  if (!matched.ok) return matched;
  const dimensions = floorScores(matched.images);
  const weights = PRESET_WEIGHTS[loaded.critique.preset];
  const total = weightedTotal(dimensions, weights);
  return {
    ok: true,
    critique: loaded.critique,
    images: matched.images,
    score: {
      preset: loaded.critique.preset,
      dimensions,
      weights,
      total,
      ninety: reachesNinety(total, dimensions),
      topFindings: topFindingsOf(matched.images, dimensions, weights)
    }
  };
}
