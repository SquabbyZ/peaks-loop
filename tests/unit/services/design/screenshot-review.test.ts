// tests/unit/services/design/screenshot-review.test.ts
//
// Advisory screenshot-review evidence: inventory + optional judged review,
// review loading/unreadable/invalid failures, rubric and field validation,
// matching by path or digest, mismatch refusals and extra entries.
//
// Dimensions covered: behavior, integration, render, a11y.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  SCREENSHOT_REVIEW_CODES,
  buildScreenshotReview
} from '../../../../src/services/design/screenshot-review.js';
import { SCREENSHOT_INVENTORY_CODES } from '../../../../src/services/design/screenshot-inventory.js';

declareDimensions('tests/unit/services/design/screenshot-review.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let root: string;
let shotSha: string;
const SHOT_PATH = 'screens/shot.png';

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

const VALID_RUBRIC = {
  hierarchy: 4,
  spacing: 3,
  type: 5,
  color: 2,
  states: 1,
  accessibility: 4
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-shot-review-svc-'));
  const bytes = png(8, 6);
  mkdirSync(join(root, 'screens'), { recursive: true });
  writeFileSync(join(root, SHOT_PATH), bytes);
  shotSha = createHash('sha256').update(bytes).digest('hex');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeJson(name: string, value: unknown): string {
  writeFileSync(join(root, name), JSON.stringify(value, null, 2), 'utf8');
  return name;
}

function validImage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { path: SHOT_PATH, rubric: VALID_RUBRIC, ...overrides };
}

function validReview(images: unknown[] = [validImage()]): Record<string, unknown> {
  return { schemaVersion: 1, reviewedBy: 'reviewer', advisory: true, images };
}

describe('(behavior) inventory without a review', () => {
  it('when no review is supplied, should return measured images and a null review', () => {
    // given: one valid PNG screenshot in the project
    // when: the review evidence is built with no screenshotReview
    // then: the inventory entry is measured and review stays null
    const result = buildScreenshotReview({ projectRoot: root, screenshots: [SHOT_PATH] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.mode).toBe('screenshot-review');
    expect(result.evidence.advisory).toBe(true);
    expect(result.evidence.review).toBeNull();
    expect(result.evidence.images).toEqual([
      {
        path: SHOT_PATH,
        sha256: shotSha,
        bytes: 24,
        width: 8,
        height: 6,
        format: 'png'
      }
    ]);
  });

  it('when a screenshot inspection fails, should propagate the inspection failure', () => {
    // given: a screenshot path that escapes the project root
    // when: the review evidence is built
    // then: the inspection failure is returned as a refusal
    const result = buildScreenshotReview({ projectRoot: root, screenshots: ['../escape.png'] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe(SCREENSHOT_INVENTORY_CODES.pathUnsafe);
  });
});

describe('(behavior) loading the judged review', () => {
  it('when the review path escapes the project, should refuse as unreadable', () => {
    // given: a review path outside the project root
    // when: the evidence is built
    // then: the unreadable code names the escaping path
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: '../outside-review.json'
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewUnreadable,
        message: 'The screenshot review path escapes the project root: ../outside-review.json'
      }
    });
  });

  it('when the review file is missing, should refuse as unreadable', () => {
    // given: a review path inside the project with no file behind it
    // when: the evidence is built
    // then: the unreadable refusal names the review path
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: 'missing-review.json'
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewUnreadable,
        message: 'The screenshot review could not be read: missing-review.json'
      }
    });
  });

  it('when the review file is not JSON, should refuse as invalid JSON', () => {
    // given: a review file containing broken JSON
    // when: the evidence is built
    // then: the invalid code reports the JSON parse failure
    writeFileSync(join(root, 'review.json'), '{not json', 'utf8');
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: 'review.json'
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewInvalid,
        message: 'The screenshot review is not valid JSON.'
      }
    });
  });

  it('when the review document is not an object, should reject it as invalid', () => {
    // given: a JSON array as the review document
    // when: the evidence is built
    // then: the invalid message names the required object shape
    const reviewPath = writeJson('review.json', []);
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: reviewPath
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toEqual({
      code: SCREENSHOT_REVIEW_CODES.reviewInvalid,
      message: 'The screenshot review is invalid: the document must be a JSON object.'
    });
  });

  it('when schemaVersion or reviewedBy is wrong, should reject with the matching reason', () => {
    // given: reviews with schemaVersion 2 and with a blank reviewedBy
    // when: each is loaded
    // then: each invalid message names the failing field
    const badVersion = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson('bad-version.json', { schemaVersion: 2 })
    });
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) {
      expect(badVersion.failure.message).toBe(
        'The screenshot review is invalid: schemaVersion must be 1.'
      );
    }
    const badReviewer = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson('bad-reviewer.json', {
        schemaVersion: 1,
        reviewedBy: '   ',
        images: []
      })
    });
    expect(badReviewer.ok).toBe(false);
    if (!badReviewer.ok) {
      expect(badReviewer.failure.message).toBe(
        'The screenshot review is invalid: reviewedBy must name who judged the screenshots.'
      );
    }
  });
});

