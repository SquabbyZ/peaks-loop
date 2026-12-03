// tests/unit/observability/first-pass-events.test.ts
//
// WHY THIS FILE EXISTS. The projection's partition, ordering and owner
// attribution are built from the readers in `first-pass-events.ts`. The
// projection-level suite exercises them only through whole streams, where a
// wrong comparator can hide behind a re-sort or a skipped unmeasurable event.
// These tests call the readers directly on the shapes they must distinguish:
// malformed detail fields, invalid instants, equal instants and continuations
// that name another slice.
//
// Dimensions:
//   - behavior:    the event-shape readers and the ordering rules
//   - render:      the blocked-artifact table the projection publishes
//   - integration: the projection consumes the readers over real fixture streams
//   - a11y:        OMITTED — the module returns values, not a surface

import { describe, expect, it } from 'vitest';

import {
  artifactRole,
  compareCodeUnits,
  continuedAfterBlock,
  isMeasurable,
  missingArtifacts,
  sortLocated,
  type LocatedEvent
} from '~/src/services/observability/first-pass-events.js';
import {
  projectFirstPass,
  type FirstPassStream
} from '~/src/services/observability/first-pass-projection.js';
import type { ObservabilityEvent } from '~/src/services/observability/observability-service.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { malformedCheckKeys } from './benchmark-fixture.js';
import { check, legacy, move, streamOf } from './first-pass-fixture.js';

declareDimensions(
  'tests/unit/observability/first-pass-events.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the event readers return values; they render no surface' }]
);

const SCOPE = { from: null, to: null } as const;

function located(event: ObservabilityEvent, seq: number): LocatedEvent {
  return { event, streamId: 'stream-a', seq };
}

function project(streams: readonly FirstPassStream[]): ReturnType<typeof projectFirstPass> {
  return projectFirstPass({ streams, scope: SCOPE, baseline: null });
}

describe('Scenario: behavior — detail fields are read by type, not by truthiness', () => {
  it('when a detail is not a non-empty string, should read it as absent', () => {
    // given: an event whose artifactRole is empty and then numeric
    // when:  artifactRole reads each shape
    // then:  both fall back to unknown
    const event = check('rid-detail', 'qa-handoff', true);
    event.detail['artifactRole'] = '';
    expect(artifactRole(event)).toBe('unknown');
    event.detail['artifactRole'] = 42;
    expect(artifactRole(event)).toBe('unknown');
  });

  it('when prereqOk is not a boolean, should not read the event as measurable', () => {
    // given: a string prereqOk and a malformed evaluated marker
    // when:  isMeasurable reads each
    // then:  neither event is a measurable check
    const stringly = legacy('rid-stringly', 'qa-handoff', true);
    stringly.detail['prereqOk'] = 'yes';
    const malformed = malformedCheckKeys(1)[0] as ObservabilityEvent;
    expect(isMeasurable(stringly)).toBe(false);
    expect(isMeasurable(malformed)).toBe(false);
  });

  it('when missing entries are malformed, should keep only path-bearing objects', () => {
    // given: a non-array missing list, then primitives, an empty path and a numeric owner
    // when:  missingArtifacts reads each list
    // then:  the non-array yields nothing and a non-string owner becomes null
    const event = check('rid-missing', 'qa-handoff', false);
    event.detail['missing'] = { not: 'an array' };
    expect(missingArtifacts(event)).toEqual([]);
    event.detail['missing'] = [
      null,
      42,
      { path: '' },
      { path: 5 },
      { path: 'p', ownerSkill: 7 },
      { path: 'q', ownerSkill: 's' }
    ];
    expect(missingArtifacts(event)).toEqual([
      { path: 'p', ownerSkill: null },
      { path: 'q', ownerSkill: 's' }
    ]);
  });
});

