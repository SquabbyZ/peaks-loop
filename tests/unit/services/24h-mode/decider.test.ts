// tests/unit/services/24h-mode/decider.test.ts
//
// Behaviour coverage for the 24h-mode decider: B3 trigger reasons, the
// per-key attempts counter and escalation threshold, the T1-T5 trigger
// evaluator, handoff helpers, and the auto-compact mode delegation.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AUTO_ENGAGE_TRIGGERS,
  B3_TRIGGER_REASONS,
  B3Escalation,
  HANDOFF_EXIT_CONDITIONS,
  T1_KEYWORDS,
  T2_MIN_SLICES,
  T2_MIN_WALL_HOURS,
  T3_MIN_MONOTONIC_GUARDS,
  T3_MIN_REMAINING_SLICES,
  T4_SESSION_GAP_HOURS,
  T5_MIN_ACTIVE_SLICES,
  checkTriggers,
  fireB3,
  freshAttempts,
  getAutoCompactMode,
  isAutoEngageTrigger,
  isB3Reason,
  isHandoffExitCondition,
  isHandoffState,
  isValidReason,
  type AttemptsMap,
  type B3Reason
} from '../../../../src/services/24h-mode/decider.js';
import type { State } from '../../../../src/services/24h-mode/state.js';

declareDimensions('tests/unit/services/24h-mode/decider.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function baseInput(overrides: Partial<Parameters<typeof checkTriggers>[0]> = {}) {
  return {
    userMessage: 'please continue',
    sliceListSize: 1,
    estimatedWallHours: 1,
    monotonicGuards: 0,
    remainingSlices: 0,
    sessionGapHours: 0,
    activeSlicesAcrossServices: 0,
    ...overrides
  };
}

function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-decider-'));
  roots.push(root);
  return root;
}

describe('behavior — B3 reasons, counter and escalation', () => {
  it('when a value is checked, should accept every known reason and reject unknown values', () => {
    // given: the list of known B3 trigger reasons
    // when: each reason and a bogus value are checked with isB3Reason
    // then: only the enumerated reasons match
    for (const reason of B3_TRIGGER_REASONS) {
      expect(isB3Reason(reason)).toBe(true);
    }
    expect(isB3Reason('not_a_reason')).toBe(false);
    expect(isB3Reason('')).toBe(false);
  });

  it('when decision keys are validated, should accept known DecisionKeys and reject others', () => {
    // given: a known decision key and an unrelated string
    // when: isValidReason is called on each
    // then: only the known key is accepted
    expect(isValidReason('prd_direction_change')).toBe(true);
    expect(isValidReason('registry_affecting_failure')).toBe(true);
    expect(isValidReason('not_a_decision_key')).toBe(false);
  });

  it('when freshAttempts is called, should seed every B3 reason at zero in a fresh map', () => {
    // given: no attempts map yet
    // when: freshAttempts is called twice and one map is mutated
    // then: every key starts at 0 and the two maps do not alias
    const first = freshAttempts();
    const second = freshAttempts();
    for (const reason of B3_TRIGGER_REASONS) {
      expect(first[reason]).toBe(0);
    }
    first.prd_direction_change = 2;
    expect(second.prd_direction_change).toBe(0);
    expect(Object.keys(first).sort()).toEqual([...B3_TRIGGER_REASONS].sort());
  });

  it('when fireB3 reaches the threshold, should continue twice then escalate on the third call', () => {
    // given: a fresh attempts map
    // when: the same reason fires four times in a row
    // then: the first two continue and the third and fourth escalate
    const attempts = freshAttempts();
    expect(fireB3('destructive_irreversible_op', attempts)).toEqual({
      kind: 'continue',
      reason: 'destructive_irreversible_op',
      attempts: 1
    });
    expect(fireB3('destructive_irreversible_op', attempts)).toEqual({
      kind: 'continue',
      reason: 'destructive_irreversible_op',
      attempts: 2
    });
    expect(fireB3('destructive_irreversible_op', attempts)).toEqual({
      kind: 'escalate',
      reason: 'destructive_irreversible_op',
      attempts: 3
    });
    expect(fireB3('destructive_irreversible_op', attempts)).toEqual({
      kind: 'escalate',
      reason: 'destructive_irreversible_op',
      attempts: 4
    });
  });

  it('when two different reasons fire, should keep their counters independent', () => {
    // given: a fresh attempts map
    // when: reason A fires twice and reason B fires once
    // then: B is still at attempt 1 while A is at 2
    const attempts = freshAttempts();
    fireB3('blocker_3_consecutive_slices', attempts);
    fireB3('blocker_3_consecutive_slices', attempts);
    const bResult = fireB3('sub-agent_stale_5min_x3', attempts);
    expect(attempts.blocker_3_consecutive_slices).toBe(2);
    expect(bResult).toEqual({
      kind: 'continue',
      reason: 'sub-agent_stale_5min_x3',
      attempts: 1
    });
  });

  it('when the attempts map lacks the reason key, should treat its count as zero', () => {
    // given: an empty partial attempts map with no key for the reason
    // when: fireB3 runs for that reason
    // then: the missing count is treated as 0 and the next attempt is 1
    const attempts = {} as AttemptsMap;
    const result = fireB3('prd_direction_change', attempts);
    expect(result).toEqual({ kind: 'continue', reason: 'prd_direction_change', attempts: 1 });
    expect(attempts.prd_direction_change).toBe(1);
  });

  it('when a B3Escalation is constructed, should expose its reason, attempts and name', () => {
    // given: a reason and attempt count
    // when: a B3Escalation error is built
    // then: it is an Error subclass carrying the structured fields
    const error = new B3Escalation('registry_affecting_failure', 3);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('B3Escalation');
    expect(error.reason).toBe('registry_affecting_failure');
    expect(error.attempts).toBe(3);
  });
});

