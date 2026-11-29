// tests/unit/services/control/criterion-replay.test.ts
//
// Unit tests for the criterion replay engine: a pure, deterministic replay of a
// criterion's gate-failure predicate over historical facts. It reports "not
// measured" for an empty fact set rather than an empty hit list, so a caller can
// tell "no data" apart from "no match". The module has no fs, clock, env or
// network boundary and prints nothing, so only the behavior dimension applies.
//
// Dimensions covered:
//   - behavior: measured flag, outcome/gate filtering and the fired rid list
// Dimensions omitted:
//   - render: the returned value IS the behavior; there is no separate
//     serialized output surface to assert.
//   - integration: the module is pure — no boundary to mock.
//   - a11y: no human-visible text or exit code.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { Criterion } from '~/src/services/control/criterion.js';
import { replayCriterion, type ReplayFact } from '~/src/services/control/criterion-replay.js';

declareDimensions(
  'tests/unit/services/control/criterion-replay.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the returned value is the behavior; no separate output surface' },
    { dim: 'integration', reason: 'pure module: no fs/clock/env/network boundary to mock' },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

const criterion: Criterion = {
  id: 'crit-1',
  statement: 'pin the project root before the gate',
  layer: 'method',
  status: 'active',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-1', 'rid-2'],
  promotedAt: '2026-11-29T00:00:00Z',
  signature: null
};

function fail(rid: string, gateId = 'verify-pipeline'): ReplayFact {
  return { rid, gateId, outcome: 'fail' };
}

describe('Scenario: behavior — replayCriterion', () => {
  it('when one rid fails the same gate twice, should report measured and fire on it', () => {
    // given: two failures for the same gate on rid-1 and a predicate of count 2
    // when: replayCriterion is called
    // then: the replay is measured and rid-1 fires
    const result = replayCriterion(criterion, [fail('rid-1'), fail('rid-1')]);
    expect(result).toEqual({ measured: true, firedOn: ['rid-1'] });
  });

  it('when only one failure is recorded, should report measured with no hit', () => {
    // given: a single failure for the predicate gate and a predicate of count 2
    // when: replayCriterion is called
    // then: the replay is measured but nothing fires
    const result = replayCriterion(criterion, [fail('rid-1')]);
    expect(result).toEqual({ measured: true, firedOn: [] });
  });

  it('when the failures belong to a different gate, should not fire', () => {
    // given: two failures on rid-1 for a gate other than the predicate's
    // when: replayCriterion is called
    // then: the replay is measured but no rid fires
    const result = replayCriterion(criterion, [fail('rid-1', 'lint'), fail('rid-1', 'lint')]);
    expect(result).toEqual({ measured: true, firedOn: [] });
  });

  it('when every fact passes, should not count them as failures', () => {
    // given: two passing outcomes for the predicate gate on rid-1
    // when: replayCriterion is called
    // then: the replay is measured but no rid fires
    const passing: ReplayFact[] = [
      { rid: 'rid-1', gateId: 'verify-pipeline', outcome: 'pass' },
      { rid: 'rid-1', gateId: 'verify-pipeline', outcome: 'not-run' }
    ];
    const result = replayCriterion(criterion, passing);
    expect(result).toEqual({ measured: true, firedOn: [] });
  });

  it('when facts list the firing rids out of order, should sort them ascending', () => {
    // given: rid-2 and rid-1 each fail the predicate gate twice, rid-2 first
    // when: replayCriterion is called
    // then: firedOn is sorted ascending by rid
    const result = replayCriterion(criterion, [
      fail('rid-2'),
      fail('rid-2'),
      fail('rid-1'),
      fail('rid-1')
    ]);
    expect(result).toEqual({ measured: true, firedOn: ['rid-1', 'rid-2'] });
  });

  it('when there are no facts, should report not measured rather than no hit', () => {
    // given: an empty fact set
    // when: replayCriterion is called
    // then: the replay is explicitly not measured and nothing fires
    const result = replayCriterion(criterion, []);
    expect(result).toEqual({ measured: false, firedOn: [] });
  });
});
