/**
 * Judged half of the advisory `screenshot-review` verdict: the review schema,
 * its loading and its matching against the measured inventory.
 *
 * The inventory (path, sha256, bytes, header dimensions) is measured by
 * `screenshot-inventory.ts`. This file never invents a score: a supplied review
 * whose entries do not match an inspected screenshot by path or digest is a
 * `blocked` failure with a stable code.
 */
import { readFileSync } from 'node:fs';

import { normalizePath } from '../../shared/path-utils.js';
import {
  inspectScreenshot,
  resolveInsideProject,
  type ScreenshotFailure,
  type ScreenshotInventoryEntry
} from './screenshot-inventory.js';

export type {
  ScreenshotFailure,
  ScreenshotFormat,
  ScreenshotInventoryEntry
} from './screenshot-inventory.js';
export { SCREENSHOT_SIZE_CAP_BYTES } from './screenshot-inventory.js';

export const SCREENSHOT_REVIEW_CODES = {
  reviewUnreadable: 'DESIGN_SCREENSHOT_REVIEW_UNREADABLE',
  reviewInvalid: 'DESIGN_SCREENSHOT_REVIEW_INVALID',
  reviewMismatch: 'DESIGN_SCREENSHOT_REVIEW_MISMATCH'
} as const;

export type ScreenshotRubric = {
  hierarchy: number;
  spacing: number;
  type: number;
  color: number;
  states: number;
  accessibility: number;
};

export type ScreenshotReviewImage = {
  path: string;
  sha256: string;
  rubric: ScreenshotRubric;
  findings: string[];
  limitations: string[];
};

export type ScreenshotReview = {
  schemaVersion: 1;
  reviewedBy: string;
  advisory: true;
  images: ScreenshotReviewImage[];
};

export type ScreenshotReviewEvidence = {
  mode: 'screenshot-review';
  advisory: true;
  images: ScreenshotInventoryEntry[];
  review: ScreenshotReview | null;
};

export type ScreenshotReviewBuild =
  { ok: true; evidence: ScreenshotReviewEvidence } | { ok: false; failure: ScreenshotFailure };

const RUBRIC_KEYS = ['hierarchy', 'spacing', 'type', 'color', 'states', 'accessibility'] as const;
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const MIN_SCORE = 1;
const MAX_SCORE = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRubric(value: unknown): ScreenshotRubric | null {
  if (!isRecord(value)) return null;
  const rubric = {} as ScreenshotRubric;
  for (const key of RUBRIC_KEYS) {
    const score = value[key];
    if (
      typeof score !== 'number' ||
      !Number.isInteger(score) ||
      score < MIN_SCORE ||
      score > MAX_SCORE
    ) {
      return null;
    }
    rubric[key] = score;
  }
  return rubric;
}

function parseStringList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return null;
  return value as string[];
}

/** `undefined` = field absent, `null` = present but malformed. */
function parseSha256(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' && SHA256_PATTERN.test(value) ? value.toLowerCase() : null;
}

function parsePath(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? normalizePath(value) : null;
}

function parseReviewImage(value: unknown): ScreenshotReviewImage | null {
  if (!isRecord(value)) return null;
  const path = parsePath(value.path);
  const sha256 = parseSha256(value.sha256);
  const rubric = parseRubric(value.rubric);
  const findings = parseStringList(value.findings);
  const limitations = parseStringList(value.limitations);
  if (
    path === null ||
    sha256 === null ||
    rubric === null ||
    findings === null ||
    limitations === null
  ) {
    return null;
  }
  return { path, sha256: sha256 ?? '', rubric, findings, limitations };
}

function parseImages(value: unknown): ScreenshotReviewImage[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const images: ScreenshotReviewImage[] = [];
  for (const raw of value) {
    const image = parseReviewImage(raw);
    if (image === null) return null;
    images.push(image);
  }
  return images;
}

