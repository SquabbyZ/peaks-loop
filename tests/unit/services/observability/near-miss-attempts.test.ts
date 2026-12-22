// tests/unit/services/observability/near-miss-attempts.test.ts
//
// Behaviour coverage for the near-miss attempt reader: transition keys,
// prereq verdict extraction, unreadable verdict reporting, attempt ordering,
// the pass moment, and unsatisfied-key classification at that moment.
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — pure functions over in-memory event records.
//   a11y        — returns typed records with no user-facing surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  attemptKey,
  collectAttempts,
  failuresOf,
  passMomentOf,
  prereqVerdictOf,
  unreadableVerdictOf,
  unsatisfiedKeys,
  VERDICT_STATE,
  type PrereqAttempt
} from '../../../../src/services/observability/near-miss-attempts.js';
import type { ObservabilityEvent } from '../../../../src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/services/observability/near-miss-attempts.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure functions over in-memory observability event records'
    },
    {
      dim: 'a11y',
      reason: 'returns typed data records and renders no user-facing surface'
    }
  ]
);

const TS = '2026-12-23T00:00:00.000Z';

function makeEvent(
  detail: Record<string, unknown>,
  extra: {
    category?: ObservabilityEvent['category'];
    sessionId?: string;
    ts?: string;
  } = {}
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts: extra.ts ?? TS,
    sessionId: extra.sessionId ?? 'session-1',
    category: extra.category ?? 'slice-transition',
    detail
  };
}

function attempt(index: number, key: string, passed: boolean, ts: string = TS): PrereqAttempt {
  return { index, key, passed, sessionId: 'session-1', ts };
}

describe('(behavior) attemptKey and prereqVerdictOf', () => {
  it('when a detail names both role and to, should build the transition key', () => {
    // given: a slice-transition detail with string artifactRole and to fields
    // when: the key is derived
    // then: it is the artifactRole -> to pair
    const event = makeEvent({ artifactRole: 'rd', to: 'implemented' });

    const key = attemptKey(event);

    expect(key).toBe('rd -> implemented');
  });

  it('when artifactRole or to is missing or not a string, should return null', () => {
    // given: details with a missing role, a numeric role, a missing to and a numeric to
    // when: keys are derived for each event
    // then: none of the malformed details names a transition
    const events = [
      makeEvent({ to: 'implemented' }),
      makeEvent({ artifactRole: 42, to: 'implemented' }),
      makeEvent({ artifactRole: 'rd' }),
      makeEvent({ artifactRole: 'rd', to: 7 })
    ];

    const keys = events.map((event) => attemptKey(event));

    expect(keys).toEqual([null, null, null, null]);
  });

  it('when prereqOk is a boolean, should return it; otherwise return null', () => {
    // given: events carrying true, false and several non-boolean verdict shapes
    // when: the verdict is extracted from each event
    // then: only actual booleans count as a verdict
    const events = [
      makeEvent({ prereqOk: true }),
      makeEvent({ prereqOk: false }),
      makeEvent({ prereqOk: 'true' }),
      makeEvent({ prereqOk: 1 }),
      makeEvent({ prereqOk: null }),
      makeEvent({ artifactRole: 'rd', to: 'implemented' })
    ];

    const verdicts = events.map((event) => prereqVerdictOf(event));

    expect(verdicts).toEqual([true, false, null, null, null, null]);
  });
});

