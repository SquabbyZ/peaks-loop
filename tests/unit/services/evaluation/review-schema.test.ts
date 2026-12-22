// tests/unit/services/evaluation/review-schema.test.ts
//
// Branch coverage for the evaluation review parser and loader: identity,
// preset pairing, dimension identity/score/evidence/findings, directions,
// limitations, and loadEvaluationReview path/read/JSON failures.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — failures carry stable codes and messages checked under render.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  EVALUATION_CODES,
  loadEvaluationReview,
  parseEvaluationDocument,
  type EvaluationReview,
  type ParseResult
} from '../../../../src/services/evaluation/review-schema.js';
import { presetDimensions } from '../../../../src/services/evaluation/presets.js';

declareDimensions(
  'tests/unit/services/evaluation/review-schema.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'failures are structured codes and messages checked under render' }]
);

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-review-schema-'));
  tempRoots.push(root);
  return root;
}

const DIRECTIONS = [
  {
    id: 'conservative',
    name: 'Conservative',
    thesis: 'Keep the shape.',
    changes: ['Tighten copy'],
    tradeoffs: ['Small gain'],
    expectedScore: '60 -> 70'
  },
  {
    id: 'balanced',
    name: 'Balanced',
    thesis: 'Rework the middle.',
    changes: ['Group work'],
    tradeoffs: ['More effort'],
    expectedScore: '60 -> 82'
  },
  {
    id: 'bold',
    name: 'Bold',
    thesis: 'Change direction.',
    changes: ['Replace approach'],
    tradeoffs: ['Highest cost'],
    expectedScore: '60 -> 90'
  }
];

function baseReview(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    reviewedBy: 'peaks-qa',
    advisory: true,
    preset: 'product',
    subject: 'Checkout reliability',
    dimensions: presetDimensions('product').map((spec) => ({
      id: spec.id,
      score: 3,
      evidence: `${spec.id} evidence`,
      findings: [`${spec.id} finding`]
    })),
    directions: structuredClone(DIRECTIONS),
    limitations: ['Single reviewer.']
  };
}

function withDimension(change: Record<string, unknown>): Record<string, unknown> {
  const review = baseReview();
  const dimensions = review.dimensions as Array<Record<string, unknown>>;
  dimensions[0] = { ...dimensions[0], ...change };
  return review;
}

function failureOf(result: ParseResult): { code: string; message: string } {
  if (result.ok) throw new Error('expected the review to be rejected');
  return result.failure;
}

function reviewOf(result: ParseResult): EvaluationReview {
  if (!result.ok) throw new Error(`expected parse success, got ${result.failure.code}`);
  return result.review;
}