describe('(behavior) review shape validation', () => {
  it('when images is missing, empty or not an array, should reject the review', () => {
    // given: reviews with absent, array-empty and string images
    // when: each is loaded
    // then: all report the images-must-hold reason
    const bodies = [
      { schemaVersion: 1, reviewedBy: 'r' },
      validReview([]),
      { schemaVersion: 1, reviewedBy: 'r', images: 'nope' }
    ];
    const messages = bodies.map((body) => {
      const result = buildScreenshotReview({
        projectRoot: root,
        screenshots: [SHOT_PATH],
        screenshotReview: writeJson('review.json', body)
      });
      return result.ok ? '' : result.failure.message;
    });
    for (const message of messages) {
      expect(message).toBe(
        'The screenshot review is invalid: images must hold a path and a 1..5 rubric each.'
      );
    }
  });

  it('when an image is malformed, should reject the review', () => {
    // given: images with non-object, empty path, non-string path and bad sha256
    // when: each review is loaded
    // then: every one fails with the images-must-hold reason
    const badImages: unknown[] = [
      1,
      validImage({ path: '' }),
      validImage({ path: 3 }),
      validImage({ sha256: 'abc' }),
      validImage({ sha256: 7 })
    ];
    for (const image of badImages) {
      const result = buildScreenshotReview({
        projectRoot: root,
        screenshots: [SHOT_PATH],
        screenshotReview: writeJson('review.json', validReview([image]))
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.message).toBe(
          'The screenshot review is invalid: images must hold a path and a 1..5 rubric each.'
        );
      }
    }
  });

  it('when a rubric score is missing, non-integer, non-number or out of range, should reject it', () => {
    // given: rubrics with a missing key, a float, a string, 0 and 6
    // when: each review is loaded
    // then: every malformed rubric is rejected
    const badRubrics: unknown[] = [
      null,
      { ...VALID_RUBRIC, accessibility: undefined },
      { ...VALID_RUBRIC, hierarchy: 2.5 },
      { ...VALID_RUBRIC, spacing: '3' },
      { ...VALID_RUBRIC, type: 0 },
      { ...VALID_RUBRIC, color: 6 }
    ];
    for (const rubric of badRubrics) {
      const result = buildScreenshotReview({
        projectRoot: root,
        screenshots: [SHOT_PATH],
        screenshotReview: writeJson('review.json', validReview([validImage({ rubric })]))
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.failure.code).toBe(SCREENSHOT_REVIEW_CODES.reviewInvalid);
    }
  });

  it('when findings or limitations is malformed, should reject the image', () => {
    // given: images with a string findings field and a numeric limitations entry
    // when: each review is loaded
    // then: both are rejected as invalid reviews
    const badLists = [validImage({ findings: 'nope' }), validImage({ limitations: [1] })];
    for (const image of badLists) {
      const result = buildScreenshotReview({
        projectRoot: root,
        screenshots: [SHOT_PATH],
        screenshotReview: writeJson('review.json', validReview([image]))
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.failure.code).toBe(SCREENSHOT_REVIEW_CODES.reviewInvalid);
    }
  });
});

describe('(render) matching a review to the inventory', () => {
  it('when a review matches by path with uppercase digest, should normalise the evidence', () => {
    // given: a review whose path uses backslashes, uppercase sha256, omitted findings and boundary rubric scores
    // when: the evidence is built
    // then: the matched image takes the inventory path and lowercase digest and defaults findings to empty
    const reviewPath = writeJson('review.json', {
      schemaVersion: 1,
      reviewedBy: 'human',
      images: [
        {
          path: 'screens\\shot.png',
          sha256: shotSha.toUpperCase(),
          rubric: { ...VALID_RUBRIC, hierarchy: 1, type: 5 },
          limitations: ['low resolution']
        }
      ]
    });
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: reviewPath
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.review).toEqual({
      schemaVersion: 1,
      reviewedBy: 'human',
      advisory: true,
      images: [
        {
          path: SHOT_PATH,
          sha256: shotSha,
          rubric: { ...VALID_RUBRIC, hierarchy: 1, type: 5 },
          findings: [],
          limitations: ['low resolution']
        }
      ]
    });
  });

  it('when a review omits the digest but matches the path, should accept it', () => {
    // given: a review image with no sha256 field
    // when: the evidence is built
    // then: the match uses the path and backfills the inspected digest
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson('review.json', validReview([validImage()]))
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.review?.images[0]).toMatchObject({
      path: SHOT_PATH,
      sha256: shotSha,
      findings: [],
      limitations: []
    });
  });

  it('when a review image names another path but the same digest, should match by digest', () => {
    // given: a review image whose path differs but sha256 equals the screenshot digest
    // when: the evidence is built
    // then: it matches and the evidence records the inspected path
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson(
        'review.json',
        validReview([validImage({ path: 'renamed.png', sha256: shotSha })])
      )
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.review?.images[0]?.path).toBe(SHOT_PATH);
  });

  it('when the review has no entry for a screenshot, should refuse as a mismatch', () => {
    // given: a review naming only another screenshot with no digest
    // when: the evidence is built
    // then: the mismatch message names the missing path and inspected digest
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson('review.json', validReview([validImage({ path: 'other.png' })]))
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewMismatch,
        message: `The review has no entry for ${SHOT_PATH} (sha256 ${shotSha}).`
      }
    });
  });

  it('when the review digest differs for the same path, should refuse as a mismatch', () => {
    // given: a review image with the right path and a wrong 64-hex digest
    // when: the evidence is built
    // then: the mismatch message reports the digest disagreement
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson(
        'review.json',
        validReview([validImage({ sha256: '0'.repeat(64) })])
      )
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewMismatch,
        message: `The review digest for ${SHOT_PATH} does not match the inspected screenshot.`
      }
    });
  });

  it('when the review contains an extra image, should refuse as a mismatch', () => {
    // given: a review with the inspected image plus one extra image
    // when: the evidence is built
    // then: the mismatch names the uninspected entries
    const result = buildScreenshotReview({
      projectRoot: root,
      screenshots: [SHOT_PATH],
      screenshotReview: writeJson(
        'review.json',
        validReview([validImage(), validImage({ path: 'extra.png' })])
      )
    });
    expect(result).toEqual({
      ok: false,
      failure: {
        code: SCREENSHOT_REVIEW_CODES.reviewMismatch,
        message: 'The review names screenshots the check did not inspect: extra.png'
      }
    });
  });
});
