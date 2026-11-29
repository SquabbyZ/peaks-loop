// tests/unit/services/control/criterion-retrieval.test.ts
//
// Unit tests for the decision-time criterion retrieval path: only an approved
// criterion reaches a decision, a suspect one is served first (R3-2), the result
// is capped, and a counterexample only downranks the layer it actually explains.
// The module has no fs, clock, env or network boundary and prints nothing, so
// only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: selection order/cap/exclusion and the counterexample downgrade
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: pure module — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { Criterion, CriterionStatus } from '~/src/services/control/criterion.js';
import type { PromotionTicketFact } from '~/src/services/control/criterion-promotion.js';
import {
  downgradeOnCounterexample,
  selectCriteriaForDecision
} from '~/src/services/control/criterion-retrieval.js';

declareDimensions(
  'tests/unit/services/control/criterion-retrieval.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

function criterion(
  id: string,
  status: CriterionStatus,
  layer: Criterion['layer'] = 'method'
): Criterion {
  return {
    id,
    statement: `statement for ${id}`,
    layer,
    status,
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: ['rid-1', 'rid-2'],
    promotedAt: null,
    signature: null
  };
}

describe('Scenario: behavior — selectCriteriaForDecision', () => {
  it('when a suspect and an active criterion are both eligible, should serve the suspect first', () => {
    // given: an active criterion with a lower id and a suspect criterion with a higher id
    // when: selectCriteriaForDecision runs
    // then: the suspect criterion comes first despite the id ordering
    const result = selectCriteriaForDecision({
      criteria: [criterion('c-1', 'active'), criterion('c-9', 'suspect')]
    });
    expect(result.map((item) => item.id)).toEqual(['c-9', 'c-1']);
  });

  it('when candidate and retired criteria are supplied, should never return them', () => {
    // given: a candidate, a retired and an active criterion
    // when: selectCriteriaForDecision runs
    // then: only the active criterion is returned
    const result = selectCriteriaForDecision({
      criteria: [
        criterion('c-1', 'candidate'),
        criterion('c-2', 'retired'),
        criterion('c-3', 'active')
      ]
    });
    expect(result.map((item) => item.id)).toEqual(['c-3']);
  });

  it('when five eligible criteria are supplied without a limit, should return exactly three', () => {
    // given: five active criteria
    // when: selectCriteriaForDecision runs with no limit
    // then: the first three by id are returned
    const criteria = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5'].map((id) => criterion(id, 'active'));
    const result = selectCriteriaForDecision({ criteria });
    expect(result.map((item) => item.id)).toEqual(['c-1', 'c-2', 'c-3']);
  });
});

describe('Scenario: behavior — downgradeOnCounterexample', () => {
  it('when a clearer ticket matches the criterion layer, should return it as suspect without mutating the input', () => {
    // given: an active method criterion and a clearer criterion-layer ticket
    // when: downgradeOnCounterexample runs
    // then: the result is suspect and the input criterion is still active
    const original = criterion('c-1', 'active');
    const ticket: PromotionTicketFact = { rid: 'rid-9', layer: 'criterion', clearer: true };
    const result = downgradeOnCounterexample(original, ticket);
    expect(result).toMatchObject({ id: 'c-1', status: 'suspect' });
    expect(original.status).toBe('active');
  });

  it('when the ticket does not qualify, should leave the criterion unchanged', () => {
    // given: a method criterion, an execution-layer ticket and a non-clearer criterion-layer ticket
    // when: downgradeOnCounterexample runs on each
    // then: neither ticket downgrades it and the input stays active
    const original = criterion('c-1', 'active');
    const wrongLayer = downgradeOnCounterexample(original, {
      rid: 'rid-9',
      layer: 'execution',
      clearer: true
    });
    const notClearer = downgradeOnCounterexample(original, {
      rid: 'rid-10',
      layer: 'criterion',
      clearer: false
    });
    expect(wrongLayer).toBe(original);
    expect(notClearer).toBe(original);
    expect(original.status).toBe('active');
  });
});
