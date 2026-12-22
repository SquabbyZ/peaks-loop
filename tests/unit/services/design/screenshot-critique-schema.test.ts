// tests/unit/services/design/screenshot-critique-schema.test.ts
//
// Field parsers for the critique review schema: every malformed shape returns
// null, optional sha256 is distinguished from a malformed one, and directions
// are returned in canonical order.
//
// Dimensions:
//   - behavior:    each parser's null and accepted branches plus constant tables
//   - render:      the parsed object shapes callers receive
//   - integration: OMITTED — the module is pure and reads no filesystem
//   - a11y:        OMITTED — no user-facing message or exit code here

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CRITIQUE_DIMENSIONS,
  DIRECTION_IDS,
  MAX_SCORE,
  MIN_SCORE,
  NINETY_MIN_DIMENSION,
  NINETY_TOTAL,
  PRESET_WEIGHTS,
  SCREENSHOT_CRITIQUE_CODES,
  TOP_FINDINGS,
  isRecord,
  nonEmptyString,
  parseDirections,
  parseFindings,
  parseReviewImage,
  parseScores,
  parseTextList,
  type CritiqueDirection,
  type DimensionScores
} from '../../../../src/services/design/screenshot-critique-schema.js';

declareDimensions(
  'tests/unit/services/design/screenshot-critique-schema.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the schema module is pure and reads no filesystem' },
    { dim: 'a11y', reason: 'no user-facing message or exit code is produced here' }
  ]
);

const SCORES: DimensionScores = {
  hierarchy: 3,
  spacing: 3,
  type: 3,
  color: 3,
  alignment: 3,
  density: 3,
  states: 3,
  accessibility: 3
};

const SHA = 'A'.repeat(64);

function direction(id: CritiqueDirection['id'], name: string = id): CritiqueDirection {
  return {
    id,
    name,
    thesis: 'Keep the layout.',
    changes: ['One change'],
    tradeoffs: ['One tradeoff'],
    expectedScore: '40 -> 60'
  };
}

function finding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dimension: 'hierarchy',
    observation: 'Cards compete.',
    why: 'Nothing leads.',
    evidence: 'KPI row is identical.',
    ...overrides
  };
}

function image(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    path: 'screens/desktop.png',
    sha256: SHA,
    rubric: SCORES,
    findings: [finding()],
    ...overrides
  };
}

describe('Scenario: behavior — exported constants and primitive guards', () => {
  it('should expose the rubric dimensions, presets and thresholds in published order', () => {
    // given: the schema constants
    // when: their values are read
    // then: the order and numeric contract match the published schema
    expect([...CRITIQUE_DIMENSIONS]).toEqual([
      'hierarchy',
      'spacing',
      'type',
      'color',
      'alignment',
      'density',
      'states',
      'accessibility'
    ]);
    expect([...DIRECTION_IDS]).toEqual(['conservative', 'balanced', 'bold']);
    expect(MIN_SCORE).toBe(1);
    expect(MAX_SCORE).toBe(5);
    expect(NINETY_TOTAL).toBe(90);
    expect(NINETY_MIN_DIMENSION).toBe(3);
    expect(TOP_FINDINGS).toBe(3);
    expect(PRESET_WEIGHTS['b2b-workbench'].hierarchy).toBe(20);
    expect(PRESET_WEIGHTS.marketing.type).toBe(20);
    expect(SCREENSHOT_CRITIQUE_CODES.reviewInvalid).toBe('DESIGN_CRITIQUE_REVIEW_INVALID');
  });

  it('when isRecord sees a value, should accept only non-null non-array objects', () => {
    // given: an object, an array, null and a primitive
    // when: isRecord judges each
    // then: only the plain object is a record
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isRecord('x')).toBe(false);
    expect(isRecord(1)).toBe(false);
  });

  it('when nonEmptyString sees a value, should return non-blank strings verbatim', () => {
    // given: text, blank text, an empty string and a non-string
    // when: nonEmptyString judges each
    // then: only non-blank text survives
    expect(nonEmptyString(' hello ')).toBe(' hello ');
    expect(nonEmptyString('   ')).toBeNull();
    expect(nonEmptyString('')).toBeNull();
    expect(nonEmptyString(12)).toBeNull();
  });
});

