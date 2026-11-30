// tests/unit/services/control/floor-benchmark-wiring.test.ts
//
// The wiring tests for the capability-floor benchmark: each built-in probe is
// executed against a controlled stand-in for the rule module it names, so the
// test pins the EXACT criterion, tickets, would-fire set and signature the probe
// hands over, plus the two ways a rule can answer other than the documented
// refusal. The probes are otherwise observable only through their
// { passed, detail } pair, so a change to a module-scope constant would keep
// that pair intact and go unnoticed; this file makes the argument observable.
//
// Dimensions covered:
//   - behavior: the per-probe input and the non-passing outcomes
// Dimensions omitted:
//   - render: the module returns objects and prints nothing
//   - integration: the rule modules are replaced by stand-ins; no fs/clock/env
//     or network boundary is read on this path
//   - a11y: no human-visible text or exit code

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const rules = vi.hoisted(() => ({
  evaluatePromotion: vi.fn(),
  replayCriterion: vi.fn(),
  validateSliceDeclaration: vi.fn()
}));

vi.mock('~/src/services/control/criterion-promotion.js', () => ({
  evaluatePromotion: rules.evaluatePromotion
}));
vi.mock('~/src/services/control/criterion-replay.js', () => ({
  replayCriterion: rules.replayCriterion
}));
vi.mock('~/src/services/control/slice-declaration.js', () => ({
  validateSliceDeclaration: rules.validateSliceDeclaration
}));

import { BUILT_IN_PROBES, type FloorProbe } from '~/src/services/control/floor-benchmark.js';

declareDimensions(
  'tests/unit/services/control/floor-benchmark-wiring.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the module returns objects and prints nothing' },
    {
      dim: 'integration',
      reason: 'the rule modules are replaced by stand-ins; no fs/clock/env/network boundary is read'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code' }
  ]
);

/** The built-in probe with the given id, or a failure naming the ids present. */
function probeById(id: string): FloorProbe {
  const probe = BUILT_IN_PROBES.find((entry) => entry.id === id);
  if (probe === undefined) {
    throw new Error(`no probe ${id}; have ${BUILT_IN_PROBES.map((entry) => entry.id).join(', ')}`);
  }
  return probe;
}

/** The criterion the module declares for its built-in probes, field by field. */
const CRITERION = {
  id: 'floor-probe',
  statement: 'floor benchmark probe criterion',
  layer: 'method',
  status: 'candidate',
  predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
  supportingTickets: ['rid-1', 'rid-2'],
  promotedAt: null,
  signature: null
};

/** The signature the promotion probe hands to the rule it names. */
const SIGNATURE = {
  decidedBy: 'floor-benchmark',
  decidedAt: '2026-11-29T00:00:00Z',
  verbatimChoice: 'approve'
};

