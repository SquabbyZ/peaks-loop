// tests/unit/services/evolution/skill-evolution-decision.test.ts
//
// Validation of one skill-evolution decision record: header identity, link to
// a case, candidate list, and the valid integration path against real files.
//
// Dimensions covered: behavior, integration, a11y (error messages).
// Omitted: render — returns a caseId or null plus error strings, no rendered
// output.

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupFixtures,
  makeFixture,
  recordWith,
  runValidation,
  validRecord
} from './_skill-evolution-decision-fixture.js';

declareDimensions(
  'tests/unit/services/evolution/skill-evolution-decision.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns a caseId or null with error strings, no rendered output' }]
);

afterEach(cleanupFixtures);

describe('integration — valid decision records against real files', () => {
  it('when a complete kept record is valid, should return the caseId with no errors', () => {
    // given: a temp project holding every referenced evidence and frozen asset file
    // when: the decision record is validated
    // then: validation succeeds and returns the caseId
    const fixture = makeFixture();
    const { result, errors } = runValidation(validRecord(), fixture);

    expect(errors).toEqual([]);
    expect(result).toBe('case-001');
  });

  it('when a reverted record carries hard findings and a low score, should accept it', () => {
    // given: a reverted decision whose candidate keeps hard findings and score equal to minScore
    // when: the decision record is validated
    // then: the kept-only constraints are not applied and no errors are recorded
    const fixture = makeFixture();
    const record = recordWith({
      outcome: 'reverted',
      candidate: {
        score: 92,
        verdict: 'pass',
        evidence: 'evidence/cand.md',
        hardFindings: ['hard-1']
      }
    });
    const { result, errors } = runValidation(record, fixture);

    expect(errors).toEqual([]);
    expect(result).toBe('case-001');
  });

  it('when a kept candidate hardFindings is omitted, should accept the record', () => {
    // given: a kept record whose candidate omits the optional hardFindings field
    // when: the decision record is validated
    // then: the missing array is not treated as a finding and validation succeeds
    const fixture = makeFixture();
    const record = recordWith({
      candidate: { score: 95, verdict: 'pass', evidence: 'evidence/cand.md' }
    });
    const { result, errors } = runValidation(record, fixture);

    expect(errors).toEqual([]);
    expect(result).toBe('case-001');
  });
});

describe('behavior — record object, header, link and return value', () => {
  it('when the record is not an object, should reject it and return null', () => {
    // given: null, array and string decision records
    // when: each is validated
    // then: each reports the JSON-object error and returns null
    const fixture = makeFixture();
    for (const record of [null, [], 'decision']) {
      const { result, errors } = runValidation(record, fixture);
      expect(errors).toEqual(['decisions/dec-001.json: decision must be a JSON object']);
      expect(result).toBeNull();
    }
  });

  it('when header fields are wrong, should report each mismatch', () => {
    // given: a record with wrong schemaVersion, decisionId, skill and createdAt
    // when: the decision record is validated
    // then: every header error is reported
    const fixture = makeFixture();
    const record = recordWith({
      schemaVersion: 2,
      decisionId: 'other',
      skill: 'other-skill',
      createdAt: 'not-a-date'
    });
    const { errors } = runValidation(record, fixture);

    expect(errors).toContain('decisions/dec-001.json: schemaVersion must be 1');
    expect(errors).toContain(
      'decisions/dec-001.json: decisionId must match the filename stem "dec-001"'
    );
    expect(errors).toContain('decisions/dec-001.json: skill must equal "peaks-demo"');
    expect(errors).toContain(
      'decisions/dec-001.json: createdAt must be a valid ISO date or date-time'
    );
  });

  it('when decisionId matches a non-identifier stem, should reject the pattern', () => {
    // given: a stem and decisionId that match each other but fail the identifier pattern
    // when: the decision record is validated
    // then: the decisionId error is still reported
    const fixture = makeFixture();
    const record = recordWith({ decisionId: '-bad' });
    const { errors } = runValidation(record, fixture, { stem: '-bad' });

    expect(errors).toContain(
      'decisions/dec-001.json: decisionId must match the filename stem "-bad"'
    );
  });

  it('when caseId and diagnosis are invalid, should report link errors', () => {
    // given: records missing a caseId, naming an unknown case, and missing diagnosis
    // when: each is validated
    // then: the matching link error is reported
    const fixture = makeFixture();
    const missingCase = runValidation(recordWith({ caseId: '', diagnosis: '' }), fixture);
    expect(missingCase.errors).toContain(
      'decisions/dec-001.json: caseId must be a non-empty string'
    );
    expect(missingCase.errors).toContain(
      'decisions/dec-001.json: diagnosis must be a non-empty string'
    );
    expect(missingCase.result).toBe('');

    const unknownCase = runValidation(recordWith({ caseId: 'case-999' }), fixture);
    expect(unknownCase.errors).toContain(
      'decisions/dec-001.json: caseId "case-999" has no matching case record'
    );
    expect(unknownCase.result).toBe('case-999');

    const numericCase = runValidation(recordWith({ caseId: 7 }), fixture);
    expect(numericCase.errors).toContain(
      'decisions/dec-001.json: caseId must be a non-empty string'
    );
    expect(numericCase.result).toBeNull();
  });
});

