// tests/unit/services/control/criterion.test.ts
//
// Unit tests for the criterion-asset validator: a pure boundary check that
// refuses a criterion with no id or statement, no distinct supporting ticket,
// or an unusable predicate, and that coerces an unknown status or layer to the
// conservative value rather than treating it as approved. The module has no
// fs, clock, env or network boundary and prints nothing, so only the behavior
// dimension applies.
//
// Dimensions covered:
//   - behavior: each malformed criterion yields its documented error codes
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateCriterion } from '~/src/services/control/criterion.js';

declareDimensions(
  'tests/unit/services/control/criterion.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const validCriterion = {
  id: 'crit-1',
  statement: 'pin the project root before the gate',
  layer: 'method' as const,
  status: 'candidate' as const,
  predicate: { kind: 'gate-fail-at-least' as const, gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-512', 'rid-513'],
  promotedAt: null,
  signature: null
};

const ACCEPTED_VALUE = {
  id: 'crit-1',
  statement: 'pin the project root before the gate',
  layer: 'method',
  status: 'candidate',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-512', 'rid-513'],
  promotedAt: null,
  signature: null
};

const ALL_ERRORS = ['MISSING_ID', 'EMPTY_STATEMENT', 'EMPTY_SUPPORT', 'INVALID_PREDICATE'];

describe('Scenario: behavior — validateCriterion', () => {
  it('when the criterion is complete, should accept it and return every normalised field', () => {
    // given: a criterion with an id, a statement, distinct support and a usable predicate
    // when: validateCriterion is called
    // then: the whole normalised value is returned, not just a boolean
    const result = validateCriterion(validCriterion);
    expect(result).toEqual({ ok: true, value: ACCEPTED_VALUE });
  });

  it('when every recognised status is supplied, should carry it through unchanged', () => {
    // given: the three non-default statuses the validator recognises
    // when: each is validated
    // then: it is carried into the accepted value rather than collapsed to candidate
    for (const status of ['active', 'suspect', 'retired'] as const) {
      const result = validateCriterion({ ...validCriterion, status });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.status).toBe(status);
    }
  });

  it('when the status is unrecognised, should coerce it to candidate', () => {
    // given: a criterion whose status is outside the four known values
    // when: validateCriterion is called
    // then: it is accepted and the unknown status is treated as candidate
    const result = validateCriterion({ ...validCriterion, status: 'bogus' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.status).toBe('candidate');
  });

  it('when the status is not a string, should treat it as candidate', () => {
    // given: a criterion whose status is a number
    // when: validateCriterion is called
    // then: it is accepted and treated as candidate
    const result = validateCriterion({ ...validCriterion, status: 7 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.status).toBe('candidate');
  });

  it('when the layer is implementation, should carry it through', () => {
    // given: a criterion whose layer is the recognised implementation value
    // when: validateCriterion is called
    // then: the accepted value keeps implementation rather than defaulting
    const result = validateCriterion({ ...validCriterion, layer: 'implementation' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.layer).toBe('implementation');
  });

  it('when the layer is unrecognised, should coerce it to implementation', () => {
    // given: a criterion whose layer is outside the two known values
    // when: validateCriterion is called
    // then: it is accepted and the layer is treated as implementation
    const result = validateCriterion({ ...validCriterion, layer: 'bogus' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.layer).toBe('implementation');
  });

  it('when an accepted criterion is padded, should trim every string field', () => {
    // given: a complete criterion whose id, statement, gate id, ticket, promotedAt and signature are padded
    // when: validateCriterion is called
    // then: each field is trimmed in the accepted value
    const result = validateCriterion({
      id: '  crit-1  ',
      statement: '  pin the project root before the gate  ',
      layer: 'method',
      status: 'candidate',
      predicate: { kind: 'gate-fail-at-least', gateId: '  verify-pipeline  ', count: 2 },
      supportingTickets: ['  rid-512  ', ' rid-513 '],
      promotedAt: '  2026-11-30T00:00:00.000Z  ',
      signature: {
        decidedBy: '  SquabbyZ  ',
        decidedAt: '  2026-11-30  ',
        verbatimChoice: '  promote it  '
      }
    });
    expect(result).toEqual({
      ok: true,
      value: {
        ...ACCEPTED_VALUE,
        promotedAt: '2026-11-30T00:00:00.000Z',
        signature: {
          decidedBy: 'SquabbyZ',
          decidedAt: '2026-11-30',
          verbatimChoice: 'promote it'
        }
      }
    });
  });

  it('when promotedAt is blank, should store null', () => {
    // given: a criterion whose promotedAt is whitespace only
    // when: validateCriterion is called
    // then: the accepted value holds null rather than the blank string
    const result = validateCriterion({ ...validCriterion, promotedAt: '   ' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.promotedAt).toBeNull();
  });

  it('when promotedAt is not a string, should store null', () => {
    // given: a criterion whose promotedAt is a number
    // when: validateCriterion is called
    // then: the accepted value holds null rather than a coerced string
    const result = validateCriterion({ ...validCriterion, promotedAt: 42 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.promotedAt).toBeNull();
  });

  it('when the signature is not a record, should store null', () => {
    // given: a criterion whose signature is a string and one whose signature is an array
    // when: each is validated
    // then: the accepted value holds null rather than a coerced signature
    for (const signature of ['yes', ['yes']]) {
      const result = validateCriterion({ ...validCriterion, signature });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.signature).toBeNull();
    }
  });

  it('when a signature field is blank or non-string, should store null', () => {
    // given: signatures missing a usable decidedBy, decidedAt or verbatimChoice
    // when: each is validated
    // then: the signature is refused as a whole rather than partially attached
    const broken = [
      { decidedBy: '  ', decidedAt: '2026-11-30', verbatimChoice: 'yes' },
      { decidedBy: 'SquabbyZ', decidedAt: 20261130, verbatimChoice: 'yes' },
      { decidedBy: 'SquabbyZ', decidedAt: '2026-11-30', verbatimChoice: '   ' }
    ];
    for (const signature of broken) {
      const result = validateCriterion({ ...validCriterion, signature });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.signature).toBeNull();
    }
  });

  it('when the statement is whitespace only, should report EMPTY_STATEMENT', () => {
    // given: a criterion whose statement is blank after trim
    // when: validateCriterion is called
    // then: it reports EMPTY_STATEMENT
    const result = validateCriterion({ ...validCriterion, statement: '   ' });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_STATEMENT'] });
  });

  it('when the id is blank, should report MISSING_ID', () => {
    // given: a criterion whose id is empty
    // when: validateCriterion is called
    // then: it reports MISSING_ID alone
    const result = validateCriterion({ ...validCriterion, id: '' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_ID'] });
  });

  it('when the same ticket supports the criterion twice, should report DUPLICATE_SUPPORT', () => {
    // given: a criterion whose supporting tickets repeat one rid
    // when: validateCriterion is called
    // then: it reports DUPLICATE_SUPPORT rather than de-duplicating
    const result = validateCriterion({ ...validCriterion, supportingTickets: ['rid-1', 'rid-1'] });
    expect(result).toEqual({ ok: false, errors: ['DUPLICATE_SUPPORT'] });
  });

  it('when one ticket repeats only after trimming, should report DUPLICATE_SUPPORT', () => {
    // given: a criterion whose two supporting rids differ only by surrounding whitespace
    // when: validateCriterion is called
    // then: the trimmed ids are compared and the duplicate is refused
    const result = validateCriterion({
      ...validCriterion,
      supportingTickets: ['rid-1', '  rid-1  ']
    });
    expect(result).toEqual({ ok: false, errors: ['DUPLICATE_SUPPORT'] });
  });

  it('when the criterion has no supporting ticket, should report EMPTY_SUPPORT', () => {
    // given: a criterion whose supporting tickets list is empty
    // when: validateCriterion is called
    // then: it reports EMPTY_SUPPORT
    const result = validateCriterion({ ...validCriterion, supportingTickets: [] });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_SUPPORT'] });
  });

  it('when the supporting tickets list is absent or not an array, should report EMPTY_SUPPORT', () => {
    // given: a criterion whose supporting tickets are missing and one where they are a string
    // when: each is validated
    // then: neither throws and both report EMPTY_SUPPORT alone
    for (const supportingTickets of [undefined, 'rid-1']) {
      const result = validateCriterion({ ...validCriterion, supportingTickets });
      expect(result).toEqual({ ok: false, errors: ['EMPTY_SUPPORT'] });
    }
  });

  it('when the supporting tickets hold blanks and non-strings, should keep only the strings', () => {
    // given: a support list mixing blank strings, non-string entries and real rids
    // when: validateCriterion is called
    // then: blanks and non-strings are dropped and the real rids survive
    const result = validateCriterion({
      ...validCriterion,
      supportingTickets: ['  ', 'rid-512', 42, null, ' rid-513 ']
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.supportingTickets).toEqual(['rid-512', 'rid-513']);
  });

  it('when every supporting ticket is a non-string, should report EMPTY_SUPPORT', () => {
    // given: a support list whose entries are all numbers
    // when: validateCriterion is called
    // then: the filtered list is empty and it reports EMPTY_SUPPORT
    const result = validateCriterion({ ...validCriterion, supportingTickets: [1, 2] });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_SUPPORT'] });
  });

  it('when the predicate is not a record, should report INVALID_PREDICATE', () => {
    // given: a criterion whose predicate is a string
    // when: validateCriterion is called
    // then: it reports INVALID_PREDICATE alone
    const result = validateCriterion({ ...validCriterion, predicate: 'gate-fail-at-least' });
    expect(result).toEqual({ ok: false, errors: ['INVALID_PREDICATE'] });
  });

  it('when the predicate kind is unrecognised, should report INVALID_PREDICATE', () => {
    // given: a predicate whose kind is not the one supported value
    // when: validateCriterion is called
    // then: it reports INVALID_PREDICATE
    const result = validateCriterion({
      ...validCriterion,
      predicate: { kind: 'gate-fail-at-most', gateId: 'g', count: 1 }
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_PREDICATE'] });
  });

  it('when the predicate gate id is blank or absent, should report INVALID_PREDICATE', () => {
    // given: predicates whose gateId is whitespace only and one where it is missing
    // when: each is validated
    // then: both report INVALID_PREDICATE
    for (const predicate of [
      { kind: 'gate-fail-at-least', gateId: '   ', count: 1 },
      { kind: 'gate-fail-at-least', count: 1 }
    ]) {
      const result = validateCriterion({ ...validCriterion, predicate });
      expect(result).toEqual({ ok: false, errors: ['INVALID_PREDICATE'] });
    }
  });

  it('when the predicate count is not a positive integer, should report INVALID_PREDICATE', () => {
    // given: predicate counts that are a string, a fraction, NaN, negative, zero and absent
    // when: each is validated
    // then: every one reports INVALID_PREDICATE
    for (const count of ['2', 1.5, Number.NaN, -3, 0, undefined]) {
      const result = validateCriterion({
        ...validCriterion,
        predicate: { kind: 'gate-fail-at-least', gateId: 'g', count }
      });
      expect(result).toEqual({ ok: false, errors: ['INVALID_PREDICATE'] });
    }
  });

  it('when the predicate count is one, should accept it', () => {
    // given: the smallest allowed predicate count
    // when: validateCriterion is called
    // then: the criterion is accepted with that count
    const result = validateCriterion({
      ...validCriterion,
      predicate: { kind: 'gate-fail-at-least', gateId: 'g', count: 1 }
    });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.predicate).toEqual({ kind: 'gate-fail-at-least', gateId: 'g', count: 1 });
  });

  it('when several required fields are blank, should report every error at once', () => {
    // given: a criterion whose id, statement and support are all blank
    // when: validateCriterion is called
    // then: all three errors are reported in the fixed order
    const result = validateCriterion({
      ...validCriterion,
      id: '',
      statement: '',
      supportingTickets: []
    });
    expect(result).toEqual({
      ok: false,
      errors: ['MISSING_ID', 'EMPTY_STATEMENT', 'EMPTY_SUPPORT']
    });
  });

  it('when the input is an empty object, should report all four errors', () => {
    // given: an object with no criterion fields
    // when: validateCriterion is called
    // then: every refusal is reported in the fixed order
    const result = validateCriterion({});
    expect(result).toEqual({ ok: false, errors: ALL_ERRORS });
  });

  it('when the input is null, an array or a string, should report all four errors', () => {
    // given: values that are not criterion records
    // when: each is validated
    // then: none throws and each reports all four errors
    for (const input of [null, [], 'criterion', 7]) {
      const result = validateCriterion(input);
      expect(result).toEqual({ ok: false, errors: ALL_ERRORS });
    }
  });
});
