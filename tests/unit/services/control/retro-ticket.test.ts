// tests/unit/services/control/retro-ticket.test.ts
//
// Unit tests for the retrospective-ticket validator: a pure boundary check
// that refuses a ticket whose mechanism is not stated, whose unclear
// mechanism tries to become a criterion, whose unresolved attribution is
// claimed on a clear mechanism, or whose signature does not carry the
// user's verbatim choice. The module has no fs, clock, env or network
// boundary and prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: each malformed ticket yields its documented error codes
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateRetroTicket } from '~/src/services/control/retro-ticket.js';

declareDimensions(
  'tests/unit/services/control/retro-ticket.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const validTicket = {
  rid: 'rid-512',
  observedAt: '2026-11-29T00:00:00Z',
  mechanism: 'the gate read the wrong project root',
  clarity: 'clear' as const,
  layer: 'execution' as const,
  evidenceRefs: ['gate:verify-pipeline'],
  proposal: 'pin the project root before the gate',
  signature: {
    decidedBy: 'SquabbyZ',
    decidedAt: '2026-11-29T00:00:00Z',
    verbatimChoice: 'yes, pin the project root'
  },
  promotesCriterion: true
};

describe('Scenario: behavior — validateRetroTicket', () => {
  it('when the ticket has a stated mechanism and a verbatim signature, should accept it', () => {
    // given: a complete retrospective ticket whose mechanism is clear
    // when: validateRetroTicket is called
    // then: the ticket is accepted
    expect(validateRetroTicket(validTicket).ok).toBe(true);
  });

  it('when the mechanism is whitespace only, should report EMPTY_MECHANISM', () => {
    // given: a ticket whose mechanism is blank after trim
    // when: validateRetroTicket is called
    // then: it reports EMPTY_MECHANISM
    const result = validateRetroTicket({ ...validTicket, mechanism: '   ' });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_MECHANISM'] });
  });

  it('when an unclear mechanism tries to become a criterion, should report CRITERION_FORBIDDEN', () => {
    // given: a ticket whose mechanism is not reproducible and still promotes a criterion
    // when: validateRetroTicket is called
    // then: it reports CRITERION_FORBIDDEN
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'reproducible-unclear',
      layer: 'design',
      promotesCriterion: true
    });
    expect(result).toEqual({ ok: false, errors: ['CRITERION_FORBIDDEN'] });
  });

  it('when a clear mechanism claims an unresolved layer, should report UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM', () => {
    // given: a ticket whose mechanism is clear but whose attribution is unresolved
    // when: validateRetroTicket is called
    // then: it reports UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'clear',
      layer: 'unresolved'
    });
    expect(result).toEqual({
      ok: false,
      errors: ['UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM']
    });
  });

  it('when the signature is missing, should report MISSING_SIGNATURE', () => {
    // given: a ticket with no signature key
    // when: validateRetroTicket is called
    // then: it reports MISSING_SIGNATURE
    const unsigned: Record<string, unknown> = { ...validTicket };
    delete unsigned.signature;
    expect(validateRetroTicket(unsigned)).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });

  it('when the signature carries a blank verbatim choice, should report EMPTY_VERBATIM_CHOICE', () => {
    // given: a signature whose verbatim choice is blank after trim
    // when: validateRetroTicket is called
    // then: it reports EMPTY_VERBATIM_CHOICE
    const result = validateRetroTicket({
      ...validTicket,
      signature: { ...validTicket.signature, verbatimChoice: '  ' }
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_VERBATIM_CHOICE'] });
  });

  it('when an unrecognised clarity still promotes a criterion, should report CRITERION_FORBIDDEN', () => {
    // given: a ticket whose clarity is outside the three known values and promotes a criterion
    // when: validateRetroTicket is called
    // then: the unknown clarity is coerced to not-reproducible, so it reports CRITERION_FORBIDDEN
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'bogus',
      promotesCriterion: true
    });
    expect(result).toEqual({ ok: false, errors: ['CRITERION_FORBIDDEN'] });
  });

  it('when an unrecognised layer meets a clear mechanism, should report UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM', () => {
    // given: a ticket whose layer is outside the known values and whose mechanism is clear
    // when: validateRetroTicket is called
    // then: the unknown layer is coerced to unresolved, so it reports the unresolved-layer error
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'clear',
      layer: 'bogus'
    });
    expect(result).toEqual({
      ok: false,
      errors: ['UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM']
    });
  });

  it('when a valid ticket is accepted, should return every field trimmed', () => {
    // given: a ticket whose text fields carry surrounding whitespace
    // when: validateRetroTicket is called
    // then: the accepted value carries every field, trimmed
    expect(
      validateRetroTicket({
        ...validTicket,
        observedAt: '  observed  ',
        mechanism: '  the gate read the wrong project root  ',
        proposal: '  pin the project root before the gate  '
      })
    ).toEqual({
      ok: true,
      value: {
        rid: 'rid-512',
        observedAt: 'observed',
        mechanism: 'the gate read the wrong project root',
        clarity: 'clear',
        layer: 'execution',
        evidenceRefs: ['gate:verify-pipeline'],
        proposal: 'pin the project root before the gate',
        signature: {
          decidedBy: 'SquabbyZ',
          decidedAt: '2026-11-29T00:00:00Z',
          verbatimChoice: 'yes, pin the project root'
        },
        promotesCriterion: true
      }
    });
  });

  it('when a ticket is accepted with each known clarity, should preserve it', () => {
    // given: accepted tickets across the three known clarity values
    // when: validateRetroTicket is called with each
    // then: each accepted value keeps its clarity
    const cases = [
      { clarity: 'clear', layer: 'execution', promotesCriterion: true },
      { clarity: 'reproducible-unclear', layer: 'design', promotesCriterion: false },
      { clarity: 'not-reproducible', layer: 'criterion', promotesCriterion: false }
    ] as const;
    for (const clarityCase of cases) {
      const result = validateRetroTicket({ ...validTicket, ...clarityCase });
      expect(result.ok && result.value.clarity).toBe(clarityCase.clarity);
    }
  });

  it('when the clarity is unrecognised and does not promote, should coerce it to not-reproducible', () => {
    // given: a ticket whose clarity is outside the known values and does not promote
    // when: validateRetroTicket is called
    // then: the unknown clarity is coerced to the conservative not-reproducible
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'bogus',
      layer: 'execution',
      promotesCriterion: false
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.clarity).toBe('not-reproducible');
  });

  it('when a ticket is accepted with each resolved layer, should preserve it', () => {
    // given: accepted tickets across the three resolved attribution layers
    // when: validateRetroTicket is called with each
    // then: each accepted value keeps its layer
    for (const layer of ['criterion', 'execution', 'design'] as const) {
      const result = validateRetroTicket({ ...validTicket, layer });
      expect(result.ok && result.value.layer).toBe(layer);
    }
  });

  it('when promotesCriterion is not the boolean true, should treat it as false', () => {
    // given: a ticket with an unclear mechanism and a truthy non-boolean promote flag
    // when: validateRetroTicket is called
    // then: the flag is coerced to false, so the ticket is accepted
    const result = validateRetroTicket({
      ...validTicket,
      clarity: 'reproducible-unclear',
      layer: 'design',
      promotesCriterion: 'yes'
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.promotesCriterion).toBe(false);
  });

  it('when the rid is blank, should report MISSING_RID', () => {
    // given: a ticket whose rid is empty
    // when: validateRetroTicket is called
    // then: it reports MISSING_RID
    expect(validateRetroTicket({ ...validTicket, rid: '' })).toEqual({
      ok: false,
      errors: ['MISSING_RID']
    });
  });

  it('when a text field is not a string, should treat it as empty instead of throwing', () => {
    // given: a ticket whose rid and mechanism are numbers
    // when: validateRetroTicket is called
    // then: each is treated as empty, with no throw
    expect(validateRetroTicket({ ...validTicket, rid: 42, mechanism: 42 })).toEqual({
      ok: false,
      errors: ['MISSING_RID', 'EMPTY_MECHANISM']
    });
  });

  it('when the input is not a record, should refuse it with its structural errors', () => {
    // given: null, an array, a string and a number as ticket inputs
    // when: validateRetroTicket is called with each
    // then: each is refused with the same structural errors and none throws
    const expected = {
      ok: false,
      errors: ['MISSING_RID', 'EMPTY_MECHANISM', 'MISSING_SIGNATURE']
    };
    for (const input of [null, [], 'x', 42]) {
      expect(validateRetroTicket(input)).toEqual(expected);
    }
  });

  it('when only the decider is blank, should report MISSING_SIGNATURE', () => {
    // given: a signature whose decider is blank but whose decidedAt is set
    // when: validateRetroTicket is called
    // then: it reports MISSING_SIGNATURE
    expect(
      validateRetroTicket({
        ...validTicket,
        signature: { decidedBy: '', decidedAt: '2026-11-29T00:00:00Z', verbatimChoice: 'ok' }
      })
    ).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });

  it('when only the decision time is blank, should report MISSING_SIGNATURE', () => {
    // given: a signature whose decidedAt is blank but whose decider is set
    // when: validateRetroTicket is called
    // then: it reports MISSING_SIGNATURE
    expect(
      validateRetroTicket({
        ...validTicket,
        signature: { decidedBy: 'SquabbyZ', decidedAt: '', verbatimChoice: 'ok' }
      })
    ).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });

  it('when several fields are invalid, should report every error in order', () => {
    // given: a ticket with a blank mechanism and no signature at all
    // when: validateRetroTicket is called
    // then: both errors are named, not only the first
    const unsigned: Record<string, unknown> = { ...validTicket, mechanism: '   ' };
    delete unsigned.signature;
    expect(validateRetroTicket(unsigned)).toEqual({
      ok: false,
      errors: ['EMPTY_MECHANISM', 'MISSING_SIGNATURE']
    });
  });

  it('when evidenceRefs is not an array, should accept the ticket with no references', () => {
    // given: a ticket whose evidenceRefs is a string rather than an array
    // when: validateRetroTicket is called
    // then: the accepted value carries an empty reference list
    const result = validateRetroTicket({ ...validTicket, evidenceRefs: 'not-an-array' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.evidenceRefs).toEqual([]);
  });

  it('when evidenceRefs mixes types, should keep only the strings in order', () => {
    // given: an evidence list mixing strings, a number, null and an object
    // when: validateRetroTicket is called
    // then: only the string references survive
    const result = validateRetroTicket({
      ...validTicket,
      evidenceRefs: ['a', 42, null, { x: 1 }, 'b']
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.evidenceRefs).toEqual(['a', 'b']);
  });
});