describe('(behavior) unreadableVerdictOf', () => {
  it('when no event carries an unreadable verdict, should return null', () => {
    // given: events with non-transition category, other target, no verdict prop and boolean verdict
    // when: unreadable verdicts are searched
    // then: none qualifies
    const events = [
      makeEvent({ artifactRole: 'rd', to: VERDICT_STATE, prereqOk: 'true' }, { category: 'gate' }),
      makeEvent({ artifactRole: 'rd', to: 'implemented', prereqOk: 'true' }),
      makeEvent({ artifactRole: 'rd', to: VERDICT_STATE, from: 'spec-locked' }),
      makeEvent({ artifactRole: 'rd', to: VERDICT_STATE, prereqOk: true })
    ];

    const found = unreadableVerdictOf(events);

    expect(found).toBeNull();
  });

  it('when prereqOk is the string "true", should describe the value and key literally', () => {
    // given: a verdict-issued attempt carrying a string prereqOk
    // when: unreadable verdicts are searched
    // then: the key, session, timestamp and named string value are reported
    const event = makeEvent(
      { artifactRole: 'qa', to: VERDICT_STATE, prereqOk: 'true' },
      { sessionId: 'sess-qa', ts: '2026-12-23T01:00:00.000Z' }
    );

    const found = unreadableVerdictOf([event]);

    expect(found).toEqual({
      key: `qa -> ${VERDICT_STATE}`,
      sessionId: 'sess-qa',
      ts: '2026-12-23T01:00:00.000Z',
      value: 'the string "true"'
    });
  });

  it('when prereqOk is null, a number, an object or undefined, should describe each shape', () => {
    // given: verdict-issued attempts with four non-boolean value shapes
    // when: each event is searched individually
    // then: the value is spelled out so a reader sees what was recorded
    const cases: Array<{ value: unknown; expected: string }> = [
      { value: null, expected: 'null' },
      { value: 7, expected: 'the number 7' },
      { value: { ok: true }, expected: 'a object' },
      { value: undefined, expected: 'a undefined' }
    ];

    for (const testCase of cases) {
      const found = unreadableVerdictOf([
        makeEvent({ artifactRole: 'rd', to: VERDICT_STATE, prereqOk: testCase.value })
      ]);

      expect(found?.value).toBe(testCase.expected);
    }
  });

  it('when the verdict event lacks artifactRole, should fall back to an arrow-key label', () => {
    // given: an unreadable verdict-issued event with no artifactRole
    // when: unreadable verdicts are searched
    // then: the fallback key names the target state
    const event = makeEvent({ to: VERDICT_STATE, prereqOk: 'yes' });

    const found = unreadableVerdictOf([event]);

    expect(found?.key).toBe(`-> ${VERDICT_STATE}`);
  });

  it('when beforeIndex bounds the search, should inspect only earlier events', () => {
    // given: an unreadable verdict at index 1
    // when: the search is bounded before the unreadable attempt and after it
    // then: the bound stops the scan, while a later bound finds the attempt
    const events = [
      makeEvent({ artifactRole: 'rd', to: 'implemented', prereqOk: true }),
      makeEvent({ artifactRole: 'rd', to: VERDICT_STATE, prereqOk: 'true' }),
      makeEvent({ artifactRole: 'rd', to: 'qa-handoff', prereqOk: true })
    ];

    const blocked = unreadableVerdictOf(events, 1);
    const allowed = unreadableVerdictOf(events, 2);

    expect(blocked).toBeNull();
    expect(allowed?.value).toBe('the string "true"');
  });
});

describe('(behavior) collectAttempts and passMomentOf', () => {
  it('when events mix verdict events with transition noise, should collect only real attempts', () => {
    // given: a non-transition event, a verdict-less transition, a key-less verdict and a valid attempt
    // when: attempts are collected
    // then: only the verdict carrying both key fields is recorded with its stream index
    const events = [
      makeEvent({ artifactRole: 'rd', to: 'implemented', prereqOk: true }, { category: 'gate' }),
      makeEvent({ artifactRole: 'rd', to: 'implemented' }),
      makeEvent({ to: 'implemented', prereqOk: true }),
      makeEvent(
        { artifactRole: 'rd', to: 'implemented', prereqOk: false },
        { ts: '2026-12-23T02:00:00.000Z' }
      )
    ];

    const attempts = collectAttempts(events);

    expect(attempts).toEqual([
      {
        index: 3,
        key: 'rd -> implemented',
        passed: false,
        sessionId: 'session-1',
        ts: '2026-12-23T02:00:00.000Z'
      }
    ]);
  });

  it('when no successful verdict-issued attempt exists, should report no pass moment', () => {
    // given: a failed verdict-issued attempt and a successful attempt for another target
    // when: the pass moment is located
    // then: a refusal and an unrelated success are not a pass
    const attempts = [
      attempt(0, `rd -> ${VERDICT_STATE}`, false),
      attempt(1, 'rd -> implemented', true)
    ];

    const pass = passMomentOf(attempts);

    expect(pass).toBeNull();
    expect(passMomentOf([])).toBeNull();
  });

  it('when a successful verdict-issued attempt exists, should return its index and timestamp', () => {
    // given: a failed verdict-issued attempt followed by a successful one
    // when: the pass moment is located
    // then: the first successful verdict-issued attempt is the reference moment
    const attempts = [
      attempt(0, `rd -> ${VERDICT_STATE}`, false, '2026-12-23T00:00:00.000Z'),
      attempt(2, `qa -> ${VERDICT_STATE}`, true, '2026-12-23T00:05:00.000Z')
    ];

    const pass = passMomentOf(attempts);

    expect(pass).toEqual({ index: 2, ts: '2026-12-23T00:05:00.000Z' });
  });
});

