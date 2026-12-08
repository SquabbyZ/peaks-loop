// tests/unit/skills/peaks-compose-intent-profile.test.ts
//
// Contract 1, proved from fixtures: the three states are a pure function of the
// recorded rows, a missing required row is `collecting`, two disagreeing sources
// are `ambiguous` with both readings named, and a recorded contradiction is
// `stale` or `revoked` — never a silent edit.
//
// Dimensions:
//   - behavior:    the state derivation and the append-only version
//   - integration: the real lane table as the lane-hint source, and the sc/ path
//   - render:      the state is one of the five known strings
//   - a11y:        the validation error a reader acts on

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  appendVersion,
  ambiguousReadings,
  deriveIntentState,
  effectiveValue,
  INTENT_STATES,
  intentProfilePath,
  validateIntentProfile
} from '../../../skills/peaks-compose/lib/intent-profile.mjs';
import { laneRows, record, settledProfile } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-intent-profile.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const LANE_IDS = ['peaks-idea', 'peaks-design', 'peaks-code', 'peaks-content', 'peaks-ops'];

/** A profile whose goal comes from a runtime artifact at `pointer`. */
function profileWithRuntimeGoal(pointer: string): Record<string, unknown> {
  return settledProfile({
    fields: {
      goal: record('a goal from an artifact', 'runtime-artifact', 't1', pointer),
      scopeIn: record(['page'], 'conversation', 't1'),
      acceptance: record(['done'], 'conversation', 't1')
    }
  });
}

/** The error messages of a verdict, joined for a substring assertion. */
function messagesOf(result: { errors: Array<{ message: string }> }): string {
  return result.errors.map((error) => error.message).join(' ');
}

