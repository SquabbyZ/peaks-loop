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
});
