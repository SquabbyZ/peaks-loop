// tests/unit/observability/first-pass-projection.test.ts
//
// WHY THIS FILE EXISTS. The first-pass rate was previously measured by
// treating an absent `prereqOk` as a blocked transition, which overstated RD
// blockage by roughly ninety times. The projection under test separates the
// two emitted shapes by the `prereqEvaluated` marker, so a key is blocked
// only when a check actually said no. These tests pin that partition, the
// owner attribution, the verdict thresholds' negative control, and byte
// stability. The frozen 2026-12-02 table anchors the rates the design record
// published.
//
// Dimensions:
//   - behavior:    the measured/unmeasured partition and the verdict
//   - render:      the artifact's stable JSON shape and ordering
//   - integration: the recorded streams classify without loss
//   - a11y:        OMITTED — the module renders no human-facing surface

import { afterEach, describe, expect, it } from 'vitest';

import {
  projectFirstPass,
  type FirstPassBaseline,
  type FirstPassStream
} from '~/src/services/observability/first-pass-projection.js';
import type { ObservabilityEvent } from '~/src/services/observability/observability-service.js';
import {
  readFirstPassStreams,
  readFirstPassStreamsFromFiles
} from '~/src/services/observability/first-pass-source.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  baselineOf,
  check,
  cleanupRoots,
  frozenHistoricStream,
  legacy,
  makeRoot,
  move,
  seedStream,
  streamOf
} from './first-pass-fixture.js';

declareDimensions(
  'tests/unit/observability/first-pass-projection.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the projection returns a structure; it renders no surface' }]
);

const SCOPE = { from: null, to: null } as const;

function project(
  streams: readonly FirstPassStream[],
  baseline: FirstPassBaseline | null = null
): ReturnType<typeof projectFirstPass> {
  return projectFirstPass({ streams, scope: SCOPE, baseline });
}

function passingKeys(role: string, count: number, passCount: number): ObservabilityEvent[] {
  const events: ObservabilityEvent[] = [];
  for (let i = 0; i < count; i += 1) {
    const rid = `key-${role}-${String(i)}`;
    const ts = new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();
    events.push(check(rid, 'qa-handoff', i < passCount, { role, ts }));
    if (i >= passCount) {
      // A later event for the same key and stream keeps the block measured
      // rather than session-ended.
      events.push(
        move(rid, 'qa-handoff', new Date(Date.UTC(2026, 11, 1, 0, 0, i, 1)).toISOString(), { role })
      );
    }
  }
  return events;
}

afterEach(cleanupRoots);