describe('Scenario: behavior — document, preset and identity branches', () => {
  it('when the document is not a JSON object, should fail reviewInvalid for each non-object', () => {
    // given: null, array, string and number documents
    // when: each is parsed
    // then: every one fails as a non-object review
    for (const candidate of [null, [], 'text', 7]) {
      const failure = failureOf(parseEvaluationDocument(candidate, 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
      expect(failure.message).toContain('must be a JSON object');
    }
  });

  it('when schemaVersion is not 1, should fail with the unsupported schema code', () => {
    // given: reviews with missing and numeric schema versions
    // when: each is parsed
    // then: both fail as unsupported schema versions
    const missing = baseReview();
    Reflect.deleteProperty(missing, 'schemaVersion');
    const wrongVersion = baseReview();
    wrongVersion.schemaVersion = 2;
    for (const review of [missing, wrongVersion]) {
      const failure = failureOf(parseEvaluationDocument(review, 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.schemaUnsupported);
    }
  });

  it('when the preset field is unknown or non-string, should fail unknownPreset', () => {
    // given: reviews whose preset is unknown, numeric or missing
    // when: each is parsed
    // then: the preset value is refused before the flag check
    for (const preset of ['unknown', 42, undefined]) {
      const review = baseReview();
      if (preset === undefined) Reflect.deleteProperty(review, 'preset');
      else review.preset = preset;
      const failure = failureOf(parseEvaluationDocument(review, 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.unknownPreset);
      expect(failure.message).toContain('preset must be one of');
    }
  });

  it('when the --preset flag is missing or invalid, should fail unknownPreset', () => {
    // given: a valid product review and a missing flag and a non-preset flag
    // when: each is parsed
    // then: the flag itself is reported as needing one of the six presets
    for (const flag of [undefined, 'nope']) {
      const failure = failureOf(parseEvaluationDocument(baseReview(), flag));
      expect(failure.code).toBe(EVALUATION_CODES.unknownPreset);
      expect(failure.message).toContain('--preset flag');
    }
    const mismatch = failureOf(parseEvaluationDocument(baseReview(), 'design'));
    expect(mismatch.code).toBe(EVALUATION_CODES.presetMismatch);
    expect(mismatch.message).toContain('design');
    expect(mismatch.message).toContain('product');
  });

  it('when reviewedBy or subject is blank, should fail reviewInvalid for each missing field', () => {
    // given: one review with a blank reviewer and one with a blank subject
    // when: each is parsed
    // then: both fields are required together
    const blankReviewer = baseReview();
    blankReviewer.reviewedBy = '   ';
    const missingSubject = baseReview();
    Reflect.deleteProperty(missingSubject, 'subject');
    for (const review of [blankReviewer, missingSubject]) {
      const failure = failureOf(parseEvaluationDocument(review, 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
      expect(failure.message).toContain('reviewedBy and subject');
    }
  });

  it('when advisory is omitted, boolean or malformed, should default true, keep booleans and reject non-booleans', () => {
    // given: reviews with advisory absent, false and a string
    // when: each is parsed
    // then: absence defaults to true, false is kept, and a string is rejected
    const omitted = baseReview();
    Reflect.deleteProperty(omitted, 'advisory');
    expect(reviewOf(parseEvaluationDocument(omitted, 'product')).advisory).toBe(true);
    const falseValue = baseReview();
    falseValue.advisory = false;
    expect(reviewOf(parseEvaluationDocument(falseValue, 'product')).advisory).toBe(false);
    const bad = baseReview();
    bad.advisory = 'yes';
    const failure = failureOf(parseEvaluationDocument(bad, 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
    expect(failure.message).toContain('advisory must be a boolean');
  });
});

describe('Scenario: behavior — dimension entry and list validation', () => {
  it('when dimensions is not an array, should fail dimensionsMismatch', () => {
    // given: a review whose dimensions value is an object
    // when: it is parsed
    // then: the non-array is refused
    const review = baseReview();
    review.dimensions = { job_clarity: 3 };
    const failure = failureOf(parseEvaluationDocument(review, 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.dimensionsMismatch);
    expect(failure.message).toContain('dimensions must be an array');
  });

  it('when a dimension entry is not an object or lacks an id, should fail dimensionsMismatch', () => {
    // given: a dimension list containing a string, a missing-id entry and an unknown id
    // when: each is parsed
    // then: non-objects and missing ids are reported with the stable messages
    const nonObject = baseReview();
    nonObject.dimensions = ['job_clarity'];
    expect(failureOf(parseEvaluationDocument(nonObject, 'product')).message).toContain(
      'Each dimension must be a JSON object'
    );
    const missingId = baseReview();
    missingId.dimensions = [{ score: 3, evidence: 'e', findings: [] }];
    const missingFailure = failureOf(parseEvaluationDocument(missingId, 'product'));
    expect(missingFailure.message).toContain('(missing id)');
    const unknown = baseReview();
    unknown.dimensions = [{ id: 'ghost', score: 3, evidence: 'e', findings: [] }];
    expect(failureOf(parseEvaluationDocument(unknown, 'product')).message).toContain(
      'Unknown dimension: ghost'
    );
  });

  it('when a dimension is duplicated or missing, should fail dimensionsMismatch', () => {
    // given: one review repeating the first dimension and one dropping it
    // when: each is parsed
    // then: duplicate and missing ids are both refused
    const duplicate = baseReview();
    const dupDims = duplicate.dimensions as Array<Record<string, unknown>>;
    dupDims[1] = { ...dupDims[0] };
    expect(failureOf(parseEvaluationDocument(duplicate, 'product')).message).toContain(
      'Duplicate dimension: job_clarity'
    );
    const missing = baseReview();
    missing.dimensions = (missing.dimensions as Array<Record<string, unknown>>).filter(
      (entry) => entry.id !== 'job_clarity'
    );
    expect(failureOf(parseEvaluationDocument(missing, 'product')).message).toContain(
      'Missing dimension: job_clarity'
    );
  });

  it('when a dimension score is invalid, should fail invalidScore with the dimension id', () => {
    // given: scores that are strings, fractional, below one or above five
    // when: each review is parsed
    // then: every bad score is refused as an integer 1..5
    for (const score of ['3', 2.5, 0, 6]) {
      const failure = failureOf(parseEvaluationDocument(withDimension({ score }), 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.invalidScore);
      expect(failure.message).toContain('Dimension job_clarity score');
    }
  });

  it('when dimension evidence is blank, should fail reviewInvalid', () => {
    // given: a dimension whose evidence is whitespace
    // when: the review is parsed
    // then: the evidence requirement is named
    const failure = failureOf(
      parseEvaluationDocument(withDimension({ evidence: '   ' }), 'product')
    );
    expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
    expect(failure.message).toContain('must carry non-empty evidence');
  });

  it('when findings are omitted, empty or valid text, should normalize; malformed findings should fail', () => {
    // given: dimensions omitting findings, with an empty list, with text, and with bad items
    // when: each review is parsed
    // then: omitted becomes an empty list, valid lists survive, and non-text lists fail
    const omitted = withDimension({});
    const omittedDims = omitted.dimensions as Array<Record<string, unknown>>;
    const first = omittedDims[0];
    if (first === undefined) throw new Error('expected a first dimension');
    omittedDims[0] = {
      id: first.id,
      score: first.score,
      evidence: first.evidence
    };
    expect(reviewOf(parseEvaluationDocument(omitted, 'product')).dimensions[0]?.findings).toEqual(
      []
    );
    expect(
      reviewOf(parseEvaluationDocument(withDimension({ findings: [] }), 'product')).dimensions[0]
        ?.findings
    ).toEqual([]);
    expect(
      reviewOf(parseEvaluationDocument(withDimension({ findings: ['a', 'b'] }), 'product'))
        .dimensions[0]?.findings
    ).toEqual(['a', 'b']);
    for (const findings of ['not-an-array', ['   '], [7]]) {
      const failure = failureOf(parseEvaluationDocument(withDimension({ findings }), 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
      expect(failure.message).toContain('findings must be text');
    }
  });
});

describe('Scenario: behavior — directions, limitations and success shape', () => {
  it('when directions are not the three ids, should fail directionsInvalid', () => {
    // given: a review whose directions list is empty
    // when: it is parsed
    // then: the directions check fails with its stable code
    const review = baseReview();
    review.directions = [];
    const failure = failureOf(parseEvaluationDocument(review, 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.directionsInvalid);
    expect(failure.message).toContain('directions must be');
  });

  it('when limitations are omitted, valid or malformed, should default, keep and reject correctly', () => {
    // given: reviews without limitations, with two entries, with a non-list and with bad entries
    // when: each is parsed
    // then: absence becomes [], valid text survives, and malformed lists fail reviewInvalid
    const omitted = baseReview();
    Reflect.deleteProperty(omitted, 'limitations');
    expect(reviewOf(parseEvaluationDocument(omitted, 'product')).limitations).toEqual([]);
    expect(reviewOf(parseEvaluationDocument(baseReview(), 'product')).limitations).toEqual([
      'Single reviewer.'
    ]);
    for (const limitations of ['not-a-list', ['ok', '  '], [3]]) {
      const review = baseReview();
      review.limitations = limitations;
      const failure = failureOf(parseEvaluationDocument(review, 'product'));
      expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
      expect(failure.message).toContain('limitations must be a list');
    }
  });

  it('when a review is valid, should return a normalized document with preset dimensions in order', () => {
    // given: a complete product review
    // when: it is parsed with the matching flag
    // then: every field survives and dimensions follow the preset order
    const review = reviewOf(parseEvaluationDocument(baseReview(), 'product'));
    expect(review.schemaVersion).toBe(1);
    expect(review.reviewedBy).toBe('peaks-qa');
    expect(review.preset).toBe('product');
    expect(review.subject).toBe('Checkout reliability');
    expect(review.advisory).toBe(true);
    expect(review.dimensions.map((entry) => entry.id)).toEqual(
      presetDimensions('product').map((spec) => spec.id)
    );
    expect(review.directions.map((direction) => direction.id)).toEqual([
      'conservative',
      'balanced',
      'bold'
    ]);
    expect(review.limitations).toEqual(['Single reviewer.']);
  });
});

describe('Scenario: integration — loadEvaluationReview filesystem boundaries', () => {
  it('when the input path escapes the project root, should fail reviewUnreadable', () => {
    // given: a project root and an escaping relative path
    // when: the review is loaded
    // then: path containment refuses it with the escaping path in the message
    const root = makeRoot();
    const failure = failureOf(loadEvaluationReview(root, '../review.json', 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.reviewUnreadable);
    expect(failure.message).toContain('../review.json');
  });

  it('when the review file is missing, should fail reviewUnreadable naming the input', () => {
    // given: a project root with no review file
    // when: the review is loaded
    // then: the read failure is reported as unreadable
    const root = makeRoot();
    const failure = failureOf(loadEvaluationReview(root, 'missing.json', 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.reviewUnreadable);
    expect(failure.message).toContain('could not be read: missing.json');
  });

  it('when the review file is not valid JSON, should fail reviewInvalid', () => {
    // given: a review file containing broken JSON
    // when: the review is loaded
    // then: JSON parsing is reported as an invalid review
    const root = makeRoot();
    writeFileSync(join(root, 'review.json'), '{not json', 'utf8');
    const failure = failureOf(loadEvaluationReview(root, 'review.json', 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
    expect(failure.message).toContain('not valid JSON');
  });

  it('when the review file parses and matches the flag, should return the review', () => {
    // given: a valid product review written to a temp project
    // when: the review is loaded with --preset product
    // then: the parsed review is returned
    const root = makeRoot();
    writeFileSync(join(root, 'review.json'), JSON.stringify(baseReview()), 'utf8');
    const result = loadEvaluationReview(root, 'review.json', 'product');
    const review = reviewOf(result);
    expect(review.subject).toBe('Checkout reliability');
    expect(review.dimensions).toHaveLength(presetDimensions('product').length);
  });
});
