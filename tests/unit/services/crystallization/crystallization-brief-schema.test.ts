// tests/unit/services/crystallization/crystallization-brief-schema.test.ts
//
// Coverage for the four-section EvidenceBrief schema: strict parsing, trim
// and max bounds, the MISSING_BRIEF_SECTION code mapping in safeParse, and
// the manual issue classifier used by both crystallization safe-parse twins.
// Dimensions covered: behavior, render, a11y.
// integration omitted: the schema is pure in-memory Zod validation with no
// filesystem, network, process or clock boundary.

import type { ZodIssue } from 'zod';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CRYS_BRIEF_SECTION_MAX,
  EvidenceBriefSchema,
  hasAllFourBriefSections,
  isBriefSectionFailure,
  parseEvidenceBrief,
  safeParseEvidenceBrief,
  type EvidenceBrief
} from '../../../../src/services/crystallization/crystallization-brief-schema.js';

declareDimensions(
  'tests/unit/services/crystallization/crystallization-brief-schema.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'schema is pure in-memory Zod validation with no fs/network/env boundary'
    }
  ]
);

const VALID: EvidenceBrief = {
  what_happened: 'Ran the slice and collected artifacts.',
  why_it_matters: 'The workflow repeated across three projects.',
  what_learned: 'A guard caught the missing brief before release.',
  what_action: 'Promote the guard to the shared skill.'
};

function issue(path: Array<string | number>, message = 'bad issue'): ZodIssue {
  return { code: 'custom', path, message } as unknown as ZodIssue;
}

function failureOf(input: unknown) {
  const result = safeParseEvidenceBrief(input);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected safeParseEvidenceBrief to fail');
  return result;
}

describe('behavior — schema validation of the four brief sections', () => {
  it('when all four sections are non-empty, should parse and trim each value', () => {
    // given: a valid brief whose sections carry surrounding whitespace
    // when: EvidenceBriefSchema parses it
    // then: the parsed row trims every section and keeps all four keys
    const parsed = EvidenceBriefSchema.parse({
      what_happened: '  ran  ',
      why_it_matters: ' matters ',
      what_learned: ' learned ',
      what_action: ' act '
    });

    expect(parsed).toEqual({
      what_happened: 'ran',
      why_it_matters: 'matters',
      what_learned: 'learned',
      what_action: 'act'
    });
  });

  it('when a section is whitespace-only, should report the missing section path', () => {
    // given: one section reduced to whitespace after trimming
    // when: the schema parses the payload
    // then: the failure points at that section and keeps the content message
    const result = EvidenceBriefSchema.safeParse({ ...VALID, what_learned: '   ' });

    expect(result.success).toBe(false);
    if (result.success) throw new Error('expected failure');
    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ['what_learned'],
          message: 'brief section must be non-empty natural language'
        })
      ])
    );
  });

  it('when a section exceeds the max bound, should reject at the 4001st character', () => {
    // given: one section at the exact max and one section one character over
    // when: the schema parses both payloads
    // then: the max-length brief parses and the oversized one fails
    const atMax = { ...VALID, what_action: 'a'.repeat(CRYS_BRIEF_SECTION_MAX) };
    const overMax = { ...VALID, what_action: 'a'.repeat(CRYS_BRIEF_SECTION_MAX + 1) };

    expect(EvidenceBriefSchema.safeParse(atMax).success).toBe(true);
    const over = EvidenceBriefSchema.safeParse(overMax);
    expect(over.success).toBe(false);
    if (over.success) throw new Error('expected failure');
    expect(over.error.issues[0]?.path).toEqual(['what_action']);
  });

  it('when an unknown top-level key is present, should reject it via strict mode', () => {
    // given: a valid brief plus an extra unrecognized key
    // when: the schema parses the payload
    // then: Zod reports an unrecognized key at the root path
    const result = EvidenceBriefSchema.safeParse({ ...VALID, extra: true });

    expect(result.success).toBe(false);
    if (result.success) throw new Error('expected failure');
    expect(result.error.issues[0]?.code).toBe('unrecognized_keys');
    expect(result.error.issues[0]?.path).toEqual([]);
  });
});