describe('Scenario: behavior — the marker separates check events from move events', () => {
  it('when a move event precedes the check for a key, should measure the check and not the move', () => {
    // given: one key whose stream records a state move and then a passing prerequisite check
    // when:  the projection runs over the stream
    // then:  the key is measured once as a first pass and nothing is unmeasured
    const artifact = project([
      streamOf([
        move('rid-a', 'qa-handoff', '2026-12-02T00:00:00.000Z'),
        check('rid-a', 'qa-handoff', true, { ts: '2026-12-02T00:00:01.000Z' })
      ])
    ]);

    expect(artifact.measured).toEqual({ events: 1, keys: 1 });
    expect(artifact.unmeasured).toEqual({ events: [], keys: [] });
    expect(artifact.roles).toEqual([
      expect.objectContaining({ role: 'rd', keys: 1, firstPass: 1, blocked: 0, firstPassRate: 1 })
    ]);
  });

  it('when a legacy event carries a boolean prereqOk, should measure it without the marker', () => {
    // given: a pre-marker event with a boolean prereqOk and no prereqEvaluated field
    // when:  the projection runs over the stream
    // then:  the key is measured and its pass counts as a first pass
    const artifact = project([streamOf([legacy('rid-legacy', 'qa-handoff', true)])]);

    expect(artifact.measured.keys).toBe(1);
    expect(artifact.roles[0]?.firstPass).toBe(1);
    expect(artifact.unmeasured).toEqual({ events: [], keys: [] });
  });

  it('when a key has only move events, should report it as unmeasured rather than blocked', () => {
    // given: two keys that recorded state moves but never ran the prerequisite check
    // when:  the projection runs over the stream
    // then:  both keys land in prereq-not-evaluated, not in a role's blocked count
    const artifact = project([
      streamOf([
        move('rid-move-1', 'qa-handoff', '2026-12-02T00:00:00.000Z'),
        move('rid-move-2', 'verdict-issued', '2026-12-02T00:00:01.000Z', { role: 'qa' })
      ])
    ]);

    expect(artifact.measured.keys).toBe(0);
    expect(artifact.roles).toEqual([]);
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'prereq-not-evaluated', count: 2 }]);
    expect(artifact.unmeasured.events).toEqual([]);
    expect(artifact.verdict).toBe('insufficient-data');
  });

  it('when the first check is blocked and the stream continues, should count it blocked and attribute its missing artifacts', () => {
    // given: a blocked check naming two missing artifacts, followed by another event for the same slice
    // when:  the projection runs over the stream
    // then:  the key is measured blocked and each missing artifact carries its owning skill
    const artifact = project([
      streamOf([
        check('rid-blocked', 'qa-handoff', false, {
          ts: '2026-12-02T00:00:00.000Z',
          missing: [
            { path: 'rd/code-review-rid-blocked.md', ownerSkill: 'peaks-rd' },
            { path: 'audit/security-rid-blocked.md', ownerSkill: 'peaks-security-audit' }
          ]
        }),
        move('rid-blocked', 'implemented', '2026-12-02T00:00:01.000Z')
      ])
    ]);

    expect(artifact.measured).toEqual({ events: 1, keys: 1 });
    expect(artifact.roles[0]).toEqual(
      expect.objectContaining({
        role: 'rd',
        keys: 1,
        firstPass: 0,
        blocked: 1,
        firstPassRate: 0,
        blockedArtifacts: [
          { path: 'audit/security-rid-blocked.md', ownerSkill: 'peaks-security-audit', count: 1 },
          { path: 'rd/code-review-rid-blocked.md', ownerSkill: 'peaks-rd', count: 1 }
        ]
      })
    );
  });

  it('when the first check is blocked and no later event follows in its stream, should report session-ended', () => {
    // given: a blocked check with no later event for the same slice in the same stream
    // when:  the projection runs over the stream
    // then:  the outcome is unmeasured as session-ended instead of asserted as blocked
    const artifact = project([streamOf([check('rid-ended', 'qa-handoff', false)])]);

    expect(artifact.measured.keys).toBe(0);
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'session-ended', count: 1 }]);
    expect(artifact.unmeasured.events).toEqual([]);
  });

  it('when an event names no slice, should count it as rid-missing', () => {
    // given: a slice-transition event whose sliceRid is absent
    // when:  the projection runs over the stream
    // then:  the event is reported as rid-missing and never silently dropped
    const base = check('rid-drop', 'qa-handoff', true) as unknown as Record<string, unknown>;
    delete base['sliceRid'];
    const artifact = project([streamOf([base as unknown as ObservabilityEvent])]);

    expect(artifact.measured.keys).toBe(0);
    expect(artifact.unmeasured.events).toEqual([{ reason: 'rid-missing', count: 1 }]);
    expect(artifact.unmeasured.keys).toEqual([]);
  });

  it('when an event has no detail.to, should report unkeyable-event and keep it out of the key share', () => {
    // given: thirty measured keys plus ten events that cannot form a key
    // when:  the projection runs over the stream
    // then:  the ten events are event-level unmeasured and the key share stays zero
    const events = passingKeys('rd', 30, 30);
    for (let i = 0; i < 10; i += 1) {
      const keyless = check(`keyless-${String(i)}`, 'qa-handoff', true);
      delete keyless.detail['to'];
      events.push(keyless);
    }
    const artifact = project([streamOf(events)]);

    expect(artifact.measured.keys).toBe(30);
    expect(artifact.unmeasured.events).toEqual([{ reason: 'unkeyable-event', count: 10 }]);
    expect(artifact.unmeasured.keys).toEqual([]);
    expect(artifact.verdict).toBe('hold');
  });
});