describe('Scenario: behavior — ordering uses the numeric instant and the input index', () => {
  it('when instants differ, should order them by the numeric instant', () => {
    // given: two events whose input index contradicts their instants, in both orders
    // when:  sortLocated orders each list
    // then:  the earlier instant comes first, not the input index
    const early = located(
      check('r-early', 'qa-handoff', true, { ts: '2026-11-01T00:00:00.000Z' }),
      5
    );
    const late = located(
      check('r-late', 'qa-handoff', true, { ts: '2026-11-01T00:01:00.000Z' }),
      0
    );
    expect(sortLocated([late, early])).toEqual([early, late]);
    expect(sortLocated([early, late])).toEqual([early, late]);
  });

  it('when instants are equal, should order them by input index', () => {
    // given: three events sharing one instant supplied in reverse index order
    // when:  sortLocated orders them
    // then:  the input index decides the order
    const at = '2026-11-01T00:00:00.000Z';
    const first = located(check('r-a', 'qa-handoff', true, { ts: at }), 0);
    const second = located(check('r-b', 'qa-handoff', true, { ts: at }), 1);
    const third = located(check('r-c', 'qa-handoff', true, { ts: at }), 2);
    expect(sortLocated([third, second, first])).toEqual([first, second, third]);
  });

  it('when a timestamp is invalid, should place it after every valid instant', () => {
    // given: one invalid timestamp and one valid instant in both input orders
    // when:  sortLocated orders each list
    // then:  valid instants precede invalid ones
    const bad = located(check('r-bad', 'qa-handoff', true, { ts: 'not-a-timestamp' }), 0);
    const good = located(
      check('r-good', 'qa-handoff', true, { ts: '2026-11-01T00:00:00.000Z' }),
      1
    );
    expect(sortLocated([bad, good])).toEqual([good, bad]);
    expect(sortLocated([good, bad])).toEqual([good, bad]);
  });

  it('when two timestamps are both invalid, should keep their input order', () => {
    // given: two invalid instants supplied in both index orders
    // when:  sortLocated orders each list
    // then:  the input index orders the invalid pair
    const bad = located(check('r-bad', 'qa-handoff', true, { ts: 'not-a-timestamp' }), 0);
    const badLater = located(check('r-bad-2', 'qa-handoff', true, { ts: 'also-not' }), 1);
    expect(sortLocated([badLater, bad])).toEqual([bad, badLater]);
    expect(sortLocated([bad, badLater])).toEqual([bad, badLater]);
  });

  it('when strings differ, should compare by code unit rather than locale', () => {
    // given: pairs that are equal, ordered, reversed and uppercase-first
    // when:  compareCodeUnits compares each pair
    // then:  the sign follows the UTF-16 code units
    expect(compareCodeUnits('a', 'a')).toBe(0);
    expect(compareCodeUnits('a', 'b')).toBe(-1);
    expect(compareCodeUnits('b', 'a')).toBe(1);
    expect(compareCodeUnits('Z', 'a')).toBe(-1);
  });
});

describe('Scenario: behavior — only a same-slice later event continues a block', () => {
  it('when another slice continues after the block, should not count it', () => {
    // given: a later event for a different slice, and an absent stream
    // when:  continuedAfterBlock checks each
    // then:  neither counts as a continuation
    const blocked = located(
      check('rid-block', 'qa-handoff', false, { ts: '2026-11-01T00:00:00.000Z' }),
      0
    );
    const other = located(
      check('rid-other', 'qa-handoff', true, { ts: '2026-11-01T00:01:00.000Z' }),
      1
    );
    expect(continuedAfterBlock(blocked, new Map([['stream-a', [blocked, other]]]))).toBe(false);
    expect(continuedAfterBlock(blocked, new Map())).toBe(false);
  });

  it('when a same-slice event shares the instant, should count only a later index', () => {
    // given: same-slice events at one instant, one before and one after the block
    // when:  continuedAfterBlock checks each stream
    // then:  only the later input index continues the session
    const at = '2026-11-01T00:00:00.000Z';
    const earlier = located(check('rid-same', 'qa-handoff', true, { ts: at }), 1);
    const blocked = located(check('rid-same', 'qa-handoff', false, { ts: at }), 2);
    const later = located(check('rid-same', 'qa-handoff', true, { ts: at }), 3);
    expect(continuedAfterBlock(blocked, new Map([['stream-a', [earlier, blocked, later]]]))).toBe(
      true
    );
    expect(continuedAfterBlock(blocked, new Map([['stream-a', [earlier, blocked]]]))).toBe(false);
  });

  it('when a later same-slice event has an invalid timestamp, should not count it', () => {
    // given: a same-slice event whose timestamp cannot be parsed
    // when:  continuedAfterBlock checks the stream
    // then:  the invalid instant is not a continuation
    const blocked = located(
      check('rid-bad-next', 'qa-handoff', false, { ts: '2026-11-01T00:00:00.000Z' }),
      0
    );
    const badNext = located(check('rid-bad-next', 'qa-handoff', true, { ts: 'nope' }), 1);
    expect(continuedAfterBlock(blocked, new Map([['stream-a', [blocked, badNext]]]))).toBe(false);
  });

  it('when the blocked event is unusable, should answer no continuation', () => {
    // given: blocks with an empty, non-string and invalid-timestamp slice id
    // when:  continuedAfterBlock checks each stream
    // then:  none of the blocks can be continued
    const emptyRid = located(
      check('rid-empty', 'qa-handoff', false, { ts: '2026-11-01T00:00:00.000Z' }),
      0
    );
    emptyRid.event.sliceRid = '';
    const emptyRidLater = located(
      check('rid-empty-2', 'qa-handoff', true, { ts: '2026-11-01T00:01:00.000Z' }),
      1
    );
    emptyRidLater.event.sliceRid = '';
    const numericRid = located(
      check('rid-numeric', 'qa-handoff', false, { ts: '2026-11-01T00:00:00.000Z' }),
      0
    );
    numericRid.event.sliceRid = 42 as unknown as string;
    const numericRidLater = located(
      check('rid-numeric-2', 'qa-handoff', true, { ts: '2026-11-01T00:01:00.000Z' }),
      1
    );
    numericRidLater.event.sliceRid = 42 as unknown as string;
    const badTs = located(check('rid-badts', 'qa-handoff', false, { ts: 'nope' }), 0);
    const badTsLater = located(
      check('rid-badts', 'qa-handoff', true, { ts: '2026-11-01T00:01:00.000Z' }),
      1
    );
    expect(continuedAfterBlock(emptyRid, new Map([['stream-a', [emptyRid, emptyRidLater]]]))).toBe(
      false
    );
    expect(
      continuedAfterBlock(numericRid, new Map([['stream-a', [numericRid, numericRidLater]]]))
    ).toBe(false);
    expect(continuedAfterBlock(badTs, new Map([['stream-a', [badTs, badTsLater]]]))).toBe(false);
  });
});

