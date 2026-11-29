// tests/unit/services/control/criterion-promotion.test.ts
//
// Unit tests for the criterion promotion gate: a pure decision that refuses to
// promote a candidate criterion unless at least two distinct supporting tickets
// are clear, layer-matched and replayed, and a human signature carries their
// choice verbatim. The module has no fs, clock, env or network boundary and
// prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: each unmet condition yields its documented error code
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { Criterion } from '~/src/services/control/criterion.js';
import {
  evaluatePromotion,
  type PromotionTicketFact
} from '~/src/services/control/criterion-promotion.js';
import type { HumanSignature } from '~/src/services/control/retro-ticket.js';

declareDimensions(
  'tests/unit/services/control/criterion-promotion.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const candidate: Criterion = {
  id: 'crit-1',
  statement: 'pin the project root before the gate',
  layer: 'method',
  status: 'candidate',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-512', 'rid-513'],
  promotedAt: null,
  signature: null
};

const tickets: readonly PromotionTicketFact[] = [
  { rid: 'rid-512', layer: 'criterion', clearer: true },
  { rid: 'rid-513', layer: 'criterion', clearer: true }
];

const signature: HumanSignature = {
  decidedBy: 'SquabbyZ',
  decidedAt: '2026-11-29T00:00:00Z',
  verbatimChoice: 'approve, promote it'
};

describe('Scenario: behavior — evaluatePromotion', () => {
  it('when two distinct clearer tickets replay and a human signs, should promote the criterion', () => {
    // given: a candidate supported by two distinct clearer method-layer tickets, one firing
    // when: evaluatePromotion is called
    // then: the criterion becomes active with the signature's decision time
    const result = evaluatePromotion({
      criterion: candidate,
      tickets,
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.status).toBe('active');
      expect(result.value.promotedAt).toBe(signature.decidedAt);
      expect(result.value.signature).toEqual(signature);
    }
    expect(candidate.status).toBe('candidate');
  });

  it('when only one ticket supports the criterion, should report NOT_ENOUGH_SUPPORT', () => {
    // given: a criterion backed by a single ticket that otherwise qualifies
    // when: evaluatePromotion is called
    // then: it reports NOT_ENOUGH_SUPPORT
    const result = evaluatePromotion({
      criterion: { ...candidate, supportingTickets: ['rid-512'] },
      tickets,
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['NOT_ENOUGH_SUPPORT'] });
  });

  it('when the same ticket is counted twice, should report DUPLICATE_SUPPORT not collapse it', () => {
    // given: a criterion whose supporting tickets repeat one rid
    // when: evaluatePromotion is called
    // then: it reports NOT_ENOUGH_SUPPORT and DUPLICATE_SUPPORT rather than de-duplicating
    const result = evaluatePromotion({
      criterion: { ...candidate, supportingTickets: ['rid-512', 'rid-512'] },
      tickets,
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['NOT_ENOUGH_SUPPORT', 'DUPLICATE_SUPPORT'] });
  });

  it('when an unresolved ticket supports a method criterion, should report LAYER_MISMATCH', () => {
    // given: a method criterion supported by one criterion-layer and one unresolved ticket
    // when: evaluatePromotion is called
    // then: it reports LAYER_MISMATCH because unresolved never qualifies
    const result = evaluatePromotion({
      criterion: candidate,
      tickets: [
        { rid: 'rid-512', layer: 'criterion', clearer: true },
        { rid: 'rid-513', layer: 'unresolved', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['LAYER_MISMATCH'] });
  });

  it('when a supporting ticket is not clearer, should report MECHANISM_NOT_CLEAR', () => {
    // given: a method criterion whose second supporting ticket has an unclear mechanism
    // when: evaluatePromotion is called
    // then: it reports MECHANISM_NOT_CLEAR, not LAYER_MISMATCH — the layer still matches
    const result = evaluatePromotion({
      criterion: candidate,
      tickets: [
        { rid: 'rid-512', layer: 'criterion', clearer: true },
        { rid: 'rid-513', layer: 'criterion', clearer: false }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['MECHANISM_NOT_CLEAR'] });
  });

  it('when a clearer ticket sits on the wrong layer, should still report LAYER_MISMATCH', () => {
    // given: a method criterion supported by one criterion-layer and one execution-layer clearer ticket
    // when: evaluatePromotion is called
    // then: it reports LAYER_MISMATCH, so the layer rule survives the clarity split
    const result = evaluatePromotion({
      criterion: candidate,
      tickets: [
        { rid: 'rid-512', layer: 'criterion', clearer: true },
        { rid: 'rid-513', layer: 'execution', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['LAYER_MISMATCH'] });
  });

  it('when replay catches no supporting ticket, should report NO_REPLAY_PROOF', () => {
    // given: two qualifying tickets and an empty replay result
    // when: evaluatePromotion is called
    // then: it reports NO_REPLAY_PROOF
    const result = evaluatePromotion({ criterion: candidate, tickets, wouldFireOn: [], signature });
    expect(result).toEqual({ ok: false, errors: ['NO_REPLAY_PROOF'] });
  });

  it('when the signature carries a blank verbatim choice, should report EMPTY_VERBATIM_CHOICE', () => {
    // given: a signature whose verbatim choice is blank after trim
    // when: evaluatePromotion is called
    // then: it reports EMPTY_VERBATIM_CHOICE
    const result = evaluatePromotion({
      criterion: candidate,
      tickets,
      wouldFireOn: ['rid-512'],
      signature: { ...signature, verbatimChoice: '  ' }
    });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_VERBATIM_CHOICE'] });
  });
});