describe('(behavior) the state is a pure function of the rows', () => {
  it('when a required field is missing, should be collecting', () => {
    // given: a profile with no acceptance row
    // when: the state is derived
    // then: it is collecting
    const profile = settledProfile({
      fields: {
        goal: record('ship a page', 'conversation', 't1'),
        scopeIn: record(['page'], 'conversation', 't1')
      }
    });
    expect(deriveIntentState(profile, LANE_IDS)).toBe('collecting');
  });

  it('when two sources disagree on the goal, should be ambiguous and name both readings', () => {
    // given: a goal recorded differently by a material and a runtime artifact
    // when: the state and the readings are derived
    // then: the state is ambiguous and both values are returned
    const profile = settledProfile({
      fields: {
        goal: [
          record('make a landing page', 'material', 't1'),
          record('write a launch note', 'runtime-artifact', 't1')
        ],
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    expect(deriveIntentState(profile, LANE_IDS)).toBe('ambiguous');
    const readings = ambiguousReadings(profile);
    expect(readings.map((reading: { value: unknown }) => reading.value)).toEqual([
      'make a landing page',
      'write a launch note'
    ]);
  });

  it('when every required row is present and consistent, should be settled', () => {
    // given: a complete profile
    // when: the state is derived
    // then: it is settled
    expect(deriveIntentState(settledProfile(), LANE_IDS)).toBe('settled');
  });

  it('when a recorded contradiction names a non-goal field, should be stale', () => {
    // given: a version whose history records a stale transition
    // when: the state is derived
    // then: it is stale
    const profile = settledProfile({
      version: 2,
      history: [
        {
          version: 2,
          changedAt: 't2',
          reason: 'a later message contradicted the audience',
          fromState: 'settled',
          toState: 'stale'
        }
      ]
    });
    expect(deriveIntentState(profile, LANE_IDS)).toBe('stale');
  });

  it('when a recorded contradiction names the goal, should be revoked', () => {
    // given: a version whose history records a revoked transition
    // when: the state is derived
    // then: it is revoked
    const profile = settledProfile({
      version: 2,
      history: [
        {
          version: 2,
          changedAt: 't2',
          reason: 'the goal changed',
          fromState: 'settled',
          toState: 'revoked'
        }
      ]
    });
    expect(deriveIntentState(profile, LANE_IDS)).toBe('revoked');
  });

  it('when the same rows are read twice, should yield the same state', () => {
    // given: one complete profile
    // when: the state is derived twice
    // then: both calls agree — the derivation has no hidden state
    const profile = settledProfile();
    expect(deriveIntentState(profile, LANE_IDS)).toBe(deriveIntentState(profile, LANE_IDS));
  });

  it('when a lower source contradicts a higher one, should keep the higher value', () => {
    // given: a conversation goal and a later material goal
    // when: the effective value is read
    // then: the conversation wins — a lower source never overwrites a higher one
    const fields = {
      goal: [
        record('from the person', 'conversation', 't1'),
        record('from a material, later', 'material', 't2')
      ]
    };
    expect(effectiveValue(fields, 'goal')).toBe('from the person');
  });

  it('when a version is appended, should write one new version and one history row', () => {
    // given: a settled profile at version 1
    // when: a change is appended
    // then: the version is 2, the history grew by one, and the prior state is recorded
    const next = appendVersion(settledProfile(), {
      changedAt: 't2',
      reason: 'the goal was reframed',
      state: 'revoked'
    });
    expect(next.version).toBe(2);
    expect(next.history).toHaveLength(1);
    expect(next.history[0]).toMatchObject({ version: 2, fromState: 'settled', toState: 'revoked' });
  });

  it('when a field row has no source pointer, should be refused', () => {
    // given: a profile whose goal row carries no pointer
    // when: the profile is validated
    // then: the missing pointer is named
    const profile = settledProfile({
      fields: {
        goal: { value: 'ship a page', sourceKind: 'conversation', recordedAt: 't1' },
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.ok).toBe(false);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain('MISSING_POINTER');
  });

  it('when a source points at project memory, should be refused', () => {
    // given: a goal row that points into .peaks/memory/
    // when: the profile is validated
    // then: the forbidden source is named
    const profile = settledProfile({
      fields: {
        goal: record('a remembered goal', 'material', 't1', '.peaks/memory/lesson.md'),
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
  });

  it('when a source points at another session, should be refused', () => {
    // given: a goal row that points into a different session's runtime
    // when: the profile is validated
    // then: the cross-session source is named
    const profile = settledProfile({
      fields: {
        goal: record(
          'another session goal',
          'runtime-artifact',
          't1',
          '.peaks/_runtime/other-session/prd/x.md'
        ),
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
  });

  it('when a runtime pointer names the same session but another request, should be refused', () => {
    // given: this session's prd artifact, but for a different rid
    // when: the profile is validated
    // then: the other-request pointer is refused and named
    const profile = profileWithRuntimeGoal('.peaks/_runtime/session-1/prd/handoff-rid-2.md');
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
    expect(messagesOf(result)).toContain('other-request');
  });

  it('when a runtime pointer names a disallowed subdirectory, should be refused', () => {
    // given: this request's own sc artifact, outside the four allowed subdirs
    // when: the profile is validated
    // then: the subdirectory is refused and named
    const profile = profileWithRuntimeGoal('.peaks/_runtime/session-1/sc/intent-rid-1.json');
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
    expect(messagesOf(result)).toContain('disallowed-subdir');
  });

  it('when a material pointer is absolute, should be refused', () => {
    // given: a material row whose pointer is an absolute path
    // when: the profile is validated
    // then: the absolute path is refused and named
    const profile = settledProfile({
      fields: {
        goal: record('a goal', 'material', 't1', '/etc/passwd'),
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
    expect(messagesOf(result)).toContain('absolute');
  });

  it('when a material pointer walks up with .., should be refused', () => {
    // given: a material row whose pointer contains a parent traversal
    // when: the profile is validated
    // then: the traversal is refused and named
    const profile = settledProfile({
      fields: {
        goal: record('a goal', 'material', 't1', 'notes/../../outside.md'),
        scopeIn: record(['page'], 'conversation', 't1'),
        acceptance: record(['done'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'FORBIDDEN_SOURCE_POINTER'
    );
    expect(messagesOf(result)).toContain('traversal');
  });

  it('when a runtime pointer names this request under an allowed subdir, should pass', () => {
    // given: this request's own prd handoff
    // when: the profile is validated
    // then: it is allowed
    const profile = profileWithRuntimeGoal('.peaks/_runtime/session-1/prd/handoff-rid-1.md');
    expect(validateIntentProfile(profile, LANE_IDS).ok).toBe(true);
  });
});

describe('(integration) the real lane table and the sc/ path', () => {
  it('when the real lane ids are supplied, should settle a profile that hints them', () => {
    // given: the real lane rows
    // when: a profile hints two real lanes
    // then: the state is settled and the profile validates
    const ids = laneRows().map((row) => row.laneId);
    const profile = settledProfile({ laneHints: ['peaks-design', 'peaks-content'] });
    expect(deriveIntentState(profile, ids)).toBe('settled');
    expect(validateIntentProfile(profile, ids).ok).toBe(true);
  });

  it('when a lane hint is outside the table, should not settle and should name it', () => {
    // given: a profile hinting an invented lane
    // when: the state and validation run
    // then: it is not settled and the hint is named
    const ids = laneRows().map((row) => row.laneId);
    const profile = settledProfile({ laneHints: ['peaks-page'] });
    expect(deriveIntentState(profile, ids)).toBe('collecting');
    const result = validateIntentProfile(profile, ids);
    expect(result.errors.map((error: { code: string }) => error.code)).toContain(
      'UNKNOWN_LANE_HINT'
    );
  });

  it('when the profile path is rendered, should land under the session sc/ directory', () => {
    // given: a session id and a request id
    // when: the profile path is rendered
    // then: it is under .peaks/_runtime/<sessionId>/sc/
    const path = intentProfilePath('session-1', 'rid-1');
    expect(path).toBe('.peaks/_runtime/session-1/sc/intent-rid-1.json');
  });
});

describe('(render) the state string', () => {
  it('when a state is derived, should be one of the five known strings', () => {
    // given: three profiles in three states
    // when: each state is derived
    // then: every answer is a known state and the set is spelled exactly
    const states = [
      deriveIntentState(settledProfile(), LANE_IDS),
      deriveIntentState(settledProfile({ fields: {} }), LANE_IDS)
    ];
    expect(states.every((state) => INTENT_STATES.includes(state))).toBe(true);
    expect(INTENT_STATES).toEqual(['collecting', 'ambiguous', 'settled', 'stale', 'revoked']);
  });
});

describe('(a11y) the validation error', () => {
  it('when a settled profile is incomplete, should say which field is missing', () => {
    // given: a profile marked settled but with no acceptance value
    // when: it is validated
    // then: the error names acceptance, not a bare code
    const profile = settledProfile({
      state: 'settled',
      fields: {
        goal: record('ship a page', 'conversation', 't1'),
        scopeIn: record(['page'], 'conversation', 't1')
      }
    });
    const result = validateIntentProfile(profile, LANE_IDS);
    const messages = result.errors.map((error: { message: string }) => error.message).join(' ');
    expect(result.ok).toBe(false);
    expect(messages).toContain('acceptance');
  });
});
