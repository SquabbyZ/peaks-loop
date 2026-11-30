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

  it('when an implementation criterion meets an execution or design clearer, should return it as suspect', () => {
    // given: an active implementation criterion and, in turn, an execution and a design clearer
    // when: downgradeOnCounterexample runs on each
    // then: both tickets downgrade it and the input stays active
    const original = criterion('c-2', 'active', 'implementation');
    const execution = downgradeOnCounterexample(original, {
      rid: 'rid-7',
      layer: 'execution',
      clearer: true
    });
    const design = downgradeOnCounterexample(original, {
      rid: 'rid-8',
      layer: 'design',
      clearer: true
    });
    expect(execution).toMatchObject({ id: 'c-2', status: 'suspect' });
    expect(design).toMatchObject({ id: 'c-2', status: 'suspect' });
    expect(original.status).toBe('active');
  });

  it('when an implementation criterion meets a criterion-layer clearer, should leave it unchanged', () => {
    // given: an active implementation criterion and a clearer criterion-layer ticket
    // when: downgradeOnCounterexample runs
    // then: the ticket explains a method criterion, not this one, so the criterion is unchanged
    const original = criterion('c-2', 'active', 'implementation');
    const result = downgradeOnCounterexample(original, {
      rid: 'rid-9',
      layer: 'criterion',
      clearer: true
    });
    expect(result).toBe(original);
  });

  it('when the ticket attribution is unresolved, should leave the criterion unchanged', () => {
    // given: a method criterion and an unresolved clearer ticket
    // when: downgradeOnCounterexample runs
    // then: an unresolved attribution explains neither layer, so the criterion is unchanged
    const original = criterion('c-1', 'active');
    const result = downgradeOnCounterexample(original, {
      rid: 'rid-11',
      layer: 'unresolved',
      clearer: true
    });
    expect(result).toBe(original);
  });
});

describe('Scenario: behavior — the selection order and cap', () => {
  it('when several criteria share a rank, should order them by id ascending', () => {
    // given: three active criteria supplied out of id order
    // when: selectCriteriaForDecision runs
    // then: the ids come back ascending
    const criteria = [
      criterion('c-9', 'active'),
      criterion('c-2', 'active'),
      criterion('c-5', 'active')
    ];
    const result = selectCriteriaForDecision({ criteria });
    expect(result.map((item) => item.id)).toEqual(['c-2', 'c-5', 'c-9']);
  });

  it('when two suspects and two actives are mixed, should serve both suspects first', () => {
    // given: actives and suspects interleaved out of order
    // when: selectCriteriaForDecision runs with a limit of four
    // then: the suspects come first in id order, then the actives in id order
    const criteria = [
      criterion('c-4', 'active'),
      criterion('c-8', 'suspect'),
      criterion('c-1', 'active'),
      criterion('c-3', 'suspect')
    ];
    const result = selectCriteriaForDecision({ criteria, limit: 4 });
    expect(result.map((item) => item.id)).toEqual(['c-3', 'c-8', 'c-1', 'c-4']);
  });

  it('when the caller supplies a limit, should cap to that many criteria', () => {
    // given: four active criteria and an explicit limit of two
    // when: selectCriteriaForDecision runs
    // then: only the first two by id come back
    const criteria = ['c-1', 'c-2', 'c-3', 'c-4'].map((id) => criterion(id, 'active'));
    const result = selectCriteriaForDecision({ criteria, limit: 2 });
    expect(result.map((item) => item.id)).toEqual(['c-1', 'c-2']);
  });

  it('when the caller supplies a limit of zero, should return no criteria', () => {
    // given: three active criteria and an explicit limit of zero
    // when: selectCriteriaForDecision runs
    // then: the cap is taken literally and nothing is returned
    const criteria = ['c-1', 'c-2', 'c-3'].map((id) => criterion(id, 'active'));
    expect(selectCriteriaForDecision({ criteria, limit: 0 })).toEqual([]);
  });

  it('when two criteria carry the same id, should keep their supplied order', () => {
    // given: two active criteria that share an id but not a statement
    // when: selectCriteriaForDecision runs
    // then: the stable sort keeps the supplied order
    const first: Criterion = { ...criterion('c-1', 'active'), statement: 'first' };
    const second: Criterion = { ...criterion('c-1', 'active'), statement: 'second' };
    const result = selectCriteriaForDecision({ criteria: [first, second] });
    expect(result.map((item) => item.statement)).toEqual(['first', 'second']);
  });
});