describe('Scenario: behavior — parseScores requires all eight integers 1..5', () => {
  it('when a score map is complete and in range, should return the eight dimensions', () => {
    // given: a complete rubric with two distinct in-range scores
    // when: parseScores runs
    // then: every dimension is copied
    const parsed = parseScores({ ...SCORES, hierarchy: 5, color: 1 });
    expect(parsed).toEqual({ ...SCORES, hierarchy: 5, color: 1 });
  });

  it('when the score input is not a record, should return null', () => {
    // given: an array, null and a string
    // when: parseScores runs on each
    // then: each is refused
    expect(parseScores([])).toBeNull();
    expect(parseScores(null)).toBeNull();
    expect(parseScores('scores')).toBeNull();
  });

  it('when any dimension is missing or out of range, should return null', () => {
    // given: an incomplete map, a non-number, a float, a zero and a six
    // when: parseScores judges each
    // then: every malformed rubric is refused
    expect(parseScores({ hierarchy: 3 })).toBeNull();
    expect(parseScores({ ...SCORES, spacing: '3' })).toBeNull();
    expect(parseScores({ ...SCORES, type: 2.5 })).toBeNull();
    expect(parseScores({ ...SCORES, color: 0 })).toBeNull();
    expect(parseScores({ ...SCORES, alignment: 6 })).toBeNull();
  });
});

describe('Scenario: behavior — parseTextList and parseFindings', () => {
  it('when a text list is valid or empty, should honour allowEmpty', () => {
    // given: a string list and an empty list under both allowEmpty values
    // when: parseTextList runs
    // then: empty is accepted only when allowed and blank items are refused
    expect(parseTextList(['a', 'b'], false)).toEqual(['a', 'b']);
    expect(parseTextList([], true)).toEqual([]);
    expect(parseTextList([], false)).toBeNull();
    expect(parseTextList('a', true)).toBeNull();
    expect(parseTextList(['a', '  '], true)).toBeNull();
    expect(parseTextList(['a', 3], true)).toBeNull();
  });

  it('when findings are present, should accept complete findings and refuse any malformed item', () => {
    // given: a valid finding, an unknown dimension, missing fields and a non-record
    // when: parseFindings runs
    // then: only the valid list survives
    expect(parseFindings([finding()])).toEqual([
      {
        dimension: 'hierarchy',
        observation: 'Cards compete.',
        why: 'Nothing leads.',
        evidence: 'KPI row is identical.'
      }
    ]);
    expect(parseFindings('nope')).toBeNull();
    expect(parseFindings([])).toBeNull();
    expect(parseFindings([finding({ dimension: 'unknown' })])).toBeNull();
    expect(parseFindings([finding({ observation: '' })])).toBeNull();
    expect(parseFindings([finding({ why: 2 })])).toBeNull();
    expect(parseFindings([finding({ evidence: null })])).toBeNull();
    expect(parseFindings([finding(), 'not an object'])).toBeNull();
  });
});

