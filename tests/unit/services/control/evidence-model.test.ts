// tests/unit/services/control/evidence-model.test.ts
//
// Unit tests for the control evidence model: a pure projection that joins
// dispatch facts and gate facts by slice rid into one read-only evidence row per
// rid. The module has no fs, clock, env or network boundary and prints nothing,
// so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: each rid's dispatch count, gate tally and first failure
// Dimensions omitted:
//   - render: the returned rows ARE the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  deriveRidEvidence,
  type DispatchFact,
  type GateFact
} from '~/src/services/control/evidence-model.js';

declareDimensions(
  'tests/unit/services/control/evidence-model.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned rows are the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const dispatches: readonly DispatchFact[] = [
  { sliceRid: 'rid-1', createdAt: '2026-11-29T00:00:00.000Z', totalTokens: 10 },
  { sliceRid: 'rid-1', createdAt: '2026-11-29T00:10:00.000Z', totalTokens: 20 }
];

const gates: readonly GateFact[] = [
  { sliceRid: 'rid-1', at: '2026-11-29T00:05:00.000Z', outcome: 'pass', gateId: 'g1' },
  { sliceRid: 'rid-1', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g2' },
  { sliceRid: 'rid-1', at: '2026-11-29T00:21:00.000Z', outcome: 'not-run', gateId: 'g3' }
];

describe('Scenario: behavior — deriveRidEvidence', () => {
  it('when a rid has dispatches and gates, should count only pass and fail and locate the first failure', () => {
    // given: one rid with two dispatches and three gates (pass, fail, not-run)
    // when: deriveRidEvidence is called
    // then: it yields one row whose totals ignore not-run and whose failure fields point at the fail
    const rows = deriveRidEvidence(dispatches, gates);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      rid: 'rid-1',
      dispatchCount: 2,
      firstDispatchAt: '2026-11-29T00:00:00.000Z',
      lastDispatchAt: '2026-11-29T00:10:00.000Z',
      gatePass: 1,
      gateFail: 1,
      firstFailureAt: '2026-11-29T00:20:00.000Z',
      firstFailureGateId: 'g2',
      tokensBeforeFailure: 30
    });
  });

  it('when a rid has dispatches but no gates, should keep the row with null failure fields', () => {
    // given: a rid that only has one dispatch fact
    // when: deriveRidEvidence is called with no gate facts
    // then: the row exists with zero gate tallies and null failure fields
    const rows = deriveRidEvidence(
      [{ sliceRid: 'rid-2', createdAt: '2026-11-29T00:00:00.000Z', totalTokens: 5 }],
      []
    );

    expect(rows[0]).toMatchObject({
      rid: 'rid-2',
      dispatchCount: 1,
      gatePass: 0,
      gateFail: 0,
      firstFailureAt: null,
      firstFailureGateId: null,
      tokensBeforeFailure: null
    });
  });

  it('when several rids are present, should sort the rows by rid', () => {
    // given: gate facts for rid-b and rid-a in that order
    // when: deriveRidEvidence is called
    // then: the rows come back as rid-a then rid-b
    const rows = deriveRidEvidence(
      [],
      [
        { sliceRid: 'rid-b', at: '2026-11-29T00:00:00.000Z', outcome: 'pass', gateId: 'g' },
        { sliceRid: 'rid-a', at: '2026-11-29T00:00:00.000Z', outcome: 'pass', gateId: 'g' }
      ]
    );

    expect(rows.map((r) => r.rid)).toEqual(['rid-a', 'rid-b']);
  });
});