describe('Scenario: behavior — ordering uses the numeric instant', () => {
  it('when offsets differ, should rank the earlier instant first even though its string sorts later', () => {
    // given: a passing check at 09:00+08:00 (01:00Z) and a blocked check at 02:00Z
    // when:  the projection runs over the stream
    // then:  the numerically earlier passing check is the first measurable event
    const artifact = project([
      streamOf([
        check('rid-offset', 'qa-handoff', true, { ts: '2026-12-02T09:00:00+08:00' }),
        check('rid-offset', 'qa-handoff', false, { ts: '2026-12-02T02:00:00Z' })
      ])
    ]);

    expect(artifact.measured.keys).toBe(1);
    expect(artifact.roles[0]).toEqual(
      expect.objectContaining({ role: 'rd', keys: 1, firstPass: 1, blocked: 0 })
    );
  });

  it('when the continuation is numerically later but string-earlier, should keep the block measured', () => {
    // given: a blocked check at 09:00+08:00 (01:00Z) and a continuation at 02:00Z
    // when:  the projection runs over the stream
    // then:  the block is continued rather than reported as session-ended
    const artifact = project([
      streamOf([
        check('rid-offset-block', 'qa-handoff', false, { ts: '2026-12-02T09:00:00+08:00' }),
        move('rid-offset-block', 'implemented', '2026-12-02T02:00:00Z')
      ])
    ]);

    expect(artifact.measured.keys).toBe(1);
    expect(artifact.roles[0]).toEqual(expect.objectContaining({ blocked: 1, firstPass: 0 }));
    // The continuation is a move to another state, so it forms its own
    // move-only key; what matters is that the blocked key is not session-ended.
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'prereq-not-evaluated', count: 1 }]);
  });

  it('when a block and its continuation share a millisecond, should keep the block measured', () => {
    // given: a blocked check and a later continuation with the same timestamp
    // when:  the projection runs over the stream
    // then:  the input index proves the continuation and the block is measured
    const ts = '2026-12-02T00:00:00.000Z';
    const artifact = project([
      streamOf([
        check('rid-same-ms', 'qa-handoff', false, { ts }),
        move('rid-same-ms', 'implemented', ts)
      ])
    ]);

    expect(artifact.measured.keys).toBe(1);
    expect(artifact.roles[0]).toEqual(expect.objectContaining({ blocked: 1, firstPass: 0 }));
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'prereq-not-evaluated', count: 1 }]);
  });

  it('when an event timestamp is invalid, should report invalid-timestamp instead of grouping it', () => {
    // given: one keyable check whose timestamp cannot be parsed
    // when:  the projection runs over the stream
    // then:  the event is event-level unmeasured and no key is measured
    const artifact = project([
      streamOf([check('rid-bad-ts', 'qa-handoff', true, { ts: 'not-a-date' })])
    ]);

    expect(artifact.window.events).toBe(1);
    expect(artifact.measured.keys).toBe(0);
    expect(artifact.unmeasured.events).toEqual([{ reason: 'invalid-timestamp', count: 1 }]);
    expect(artifact.unmeasured.keys).toEqual([]);
  });
});