describe('behavior — T1-T5 trigger evaluation', () => {
  it('when the user message contains a T1 keyword, should trigger T1 before any other rule', () => {
    // given: a message containing one of the 24h keywords and a large slice list
    // when: checkTriggers runs
    // then: T1 wins over the higher-threshold rules
    const keyword = T1_KEYWORDS[0]!;
    const result = checkTriggers(
      baseInput({ userMessage: `run ${keyword}`, sliceListSize: T2_MIN_SLICES })
    );
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T1');
  });

  it('when the slice list meets the T2 minimum, should trigger T2', () => {
    // given: a slice list at the T2 threshold with no T1 keyword
    // when: checkTriggers runs
    // then: T2 triggers with the exact observed scale
    const result = checkTriggers(baseInput({ sliceListSize: T2_MIN_SLICES }));
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T2');
    expect(result.reason).toContain(`sliceList=${T2_MIN_SLICES}`);
    expect(result.reason).toContain('wallHours=1');
  });

  it('when the estimated wall hours meet the T2 minimum, should trigger T2 at a small slice count', () => {
    // given: only the wall-hour estimate reaches the T2 threshold
    // when: checkTriggers runs
    // then: the OR condition still selects T2
    const result = checkTriggers(baseInput({ estimatedWallHours: T2_MIN_WALL_HOURS }));
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T2');
    expect(result.reason).toContain(`wallHours=${T2_MIN_WALL_HOURS}`);
  });

  it('when monotonic guards and remaining slices both meet their minimums, should trigger T3', () => {
    // given: guards and remaining slices at their thresholds
    // when: checkTriggers runs
    // then: T3 runaway recovery is selected
    const result = checkTriggers(
      baseInput({
        monotonicGuards: T3_MIN_MONOTONIC_GUARDS,
        remainingSlices: T3_MIN_REMAINING_SLICES
      })
    );
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T3');
  });

  it('when only one half of the T3 condition holds, should not trigger T3', () => {
    // given: guards at the threshold but one too few remaining slices
    // when: checkTriggers runs
    // then: the AND condition does not fire T3
    const lowRemaining = checkTriggers(
      baseInput({
        monotonicGuards: T3_MIN_MONOTONIC_GUARDS,
        remainingSlices: T3_MIN_REMAINING_SLICES - 1
      })
    );
    const lowGuards = checkTriggers(
      baseInput({
        monotonicGuards: T3_MIN_MONOTONIC_GUARDS - 1,
        remainingSlices: T3_MIN_REMAINING_SLICES
      })
    );
    expect(lowRemaining.triggered).toBe(false);
    expect(lowRemaining.trigger).toBeNull();
    expect(lowGuards.triggered).toBe(false);
    expect(lowGuards.trigger).toBeNull();
  });

  it('when the session gap meets T4 and work remains, should trigger T4', () => {
    // given: an offline gap at the T4 threshold with one remaining slice
    // when: checkTriggers runs
    // then: T4 offline resume is selected
    const result = checkTriggers(
      baseInput({ sessionGapHours: T4_SESSION_GAP_HOURS, remainingSlices: 1 })
    );
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T4');
  });

  it('when the T4 gap is met but no slices remain, should not trigger T4', () => {
    // given: a long gap with zero remaining slices
    // when: checkTriggers runs
    // then: the remaining>0 guard keeps T4 from firing
    const result = checkTriggers(
      baseInput({ sessionGapHours: T4_SESSION_GAP_HOURS, remainingSlices: 0 })
    );
    expect(result.triggered).toBe(false);
    expect(result.trigger).toBeNull();
  });

  it('when active slices across services meet T5, should trigger T5', () => {
    // given: the T5 active-slice count with all earlier conditions false
    // when: checkTriggers runs
    // then: T5 multi-business is selected
    const result = checkTriggers(baseInput({ activeSlicesAcrossServices: T5_MIN_ACTIVE_SLICES }));
    expect(result.triggered).toBe(true);
    expect(result.trigger).toBe('T5');
    expect(result.reason).toContain(`activeAcrossServices=${T5_MIN_ACTIVE_SLICES}`);
  });

  it('when no trigger condition holds, should report not triggered with null trigger', () => {
    // given: every input below its threshold
    // when: checkTriggers runs
    // then: the result is not triggered and names "no trigger" as the reason
    const result = checkTriggers(
      baseInput({ activeSlicesAcrossServices: T5_MIN_ACTIVE_SLICES - 1 })
    );
    expect(result).toEqual({ triggered: false, trigger: null, reason: 'no trigger' });
  });

  it('when auto-engage triggers are checked, should accept only T3 and T4', () => {
    // given: the list of auto-engage triggers plus a non-member
    // when: isAutoEngageTrigger is called on each
    // then: only T3/T4 auto-engage
    for (const t of AUTO_ENGAGE_TRIGGERS) {
      expect(isAutoEngageTrigger(t)).toBe(true);
    }
    expect(isAutoEngageTrigger('T1')).toBe(false);
    expect(isAutoEngageTrigger('T5')).toBe(false);
  });
});