describe('behavior — candidate list validation', () => {
  it('when candidates is absent or empty, should report the non-empty array error', () => {
    // given: records with candidates undefined and an empty array
    // when: each is validated
    // then: both produce the non-empty array error
    const fixture = makeFixture();
    const missing = runValidation(recordWith({ candidates: undefined }), fixture);
    expect(missing.errors).toContain(
      'decisions/dec-001.json: candidates must be a non-empty array'
    );

    const empty = runValidation(recordWith({ candidates: [] }), fixture);
    expect(empty.errors).toContain('decisions/dec-001.json: candidates must be a non-empty array');
  });

  it('when candidate items are malformed, should report each field error', () => {
    // given: a candidate list with non-objects, bad ids, duplicates, missing text and bad status
    // when: the decision record is validated
    // then: every item-level error is reported
    const fixture = makeFixture();
    const record = recordWith({
      candidates: [
        'not-an-object',
        { id: '-bad', summary: '', reason: 'r', status: 'maybe' },
        { id: 'dup', summary: 's', reason: 'r', status: 'rejected' },
        { id: 'dup', summary: 's', reason: 'r', status: 'selected' },
        { id: 'no-summary', summary: '', reason: '', status: 'rejected' }
      ]
    });
    const { errors } = runValidation(record, fixture);

    expect(errors).toContain('decisions/dec-001.json: candidates[0] must be an object');
    expect(errors).toContain(
      'decisions/dec-001.json: candidates[1].id must be a non-empty identifier'
    );
    expect(errors).toContain(
      'decisions/dec-001.json: candidates[1].summary must be a non-empty string'
    );
    expect(errors).toContain(
      'decisions/dec-001.json: candidates[1].status must be "selected" or "rejected"'
    );
    expect(errors).toContain('decisions/dec-001.json: candidates[3].id is duplicated: dup');
    expect(errors).toContain(
      'decisions/dec-001.json: candidates[4].reason must be a non-empty string'
    );
  });

  it('when no candidate is selected, should report the missing selected candidate', () => {
    // given: a candidate list where every item is rejected
    // when: the decision record is validated
    // then: the missing-selected error is reported
    const fixture = makeFixture();
    const record = recordWith({
      candidates: [
        { id: 'cand-a', summary: 's', reason: 'r', status: 'rejected' },
        { id: 'cand-b', summary: 's', reason: 'r', status: 'rejected' }
      ]
    });
    const { errors } = runValidation(record, fixture);

    expect(errors).toContain(
      'decisions/dec-001.json: candidates must include at least one selected candidate'
    );
  });
});

describe('a11y — error message shape', () => {
  it('when candidates and link fields fail, should prefix every error with the file label', () => {
    // given: a record with an empty candidate list and a missing caseId
    // when: the decision record is validated
    // then: every error line starts with the decision file label
    const fixture = makeFixture();
    const { errors } = runValidation(recordWith({ candidates: [], caseId: undefined }), fixture);

    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.every((error) => error.startsWith('decisions/dec-001.json: '))).toBe(true);
  });
});
