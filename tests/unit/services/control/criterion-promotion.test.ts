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

  it('when an implementation criterion is supported by execution and design tickets, should promote it', () => {
    // given: an implementation criterion whose two clearer tickets sit on implementation layers
    // when: evaluatePromotion is called
    // then: both layers qualify and the criterion becomes active
    const result = evaluatePromotion({
      criterion: { ...candidate, layer: 'implementation' },
      tickets: [
        { rid: 'rid-512', layer: 'execution', clearer: true },
        { rid: 'rid-513', layer: 'design', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.status).toBe('active');
  });

  it('when an implementation criterion is supported by a criterion-layer ticket, should report LAYER_MISMATCH', () => {
    // given: an implementation criterion supported by one criterion-layer and one execution-layer clearer ticket
    // when: evaluatePromotion is called with replay on one of them
    // then: it reports LAYER_MISMATCH, so a criterion-layer ticket cannot support an implementation criterion
    const result = evaluatePromotion({
      criterion: { ...candidate, layer: 'implementation' },
      tickets: [
        { rid: 'rid-512', layer: 'criterion', clearer: true },
        { rid: 'rid-513', layer: 'execution', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['LAYER_MISMATCH'] });
  });

  it('when a supporting rid names no ticket, should report TICKET_MISSING alone', () => {
    // given: a supporting rid with no matching ticket fact
    // when: evaluatePromotion is called
    // then: it reports TICKET_MISSING without also calling the mechanism unclear
    const result = evaluatePromotion({
      criterion: { ...candidate, supportingTickets: ['rid-512', 'rid-999'] },
      tickets,
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['TICKET_MISSING'] });
  });

  it('when an unclear ticket also sits on the wrong layer, should report both refusals', () => {
    // given: a method criterion with one unclear criterion-layer ticket and one execution-layer ticket
    // when: evaluatePromotion is called
    // then: MECHANISM_NOT_CLEAR and LAYER_MISMATCH are both reported
    const result = evaluatePromotion({
      criterion: candidate,
      tickets: [
        { rid: 'rid-512', layer: 'criterion', clearer: false },
        { rid: 'rid-513', layer: 'execution', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['MECHANISM_NOT_CLEAR', 'LAYER_MISMATCH'] });
  });

  it('when a supporting rid is padded, should trim it before matching a ticket', () => {
    // given: supporting rids padded with surrounding whitespace
    // when: evaluatePromotion is called
    // then: the trimmed rids match the ticket facts and the criterion is promoted
    const result = evaluatePromotion({
      criterion: { ...candidate, supportingTickets: [' rid-512 ', 'rid-513 '] },
      tickets,
      wouldFireOn: [' rid-512 '],
      signature
    });
    expect(result.ok).toBe(true);
  });

  it('when a stored ticket rid is padded, should trim it before matching', () => {
    // given: ticket facts whose rids carry surrounding whitespace
    // when: evaluatePromotion is called
    // then: the trimmed ticket rids match the supporting rids
    const result = evaluatePromotion({
      criterion: candidate,
      tickets: [
        { rid: ' rid-512 ', layer: 'criterion', clearer: true },
        { rid: ' rid-513 ', layer: 'criterion', clearer: true }
      ],
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result.ok).toBe(true);
  });

  it('when a blank supporting rid is listed, should filter it and report NOT_ENOUGH_SUPPORT', () => {
    // given: one real supporting rid and one blank entry
    // when: evaluatePromotion is called
    // then: the blank is filtered out and only NOT_ENOUGH_SUPPORT is reported
    const result = evaluatePromotion({
      criterion: { ...candidate, supportingTickets: ['rid-512', '   '] },
      tickets,
      wouldFireOn: ['rid-512'],
      signature
    });
    expect(result).toEqual({ ok: false, errors: ['NOT_ENOUGH_SUPPORT'] });
  });

  it('when the signature input is null, should report MISSING_SIGNATURE', () => {
    // given: a null signature where the signature object is expected
    // when: evaluatePromotion is called
    // then: no field can be read, so it reports MISSING_SIGNATURE alone
    const result = evaluatePromotion({
      criterion: candidate,
      tickets,
      wouldFireOn: ['rid-512'],
      signature: null as unknown as HumanSignature
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });

  it('when the signature input is a string or an array, should report MISSING_SIGNATURE', () => {
    // given: a string and an array where the signature object is expected
    // when: evaluatePromotion is called with each
    // then: neither is a record, so both report MISSING_SIGNATURE alone
    const base = { criterion: candidate, tickets, wouldFireOn: ['rid-512'] };
    expect(
      evaluatePromotion({ ...base, signature: 'approve' as unknown as HumanSignature })
    ).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
    expect(evaluatePromotion({ ...base, signature: [] as unknown as HumanSignature })).toEqual({
      ok: false,
      errors: ['MISSING_SIGNATURE']
    });
  });

  it('when decidedBy is not a string, should treat it as blank and report MISSING_SIGNATURE', () => {
    // given: a signature whose decidedBy is a number
    // when: evaluatePromotion is called
    // then: only string fields count, so MISSING_SIGNATURE is reported alone
    const result = evaluatePromotion({
      criterion: candidate,
      tickets,
      wouldFireOn: ['rid-512'],
      signature: { ...signature, decidedBy: 42 as unknown as string }
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });

  it('when only decidedAt is blank, should still report MISSING_SIGNATURE', () => {
    // given: a signature with a named decider but no decision time
    // when: evaluatePromotion is called
    // then: either blank field suffices for MISSING_SIGNATURE
    const result = evaluatePromotion({
      criterion: candidate,
      tickets,
      wouldFireOn: ['rid-512'],
      signature: { ...signature, decidedAt: '  ' }
    });
    expect(result).toEqual({ ok: false, errors: ['MISSING_SIGNATURE'] });
  });
});