describe('Scenario: render — blocked artifacts are grouped and ordered by owner', () => {
  function blockedOwners(
    missing: Array<{ path: string; ownerSkill?: string | null }>
  ): Array<string | null> {
    const artifact = project([
      streamOf([
        check('rid-owner', 'qa-handoff', false, { missing, ts: '2026-11-01T00:00:00.000Z' }),
        move('rid-owner', 'implemented', '2026-11-01T00:00:01.000Z')
      ])
    ]);
    return artifact.roles[0]?.blockedArtifacts.map((item) => item.ownerSkill) ?? [];
  }

  it('when blocked artifacts share a path, should order them by owner skill', () => {
    // given: same-path artifacts inserted in both owner orders, then with a null owner
    // when:  the projection builds the blocked-artifact table
    // then:  the owner skill decides the order rather than the insertion order
    expect(
      blockedOwners([
        { path: 'p', ownerSkill: 'peaks-b' },
        { path: 'p', ownerSkill: 'peaks-a' }
      ])
    ).toEqual(['peaks-a', 'peaks-b']);
    expect(
      blockedOwners([
        { path: 'p', ownerSkill: 'peaks-a' },
        { path: 'p', ownerSkill: 'peaks-b' }
      ])
    ).toEqual(['peaks-a', 'peaks-b']);
    expect(
      blockedOwners([
        { path: 'p', ownerSkill: null },
        { path: 'p', ownerSkill: 'a' }
      ])
    ).toEqual([null, 'a']);
    expect(
      blockedOwners([
        { path: 'p', ownerSkill: 'a' },
        { path: 'p', ownerSkill: null }
      ])
    ).toEqual([null, 'a']);
  });

  it('when two owners name the same path, should keep them as separate artifacts', () => {
    // given: a blocked check whose same-path artifacts are owned by two skills
    // when:  the projection records the blocked artifacts
    // then:  each owner keeps its own entry instead of collapsing into one
    const artifact = project([
      streamOf([
        check('rid-collapse', 'qa-handoff', false, {
          ts: '2026-11-01T00:00:00.000Z',
          missing: [
            { path: 'shared.md', ownerSkill: 'peaks-rd' },
            { path: 'shared.md', ownerSkill: 'peaks-qa' }
          ]
        }),
        move('rid-collapse', 'implemented', '2026-11-01T00:00:01.000Z')
      ])
    ]);
    expect(artifact.roles[0]?.blockedArtifacts).toEqual([
      { path: 'shared.md', ownerSkill: 'peaks-qa', count: 1 },
      { path: 'shared.md', ownerSkill: 'peaks-rd', count: 1 }
    ]);
  });

  it('when one blocked event repeats an owner and path, should accumulate its count', () => {
    // given: a blocked check naming the same owner and path twice
    // when:  the projection records the blocked artifacts
    // then:  the single entry counts both occurrences
    const artifact = project([
      streamOf([
        check('rid-repeat', 'qa-handoff', false, {
          ts: '2026-11-01T00:00:00.000Z',
          missing: [
            { path: 'same.md', ownerSkill: 'peaks-rd' },
            { path: 'same.md', ownerSkill: 'peaks-rd' }
          ]
        }),
        move('rid-repeat', 'implemented', '2026-11-01T00:00:01.000Z')
      ])
    ]);

    expect(artifact.roles[0]?.blockedArtifacts).toEqual([
      { path: 'same.md', ownerSkill: 'peaks-rd', count: 2 }
    ]);
  });
});