describe('Scenario: render — parseReviewImage validates every field', () => {
  it('when a review image is complete, should normalise the path and lowercase the sha256', () => {
    // given: a complete image with a Windows-style path and uppercase digest
    // when: parseReviewImage runs
    // then: the path is normalised and the digest lowercased
    const parsed = parseReviewImage(image({ path: 'screens\\desktop.png', sha256: SHA }));
    expect(parsed).toEqual({
      path: 'screens/desktop.png',
      sha256: 'a'.repeat(64),
      rubric: SCORES,
      findings: [
        {
          dimension: 'hierarchy',
          observation: 'Cards compete.',
          why: 'Nothing leads.',
          evidence: 'KPI row is identical.'
        }
      ],
      limitations: []
    });
  });

  it('when sha256 and limitations are absent, should default them to empty', () => {
    // given: an image without sha256 or limitations
    // when: parseReviewImage runs
    // then: the digest is an empty string and limitations is an empty array
    const { sha256: _sha, ...withoutSha } = image();
    const parsed = parseReviewImage(withoutSha);
    expect(parsed?.sha256).toBe('');
    expect(parsed?.limitations).toEqual([]);
  });

  it('when limitations are supplied, should parse them and accept an empty list', () => {
    // given: images with populated and empty limitation lists
    // when: parseReviewImage runs
    // then: both lists survive while a non-list limitation is refused
    expect(parseReviewImage(image({ limitations: ['no phone view'] }))?.limitations).toEqual([
      'no phone view'
    ]);
    expect(parseReviewImage(image({ limitations: [] }))?.limitations).toEqual([]);
    expect(parseReviewImage(image({ limitations: 'none' }))).toBeNull();
    expect(parseReviewImage(image({ limitations: [1] }))).toBeNull();
  });

  it('when any image field is malformed, should return null', () => {
    // given: each malformed field in turn
    // when: parseReviewImage runs on each
    // then: every malformed image is refused
    const { path: _path, ...withoutPath } = image();
    expect(parseReviewImage('nope')).toBeNull();
    expect(parseReviewImage(withoutPath)).toBeNull();
    expect(parseReviewImage(image({ path: '' }))).toBeNull();
    expect(parseReviewImage(image({ path: 3 }))).toBeNull();
    expect(parseReviewImage(image({ sha256: 'abc' }))).toBeNull();
    expect(parseReviewImage(image({ sha256: 7 }))).toBeNull();
    expect(parseReviewImage(image({ rubric: { hierarchy: 3 } }))).toBeNull();
    expect(parseReviewImage(image({ findings: [] }))).toBeNull();
  });
});

describe('Scenario: render — parseDirections returns conservative, balanced then bold', () => {
  it('when the three directions are supplied out of order, should return them canonically ordered', () => {
    // given: bold, conservative and balanced directions in reverse order
    // when: parseDirections runs
    // then: the result is always conservative, balanced, bold
    const parsed = parseDirections([
      direction('bold', 'Bold'),
      direction('conservative', 'Conservative'),
      direction('balanced', 'Balanced')
    ]);
    expect(parsed?.map((entry) => entry.id)).toEqual(['conservative', 'balanced', 'bold']);
    expect(parsed?.map((entry) => entry.name)).toEqual(['Conservative', 'Balanced', 'Bold']);
  });

  it('when the direction list has the wrong shape, should return null', () => {
    // given: a non-array, an empty list, two entries, four entries and duplicates
    // when: parseDirections runs
    // then: each is refused
    expect(parseDirections('nope')).toBeNull();
    expect(parseDirections([])).toBeNull();
    expect(parseDirections([direction('conservative'), direction('balanced')])).toBeNull();
    expect(
      parseDirections([
        direction('conservative'),
        direction('balanced'),
        direction('bold'),
        direction('bold')
      ])
    ).toBeNull();
    expect(
      parseDirections([direction('conservative'), direction('balanced'), direction('balanced')])
    ).toBeNull();
  });

  it('when a direction entry is malformed, should return null for the whole list', () => {
    // given: each malformed direction field in one of three slots
    // when: parseDirections runs
    // then: the list is refused
    const bad = (overrides: Record<string, unknown>): unknown[] => [
      direction('conservative'),
      { ...direction('balanced'), ...overrides },
      direction('bold')
    ];
    expect(parseDirections(['not an object', direction('balanced'), direction('bold')])).toBeNull();
    expect(parseDirections(bad({ id: 'other' }))).toBeNull();
    expect(parseDirections(bad({ name: '  ' }))).toBeNull();
    expect(parseDirections(bad({ thesis: '' }))).toBeNull();
    expect(parseDirections(bad({ changes: [] }))).toBeNull();
    expect(parseDirections(bad({ tradeoffs: [] }))).toBeNull();
    expect(parseDirections(bad({ expectedScore: 42 }))).toBeNull();
    expect(parseDirections(bad({ changes: ['ok', ''] }))).toBeNull();
  });
});