describe('Scenario: behavior — the verdict cannot claim improvement without evidence', () => {
  it('when fewer than thirty keys are measured, should report insufficient-data', () => {
    // given: a window with one measured key and no baseline
    // when:  the projection runs
    // then:  the verdict is insufficient-data, never improve
    const artifact = project([streamOf([check('rid-small', 'qa-handoff', true)])]);

    expect(artifact.verdict).toBe('insufficient-data');
  });

  it('when more than twenty percent of keys are unmeasured, should report insufficient-data', () => {
    // given: thirty measured keys plus ten move-only keys
    // when:  the projection runs
    // then:  the unmeasured share exceeds the spec maximum and the verdict is insufficient-data
    const events = passingKeys('rd', 30, 30);
    for (let i = 0; i < 10; i += 1) {
      events.push(move(`unmeasured-${String(i)}`, 'implemented', stamp(i)));
    }
    const artifact = project([streamOf(events)]);

    expect(artifact.measured.keys).toBe(30);
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'prereq-not-evaluated', count: 10 }]);
    expect(artifact.unmeasured.events).toEqual([]);
    expect(artifact.verdict).toBe('insufficient-data');
  });

  it('when a policy worsens a role rate, should hold and never claim improve', () => {
    // given: thirty measured keys at 60% against a baseline of 90%
    // when:  the projection runs with that baseline
    // then:  the negative delta yields hold, proving the detector can fail to improve
    const artifact = project(
      [streamOf(passingKeys('rd', 30, 18))],
      baselineOf([{ role: 'rd', keys: 30, firstPassRate: 0.9 }])
    );

    expect(artifact.verdict).toBe('hold');
  });

  it('when a policy improves a role rate by the minimum delta, should report improve', () => {
    // given: thirty measured keys at 90% against a baseline of 80%
    // when:  the projection runs with that baseline
    // then:  the ten-point gain clears the spec delta and the verdict is improve
    const artifact = project(
      [streamOf(passingKeys('rd', 30, 27))],
      baselineOf([{ role: 'rd', keys: 30, firstPassRate: 0.8 }])
    );

    expect(artifact.verdict).toBe('improve');
  });
});

describe('Scenario: render — the frozen window reproduces the recorded table', () => {
  it('when the 2026-12-02 window is replayed, should reproduce the recorded per-role first-pass table', () => {
    // given: the frozen fixture holding the recorded qa/rd/prd key counts and the move-only keys
    // when:  the projection runs over it
    // then:  the per-role rates and the unmeasured share match the design record
    const artifact = project([frozenHistoricStream()]);

    expect(artifact.measured.keys).toBe(236);
    expect(artifact.unmeasured.keys).toEqual([{ reason: 'prereq-not-evaluated', count: 179 }]);
    expect(artifact.unmeasured.events).toEqual([]);
    expect(artifact.roles).toEqual([
      {
        role: 'qa',
        keys: 131,
        firstPass: 128,
        blocked: 3,
        firstPassRate: 0.9771,
        blockedArtifacts: []
      },
      {
        role: 'rd',
        keys: 88,
        firstPass: 62,
        blocked: 26,
        firstPassRate: 0.7045,
        blockedArtifacts: []
      },
      {
        role: 'prd',
        keys: 17,
        firstPass: 17,
        blocked: 0,
        firstPassRate: 1,
        blockedArtifacts: []
      }
    ]);
    expect(artifact.verdict).toBe('insufficient-data');
  });

  it('when the same input is projected twice, should produce byte-identical JSON', () => {
    // given: a mixed stream of moves, checks and a blocked check
    // when:  the projection runs twice over the same input
    // then:  the serialized artifacts are byte-identical
    const streams = [
      streamOf([
        move('rid-a', 'qa-handoff', '2026-12-02T00:00:00.000Z'),
        check('rid-a', 'qa-handoff', true, { ts: '2026-12-02T00:00:01.000Z' }),
        check('rid-b', 'verdict-issued', false, {
          role: 'qa',
          ts: '2026-12-02T00:00:02.000Z',
          missing: [{ path: 'qa/report.md', ownerSkill: 'peaks-qa' }]
        }),
        move('rid-b', 'verdict-issued', '2026-12-02T00:00:03.000Z', { role: 'qa' })
      ])
    ];

    const first = JSON.stringify(project(streams));
    const second = JSON.stringify(project(streams));

    expect(first).toBe(second);
  });
});