function parseReview(
  value: unknown
): { ok: true; review: ScreenshotReview } | { ok: false; reason: string } {
  if (!isRecord(value)) return { ok: false, reason: 'the document must be a JSON object' };
  if (value.schemaVersion !== 1) return { ok: false, reason: 'schemaVersion must be 1' };
  if (typeof value.reviewedBy !== 'string' || value.reviewedBy.trim().length === 0) {
    return { ok: false, reason: 'reviewedBy must name who judged the screenshots' };
  }
  const images = parseImages(value.images);
  if (images === null) {
    return { ok: false, reason: 'images must hold a path and a 1..5 rubric each' };
  }
  return {
    ok: true,
    review: { schemaVersion: 1, reviewedBy: value.reviewedBy, advisory: true, images }
  };
}

function loadReview(
  projectRoot: string,
  reviewPath: string
): { ok: true; review: ScreenshotReview } | { ok: false; failure: ScreenshotFailure } {
  const absolute = resolveInsideProject(projectRoot, reviewPath);
  if (absolute === null) {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewUnreadable,
        message: `The screenshot review path escapes the project root: ${reviewPath}`
      }
    };
  }
  let raw: string;
  try {
    raw = readFileSync(absolute, 'utf8');
  } catch {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewUnreadable,
        message: `The screenshot review could not be read: ${reviewPath}`
      }
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewInvalid,
        message: 'The screenshot review is not valid JSON.'
      }
    };
  }
  const result = parseReview(parsed);
  if (!result.ok) {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewInvalid,
        message: `The screenshot review is invalid: ${result.reason}.`
      }
    };
  }
  return result;
}

function mismatch(message: string): { ok: false; failure: ScreenshotFailure } {
  return { ok: false, failure: { code: SCREENSHOT_REVIEW_CODES.reviewMismatch, message } };
}

/**
 * Match every inventory screenshot to exactly one judged image by repository
 * path, then verify any digest the review carries. Extra review entries are a
 * mismatch too: a review naming an image the check never inspected cannot be
 * trusted to belong to this run.
 */
function matchReview(
  entries: readonly ScreenshotInventoryEntry[],
  review: ScreenshotReview
): { ok: true; images: ScreenshotReviewImage[] } | { ok: false; failure: ScreenshotFailure } {
  const remaining = [...review.images];
  const matched: ScreenshotReviewImage[] = [];
  for (const entry of entries) {
    const index = remaining.findIndex(
      (image) => image.path === entry.path || (image.sha256 !== '' && image.sha256 === entry.sha256)
    );
    if (index === -1) {
      return mismatch(`The review has no entry for ${entry.path} (sha256 ${entry.sha256}).`);
    }
    const image = remaining.splice(index, 1)[0] as ScreenshotReviewImage;
    if (image.sha256 !== '' && image.sha256 !== entry.sha256) {
      return mismatch(
        `The review digest for ${entry.path} does not match the inspected screenshot.`
      );
    }
    matched.push({ ...image, path: entry.path, sha256: entry.sha256 });
  }
  if (remaining.length > 0) {
    return mismatch(
      `The review names screenshots the check did not inspect: ${remaining.map((image) => image.path).join(', ')}`
    );
  }
  return { ok: true, images: matched };
}

export type ScreenshotReviewInput = {
  projectRoot: string;
  screenshots: readonly string[];
  screenshotReview?: string | undefined;
};

/**
 * Build the advisory evidence: inspect every screenshot, then match the judged
 * review when one was supplied. A missing review is allowed (inventory only);
 * a supplied-but-broken one is `blocked`, never silently dropped.
 */
export function buildScreenshotReview(input: ScreenshotReviewInput): ScreenshotReviewBuild {
  const entries: ScreenshotInventoryEntry[] = [];
  for (const raw of input.screenshots) {
    const inspected = inspectScreenshot(input.projectRoot, raw);
    if (!inspected.ok) return inspected;
    entries.push(inspected.entry);
  }
  let review: ScreenshotReview | null = null;
  if (input.screenshotReview !== undefined) {
    const loaded = loadReview(input.projectRoot, input.screenshotReview);
    if (!loaded.ok) return loaded;
    const matched = matchReview(entries, loaded.review);
    if (!matched.ok) return matched;
    review = { ...loaded.review, images: matched.images };
  }
  return {
    ok: true,
    evidence: { mode: 'screenshot-review', advisory: true, images: entries, review }
  };
}