describe('behavior — handoff helpers', () => {
  it('when handoff exit conditions are checked, should accept known names and reject others', () => {
    // given: the list of handoff exit conditions
    // when: each condition and an unknown string are checked
    // then: only the declared names are accepted
    for (const condition of HANDOFF_EXIT_CONDITIONS) {
      expect(isHandoffExitCondition(condition)).toBe(true);
    }
    expect(isHandoffExitCondition('other_exit')).toBe(false);
  });

  it('when the state is HANDOFF, should report a handoff state only for that state', () => {
    // given: the HANDOFF state plus each non-handoff state
    // when: isHandoffState is called
    // then: only HANDOFF is true
    const nonHandoff: State[] = [
      'IDLE',
      'BRAINSTORM',
      'USER_CONFIRM',
      '24H_ACTIVE',
      'WAITING_USER'
    ];
    expect(isHandoffState('HANDOFF')).toBe(true);
    for (const state of nonHandoff) {
      expect(isHandoffState(state)).toBe(false);
    }
  });
});

describe('render — trigger envelope and escalation messages', () => {
  it('when a trigger fires, should return exactly the three envelope keys', () => {
    // given: a T5-triggering input
    // when: checkTriggers returns
    // then: the shape carries only triggered, trigger and reason
    const result = checkTriggers(baseInput({ activeSlicesAcrossServices: T5_MIN_ACTIVE_SLICES }));
    expect(Object.keys(result).sort()).toEqual(['reason', 'trigger', 'triggered']);
    expect(result.reason).toBe(`T5 multi-business: activeAcrossServices=${T5_MIN_ACTIVE_SLICES}`);
  });

  it('when fireB3 returns, should expose exactly kind, reason and attempts', () => {
    // given: a fresh attempts map
    // when: fireB3 returns a continue result
    // then: its keys are the discriminated-union fields only
    const result = fireB3('any_B1_B2_failure_3x_non_converging', freshAttempts());
    expect(Object.keys(result).sort()).toEqual(['attempts', 'kind', 'reason']);
    expect(result.attempts).toBe(1);
  });
});

describe('integration — auto compact mode reads project preferences', () => {
  it('when a temp project has no preferences file, should default to standard', () => {
    // given: an empty temp project root
    // when: getAutoCompactMode is called
    // then: the default standard profile is returned
    const root = tmpRoot();
    expect(getAutoCompactMode(root)).toBe('standard');
  });

  it('when the project preference pins eager, should return eager', () => {
    // given: a temp project whose preferences file sets autoCompactProfile to eager
    // when: getAutoCompactMode is called
    // then: the stored preference is returned
    const root = tmpRoot();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'preferences.json'),
      JSON.stringify({ schema_version: '2.0.0', autoCompactProfile: 'eager' }),
      'utf8'
    );
    expect(getAutoCompactMode(root)).toBe('eager');
  });
});

describe('a11y — human-readable escalation text', () => {
  it('when a B3 escalation error is thrown, should name the reason and attempt count in its message', () => {
    // given: a B3 reason and attempt count
    // when: the error message is rendered
    // then: both values appear verbatim
    const reason: B3Reason = 'runtime_or_shared_version_mismatch';
    const error = new B3Escalation(reason, 3);
    expect(error.message).toBe(`B3 escalation: reason=${reason}, attempts=3`);
  });

  it('when T1 triggers, should write a plain-language keyword-match reason', () => {
    // given: a user message containing a 24h keyword
    // when: checkTriggers returns the T1 result
    // then: the reason states the keyword match plainly
    const result = checkTriggers(baseInput({ userMessage: '开始通宵跑' }));
    expect(result.reason).toBe('T1 keyword match in user message');
  });
});