describe('(behavior) unsatisfiedKeys and failuresOf', () => {
  it('when a key passed by the pass moment, should omit it even with an earlier refusal', () => {
    // given: a key refused and then passed before the pass index
    // when: unsatisfied keys are computed at index 2
    // then: the gate working as designed is not a finding
    const attempts = [
      attempt(0, 'rd -> implemented', false),
      attempt(1, 'rd -> implemented', true),
      attempt(2, `rd -> ${VERDICT_STATE}`, true)
    ];

    const keys = unsatisfiedKeys(attempts, 2);

    expect(keys).toEqual([]);
  });

  it('when a key refused before the pass, should report it as refused', () => {
    // given: a key refused before the pass moment and never satisfied by then
    // when: unsatisfied keys are computed at index 3
    // then: it is refused with both refusals counted
    const attempts = [
      attempt(0, 'rd -> implemented', false),
      attempt(1, 'rd -> implemented', false),
      attempt(3, `rd -> ${VERDICT_STATE}`, true)
    ];

    const keys = unsatisfiedKeys(attempts, 3);

    expect(keys).toEqual([{ key: 'rd -> implemented', state: 'refused', refusalCount: 2 }]);
  });

  it('when a key only refused after the pass, should report it as unattempted', () => {
    // given: a key whose only refusal comes after the pass index
    // when: unsatisfied keys are computed at index 0
    // then: no attempt existed at the pass moment, so the state is unattempted
    const attempts = [
      attempt(0, `rd -> ${VERDICT_STATE}`, true),
      attempt(4, 'qa -> qa-handoff', false)
    ];

    const keys = unsatisfiedKeys(attempts, 0);

    expect(keys).toEqual([{ key: 'qa -> qa-handoff', state: 'unattempted', refusalCount: 1 }]);
  });

  it('when a refusal precedes the pass and success only follows it, should stay refused', () => {
    // given: a refusal before the pass and the answering success after it
    // when: unsatisfied keys are computed at index 3
    // then: a later success does not erase the refusal standing at the pass
    const attempts = [
      attempt(1, 'rd -> implemented', false),
      attempt(3, `rd -> ${VERDICT_STATE}`, true),
      attempt(4, 'rd -> implemented', true)
    ];

    const keys = unsatisfiedKeys(attempts, 3);

    expect(keys).toEqual([{ key: 'rd -> implemented', state: 'refused', refusalCount: 1 }]);
  });

  it('when asked for failures of a key, should return only that key and only failed attempts', () => {
    // given: one key with a failure and success, plus another key with a failure
    // when: failures are filtered for the first key
    // then: only the failed attempt of the requested key is evidence
    const attempts = [
      attempt(0, 'rd -> implemented', false),
      attempt(1, 'rd -> implemented', true),
      attempt(2, 'qa -> qa-handoff', false)
    ];

    const failures = failuresOf(attempts, 'rd -> implemented');

    expect(failures).toEqual([attempts[0]]);
    expect(failuresOf(attempts, 'missing -> key')).toEqual([]);
  });
});

describe('(render) attempt record shape', () => {
  it('when an attempt is collected, should expose index, key, passed, sessionId and ts', () => {
    // given: a single valid verdict event
    // when: attempts are collected
    // then: the public record carries exactly the documented fields
    const event = makeEvent({ artifactRole: 'rd', to: 'spec-locked', prereqOk: true });

    const attempts = collectAttempts([event]);

    expect(Object.keys(attempts[0] ?? {}).sort()).toEqual([
      'index',
      'key',
      'passed',
      'sessionId',
      'ts'
    ]);
  });
});
