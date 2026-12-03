// tests/unit/services/24h-mode/claim.test.ts
//
// WHAT THIS PINS. `claim` is a HANDOFF, not a reset: it owns exactly two
// fields of the persisted snapshot and must leave the run's state, attempts
// and counters intact. The refusal is a value with a named code, because a
// caller that is not the driver has to be told which one action resolves it.
//
// Dimensions covered:
//   - behavior: the claim rules (free, idempotent, conflict, takeover)
//   - render:   the driver fields the claimed snapshot carries
//   - a11y:     the refusal's named code and next action
// Omitted:
//   - integration: this module is pure; persistence round-trips are covered by
//     `store.test.ts` and the CLI handoff scenario.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { DRIVER_CONFLICT_CODE, claimDriver } from '~/src/services/24h-mode/claim';
import { emptySnapshot } from '~/src/services/24h-mode/store';
import type { State24hSnapshot } from '~/src/services/24h-mode/state';

declareDimensions(
  'tests/unit/services/24h-mode/claim.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'the claim module is pure; persistence is covered by store.test.ts and the CLI handoff scenario'
    }
  ]
);

const NOW = new Date('2026-12-03T09:30:00.000Z');

/** A snapshot with every field carrying a non-default value. */
function snapshot(overrides: Partial<State24hSnapshot> = {}): State24hSnapshot {
  const base = emptySnapshot(new Date('2026-12-02T08:00:00.000Z'));
  return {
    ...base,
    state: '24H_ACTIVE',
    enteredAt: '2026-12-02T10:00:00.000Z',
    enteredFrom: 'USER_CONFIRM',
    activeSlices: ['slice-a', 'slice-b'],
    monotonicGuards: 2,
    autoCompactCount: 3,
    checkpoints: 4,
    lastCheckpointAt: '2026-12-02T11:00:00.000Z',
    attempts: { ...base.attempts, prd_direction_change: 2 },
    exitCondition: null,
    ...overrides
  };
}

/** `snapshotAfter` with the two driver fields put back to their pre-claim values. */
function withoutDriverChange(
  snapshotBefore: State24hSnapshot,
  snapshotAfter: State24hSnapshot
): State24hSnapshot {
  return {
    ...snapshotAfter,
    driver: snapshotBefore.driver,
    driverSince: snapshotBefore.driverSince
  };
}

describe('Scenario: behavior — claim follows the ownership rules', () => {
  it('when no driver is recorded, should record the claimer and leave every other field untouched', () => {
    // given: an engaged run with no driver
    // when: a skill claims the run
    // then: only the driver fields move, and the claimer never "took over"
    const before = snapshot({ driver: null, driverSince: null });
    const result = claimDriver({ snapshot: before, skill: 'peaks-race-design', now: NOW });
    expect(result.kind).toBe('claimed');
    if (result.kind !== 'claimed') return;
    expect(result.tookOver).toBe(false);
    expect(result.snapshot.driver).toBe('peaks-race-design');
    expect(result.snapshot.driverSince).toBe(NOW.toISOString());
    expect(withoutDriverChange(before, result.snapshot)).toEqual(before);
  });

  it('when an IDLE run has no driver, should accept a claim without touching its state', () => {
    // given: a run that has not engaged yet
    // when: a skill claims it
    // then: the state stays IDLE and the driver is recorded
    const before = snapshot({
      state: 'IDLE',
      enteredFrom: null,
      activeSlices: [],
      driver: null,
      driverSince: null
    });
    const result = claimDriver({ snapshot: before, skill: 'peaks-code', now: NOW });
    expect(result.kind).toBe('claimed');
    if (result.kind !== 'claimed') return;
    expect(result.snapshot.state).toBe('IDLE');
    expect(result.snapshot.driver).toBe('peaks-code');
    expect(withoutDriverChange(before, result.snapshot)).toEqual(before);
  });

  it('when the same skill claims again, should leave the snapshot unchanged', () => {
    // given: a run already driven by the claimer
    // when: that skill claims again
    // then: the snapshot is returned as-is
    const before = snapshot({ driver: 'peaks-code', driverSince: '2026-12-02T09:00:00.000Z' });
    const result = claimDriver({ snapshot: before, skill: 'peaks-code', now: NOW });
    expect(result.kind).toBe('claimed');
    if (result.kind !== 'claimed') return;
    expect(result.tookOver).toBe(false);
    expect(result.snapshot).toBe(before);
  });

  it('when a different skill claims with takeover, should replace the driver and keep state and attempts', () => {
    // given: a run driven by one skill
    // when: another skill takes it over
    // then: the driver moved, every other field stayed
    const before = snapshot({
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    const result = claimDriver({
      snapshot: before,
      skill: 'peaks-code',
      takeOver: true,
      now: NOW
    });
    expect(result.kind).toBe('claimed');
    if (result.kind !== 'claimed') return;
    expect(result.tookOver).toBe(true);
    expect(result.snapshot.driver).toBe('peaks-code');
    expect(result.snapshot.driverSince).toBe(NOW.toISOString());
    expect(withoutDriverChange(before, result.snapshot)).toEqual(before);
  });

  it('when the skill name is blank, should refuse to record a driver', () => {
    // given: a run with no driver
    // when: a blank skill name is claimed
    // then: the claim is refused rather than writing an empty owner
    const before = snapshot({ driver: null, driverSince: null });
    expect(() => claimDriver({ snapshot: before, skill: '   ', now: NOW })).toThrow(
      /24H_DRIVER_INVALID/
    );
  });
});

describe('Scenario: render — the claimed snapshot carries the driver shape', () => {
  it('should report a string driver and an ISO driverSince on the claimed snapshot', () => {
    // given: a run with no driver
    // when: a skill claims it
    // then: the rendered fields are the persistable shape
    const before = snapshot({ driver: null, driverSince: null });
    const result = claimDriver({ snapshot: before, skill: 'peaks-code', now: NOW });
    expect(result.kind).toBe('claimed');
    if (result.kind !== 'claimed') return;
    expect(typeof result.snapshot.driver).toBe('string');
    expect(result.snapshot.driverSince).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });
});

describe('Scenario: a11y — a refused claim names the conflict and its one action', () => {
  it('when a different skill claims without takeover, should return the named code and the takeover action', () => {
    // given: a run driven by one skill
    // when: another skill claims without takeover
    // then: the refusal names the code, the owner and the resolving action
    const before = snapshot({
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    const result = claimDriver({ snapshot: before, skill: 'peaks-code', now: NOW });
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') return;
    expect(result.conflict.code).toBe(DRIVER_CONFLICT_CODE);
    expect(result.conflict.driver).toBe('peaks-race-design');
    expect(result.conflict.message).toContain('peaks-race-design');
    expect(result.conflict.nextAction).toContain('claim');
    expect(result.conflict.nextAction).toContain('--take-over');
  });
});