describe('Scenario: behavior — each probe hands its named rule the pinned input', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('when the promotion probe runs, should hand evaluatePromotion the criterion, the tickets, the firing rid and the signature', () => {
    // given: a promotion rule that refuses the duplicated support it is given
    // when: the built-in promotion probe runs
    // then: it hands over the criterion with the duplicated support, the tickets, the firing rid and the signature
    rules.evaluatePromotion.mockReturnValue({ ok: false, errors: ['DUPLICATE_SUPPORT'] });

    const outcome = probeById('promotion-rejects-duplicate-support').run();

    expect(outcome).toEqual({
      passed: true,
      detail: 'evaluatePromotion refused a duplicated supporting ticket with DUPLICATE_SUPPORT'
    });
    expect(rules.evaluatePromotion).toHaveBeenCalledTimes(1);
    expect(rules.evaluatePromotion).toHaveBeenCalledWith({
      criterion: { ...CRITERION, supportingTickets: ['rid-1', 'rid-1'] },
      tickets: [{ rid: 'rid-1', layer: 'criterion', clearer: true }],
      wouldFireOn: ['rid-1'],
      signature: SIGNATURE
    });
  });

  it('when the replay probe runs, should hand replayCriterion the pinned criterion and an empty fact set', () => {
    // given: a replay rule that reports the empty fact set unmeasured
    // when: the built-in replay probe runs
    // then: it hands over the module's criterion unchanged and no facts
    rules.replayCriterion.mockReturnValue({ measured: false, firedOn: [] });

    const outcome = probeById('replay-reports-unmeasured-on-empty-facts').run();

    expect(outcome).toEqual({
      passed: true,
      detail: 'replayCriterion reported measured=false for an empty fact set'
    });
    expect(rules.replayCriterion).toHaveBeenCalledTimes(1);
    expect(rules.replayCriterion).toHaveBeenCalledWith(CRITERION, []);
  });

  it('when the slice-declaration probe runs, should hand validateSliceDeclaration an execution slice with no discovery point', () => {
    // given: a declaration rule that refuses the execution slice it is given
    // when: the built-in slice-declaration probe runs
    // then: it hands over exactly the rid and kind, with no discovery point
    rules.validateSliceDeclaration.mockReturnValue({
      ok: false,
      errors: ['MISSING_DISCOVERY_POINT']
    });

    const outcome = probeById('slice-declaration-rejects-missing-discovery-point').run();

    expect(outcome).toEqual({
      passed: true,
      detail: 'validateSliceDeclaration refused an execution slice without a discovery point'
    });
    expect(rules.validateSliceDeclaration).toHaveBeenCalledTimes(1);
    expect(rules.validateSliceDeclaration).toHaveBeenCalledWith({
      rid: 'rid-1',
      kind: 'execution'
    });
  });
});

describe('Scenario: behavior — a rule that answers other than the documented refusal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('when evaluatePromotion accepts the duplicated support, should report the probe failed with the ok answer', () => {
    // given: a promotion rule that accepts the duplicated support
    // when: the built-in promotion probe runs
    // then: the probe is failed and its detail names the accepted outcome
    rules.evaluatePromotion.mockReturnValue({ ok: true, value: CRITERION });

    expect(probeById('promotion-rejects-duplicate-support').run()).toEqual({
      passed: false,
      detail: 'expected a DUPLICATE_SUPPORT refusal, got ok'
    });
  });

  it('when evaluatePromotion refuses without naming duplicate support, should report the probe failed with the errors it saw', () => {
    // given: a promotion rule that refuses for a reason other than duplicate support
    // when: the built-in promotion probe runs
    // then: the probe is failed and its detail names every error the rule returned
    rules.evaluatePromotion.mockReturnValue({
      ok: false,
      errors: ['NOT_ENOUGH_SUPPORT', 'TICKET_MISSING']
    });

    expect(probeById('promotion-rejects-duplicate-support').run()).toEqual({
      passed: false,
      detail: 'expected a DUPLICATE_SUPPORT refusal, got NOT_ENOUGH_SUPPORT, TICKET_MISSING'
    });
  });

  it('when replayCriterion claims a measurement, should report the probe failed', () => {
    // given: a replay rule that claims it measured the empty fact set
    // when: the built-in replay probe runs
    // then: the probe is failed and its detail says the run was claimed, not measured
    rules.replayCriterion.mockReturnValue({ measured: true, firedOn: ['rid-1'] });

    expect(probeById('replay-reports-unmeasured-on-empty-facts').run()).toEqual({
      passed: false,
      detail: 'replayCriterion claimed a measurement from an empty fact set'
    });
  });

  it('when validateSliceDeclaration accepts the execution slice, should report the probe failed', () => {
    // given: a declaration rule that accepts the slice without a discovery point
    // when: the built-in slice-declaration probe runs
    // then: the probe is failed and its detail says the slice was accepted
    rules.validateSliceDeclaration.mockReturnValue({ ok: true, value: {} });

    expect(probeById('slice-declaration-rejects-missing-discovery-point').run()).toEqual({
      passed: false,
      detail: 'validateSliceDeclaration accepted an execution slice without a discovery point'
    });
  });
});