describe('Scenario: integration — the recorded streams classify without loss', () => {
  it('when an explicit file list is supplied, should read the same stream shape', () => {
    // given: a metrics file written under a temp root
    // when:  the explicit-file reader runs over that path
    // then:  the file is parsed and its key is measured as a first pass
    const path = seedStream(makeRoot(), [check('rid-file', 'qa-handoff', true)]);
    const artifact = project(readFirstPassStreamsFromFiles([path]));

    expect(artifact.measured.keys).toBe(1);
    expect(artifact.roles[0]?.firstPass).toBe(1);
  });

  it('when the repository streams are read, should account for every measured key and role count', () => {
    // given: whatever slice-transition streams this repository records today
    // when:  the projection reads and classifies them
    // then:  role rows sum to the measured keys and measured plus unmeasured fits inside the events seen
    const artifact = project(readFirstPassStreams(process.cwd()));
    const unmeasuredKeys = artifact.unmeasured.keys.reduce((sum, row) => sum + row.count, 0);
    const unmeasuredEvents = artifact.unmeasured.events.reduce((sum, row) => sum + row.count, 0);

    expect(artifact.roles.reduce((sum, row) => sum + row.keys, 0)).toBe(artifact.measured.keys);
    expect(artifact.measured.events).toBeGreaterThanOrEqual(artifact.measured.keys);
    expect(artifact.measured.keys + unmeasuredKeys).toBeLessThanOrEqual(artifact.window.events);
    expect(artifact.measured.events + unmeasuredEvents).toBeLessThanOrEqual(artifact.window.events);
    for (const row of artifact.roles) {
      expect(row.firstPass + row.blocked).toBe(row.keys);
      expect(row.firstPassRate).toBeGreaterThanOrEqual(0);
      expect(row.firstPassRate).toBeLessThanOrEqual(1);
    }
  });
});

describe('Scenario: behavior — role rows order by key count and then by name', () => {
  it('when role key counts tie, should order roles by name rather than first sight', () => {
    // given: a qa key seen first and a prd key seen later, with one key each
    // when:  the projection builds the role rows
    // then:  the name decides the order, not the stream order
    const artifact = project([
      streamOf([
        check('rid-qa', 'qa-handoff', true, { role: 'qa', ts: '2026-12-02T00:00:00.000Z' }),
        check('rid-prd', 'qa-handoff', true, { role: 'prd', ts: '2026-12-02T00:00:01.000Z' })
      ])
    ]);

    expect(artifact.roles.map((row) => row.role)).toEqual(['prd', 'qa']);
  });
});

describe('Scenario: behavior — the unmeasured share sums both key-level reasons', () => {
  it('when both key reasons are present, should count their sum for the verdict', () => {
    // given: thirty measured keys, eight move-only keys and one session-ended block
    // when:  the projection computes the unmeasured share
    // then:  the sum of both reasons pushes the verdict to insufficient-data
    const events = passingKeys('rd', 30, 30);
    for (let i = 0; i < 8; i += 1) {
      events.push(move(`move-only-${String(i)}`, 'implemented', stamp(40 + i)));
    }
    events.push(check('rid-ended', 'qa-handoff', false, { ts: stamp(60) }));
    const artifact = project([streamOf(events)]);

    expect(artifact.unmeasured.keys).toEqual([
      { reason: 'prereq-not-evaluated', count: 8 },
      { reason: 'session-ended', count: 1 }
    ]);
    expect(artifact.verdict).toBe('insufficient-data');
  });
});

function stamp(index: number): string {
  return new Date(Date.UTC(2026, 11, 1, 0, 0, index)).toISOString();
}