describe('behavior — helper predicates and parse wrappers', () => {
  it('when asked about a parsed brief, should accept only four non-blank strings', () => {
    // given: a valid brief, per-section non-string values and per-section blank values
    // when: hasAllFourBriefSections evaluates each variant
    // then: only the fully populated string brief returns true
    expect(hasAllFourBriefSections(VALID)).toBe(true);

    const keys = ['what_happened', 'why_it_matters', 'what_learned', 'what_action'] as const;
    for (const key of keys) {
      const nonString = { ...VALID, [key]: null } as unknown as EvidenceBrief;
      const blank = { ...VALID, [key]: '   ' } as unknown as EvidenceBrief;
      expect(hasAllFourBriefSections(nonString)).toBe(false);
      expect(hasAllFourBriefSections(blank)).toBe(false);
    }
  });

  it('when parseEvidenceBrief receives valid or invalid input, should return or throw', () => {
    // given: one valid brief and one payload missing the action section
    // when: parseEvidenceBrief parses each payload
    // then: the valid payload returns a trimmed brief and the invalid one throws
    expect(parseEvidenceBrief({ ...VALID, what_action: ' act ' }).what_action).toBe('act');

    expect(() =>
      parseEvidenceBrief({
        what_happened: 'x',
        why_it_matters: 'y',
        what_learned: 'z'
      })
    ).toThrow();
  });

  it('when safeParseEvidenceBrief sees a missing section, should map MISSING_BRIEF_SECTION', () => {
    // given: a payload omitting what_happened and another with a blank section
    // when: safeParseEvidenceBrief parses both
    // then: each failure carries the MISSING_BRIEF_SECTION code and a path finding
    const omitted = failureOf({
      why_it_matters: VALID.why_it_matters,
      what_learned: VALID.what_learned,
      what_action: VALID.what_action
    });
    const blank = failureOf({ ...VALID, why_it_matters: '  ' });

    expect(omitted.code).toBe('MISSING_BRIEF_SECTION');
    expect(omitted.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'what_happened' })])
    );
    expect(blank.code).toBe('MISSING_BRIEF_SECTION');
    expect(blank.findings.map((f) => f.path)).toContain('why_it_matters');
  });

  it('when safeParseEvidenceBrief sees non-brief failures, should omit the brief code', () => {
    // given: a non-object payload and a valid brief with an unrecognized key
    // when: safeParseEvidenceBrief parses both
    // then: findings are still reported but no MISSING_BRIEF_SECTION code is added
    const nonObject = failureOf('not-an-object');
    const extraKey = failureOf({ ...VALID, unexpected: 1 });

    expect(nonObject.code).toBeUndefined();
    expect(nonObject.findings).toHaveLength(1);
    expect(nonObject.findings[0]?.path).toBe('');
    expect(extraKey.code).toBeUndefined();
    expect(extraKey.findings[0]?.message).toContain('Unrecognized key');
  });

  it('when safeParseEvidenceBrief succeeds, should return the parsed row only', () => {
    // given: a valid brief
    // when: safeParseEvidenceBrief parses it
    // then: the envelope is ok with the row and no failure fields
    const result = safeParseEvidenceBrief(VALID);

    expect(result).toEqual({ ok: true, row: VALID });
  });
});

describe('behavior — manual issue classification for MISSING_BRIEF_SECTION', () => {
  it('when the issue list is empty, should return false', () => {
    // given: an empty Zod issue array
    // when: isBriefSectionFailure classifies it
    // then: no failure family is reported
    expect(isBriefSectionFailure([])).toBe(false);
  });

  it('when any issue carries the refine-guard message, should return true', () => {
    // given: one issue with the explicit guard message and an unrelated path
    // when: isBriefSectionFailure classifies it
    // then: the guard message short-circuits to true
    const issues = [
      issue(['unrelated'], 'evidence_brief must contain all 4 sections (spec §4.7 / RL-7)')
    ];

    expect(isBriefSectionFailure(issues)).toBe(true);
  });

  it('when every issue targets the evidence_brief parent or a section key, should return true', () => {
    // given: parent-path issues, nested section issues and direct section issues
    // when: isBriefSectionFailure classifies each collection
    // then: each all-section collection returns true
    const directKeys = ['what_happened', 'why_it_matters', 'what_learned', 'what_action'];
    const direct = directKeys.map((key) => issue([key]));
    const nested = directKeys.map((key) => issue(['evidence_brief', key]));
    const parent = [issue(['evidence_brief'])];

    expect(isBriefSectionFailure(direct)).toBe(true);
    expect(isBriefSectionFailure(nested)).toBe(true);
    expect(isBriefSectionFailure(parent)).toBe(true);
  });

  it('when an issue targets a non-section key, should return false', () => {
    // given: nested and direct issues pointing at non-section keys or a mixed list
    // when: isBriefSectionFailure classifies each collection
    // then: any non-section path makes the whole collection false
    const nestedBad = [issue(['evidence_brief', 'extra'])];
    const directBad = [issue(['extra'])];
    const deepOther = [issue(['evidence_brief', 'what_happened', 'extra'])];
    const mixed = [issue(['what_happened']), issue(['extra'])];

    expect(isBriefSectionFailure(nestedBad)).toBe(false);
    expect(isBriefSectionFailure(directBad)).toBe(false);
    expect(isBriefSectionFailure(deepOther)).toBe(false);
    expect(isBriefSectionFailure(mixed)).toBe(false);
  });
});

describe('render — failure findings envelope', () => {
  it('when a brief fails, should expose findings with dotted path and message strings', () => {
    // given: a payload with an extra key and a missing section
    // when: safeParseEvidenceBrief produces the failure envelope
    // then: findings are plain path/message objects with no extra keys
    const result = failureOf({ ...VALID, extra: 1 });
    const finding = result.findings[0]!;

    expect(Object.keys(finding).sort()).toEqual(['message', 'path']);
    expect(typeof finding.path).toBe('string');
    expect(typeof finding.message).toBe('string');
    expect(result).not.toHaveProperty('row');
  });
});
