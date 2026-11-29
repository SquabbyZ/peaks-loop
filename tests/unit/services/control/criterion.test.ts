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

describe('Scenario: behavior — validateCriterion', () => {
  it('when the criterion is complete, should accept it', () => {
    // given: a criterion with an id, a statement, distinct support and a usable predicate
    // when: validateCriterion is called
    // then: the criterion is accepted
    const result = validateCriterion(validCriterion);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.id).toBe('crit-1');
  });

  it('when the statement is whitespace only, should report EMPTY_STATEMENT', () => {
    // given: a criterion whose statement is blank after trim
    // when: validateCriterion is called
    // then: it reports EMPTY_STATEMENT
    const result = validateCriterion({ ...validCriterion, statement: '   ' });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_STATEMENT'] });
  });

  it('when the same ticket supports the criterion twice, should report DUPLICATE_SUPPORT', () => {
    // given: a criterion whose supporting tickets repeat one rid
    // when: validateCriterion is called
    // then: it reports DUPLICATE_SUPPORT rather than de-duplicating
    const result = validateCriterion({ ...validCriterion, supportingTickets: ['rid-1', 'rid-1'] });
    expect(result).toEqual({ ok: false, errors: ['DUPLICATE_SUPPORT'] });
  });

  it('when the criterion has no supporting ticket, should report EMPTY_SUPPORT', () => {
    // given: a criterion whose supporting tickets list is empty
    // when: validateCriterion is called
    // then: it reports EMPTY_SUPPORT
    const result = validateCriterion({ ...validCriterion, supportingTickets: [] });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_SUPPORT'] });
  });

  it('when the predicate count is zero, should report INVALID_PREDICATE', () => {
    // given: a criterion whose predicate asks for zero gate failures
    // when: validateCriterion is called
    // then: it reports INVALID_PREDICATE
    const result = validateCriterion({
      ...validCriterion,
      predicate: { kind: 'gate-fail-at-least', gateId: 'g', count: 0 }
    });
    expect(result).toEqual({ ok: false, errors: ['INVALID_PREDICATE'] });
  });

  it('when the status is unrecognised, should coerce it to candidate', () => {
    // given: a criterion whose status is outside the four known values
    // when: validateCriterion is called
    // then: it is accepted and the unknown status is treated as candidate
    const result = validateCriterion({ ...validCriterion, status: 'bogus' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.status).toBe('candidate');
  });
});
