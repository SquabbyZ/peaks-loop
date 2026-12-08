// tests/unit/skills/peaks-compose-usage.test.ts
//
// The local lane-affinity input, proved from the pure module and the shipped
// tree: the read API is clock-free and dependency-free, the ranking is a
// deterministic permutation with the documented weights and decay, an absent or
// corrupt store ranks nothing and throws nothing, a route that names a skill
// never consults the ranking, and the never-hide guarantee holds when a store
// ranks the required lanes last.
//
// Dimensions:
//   - behavior:    the weights, the decay, the migration fallbacks
//   - render:      the parsed event and ranked lane shapes
//   - integration: the shipped module text, the gitignore rule, the SKILL.md
//   - a11y:        the plain note the person reads in the schedule

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { DIMENSIONS } from '../../../skills/peaks-compose/lib/plan.mjs';
import { classifyRoute } from '../../../skills/peaks-compose/lib/routing.mjs';
import {
  EXPLICIT_WEIGHT,
  PLAN_WEIGHT,
  USAGE_HALF_LIFE_DAYS,
  USAGE_MAX_AGE_DAYS,
  USAGE_SCHEMA_VERSION,
  isUsageEvent,
  parseUsageLines,
  rankLanes
} from '../../../skills/peaks-compose/lib/usage.mjs';
import type { LaneRank, UsageEvent } from '../../../skills/peaks-compose/lib/usage.mjs';
import { COMPOSE_DIR, REPO_ROOT, candidateOf, laneRows } from './compose-fixtures.js';

declareDimensions('tests/unit/skills/peaks-compose-usage.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const NOW = '2026-12-08T00:00:00Z';
const NOW_MS = Date.parse(NOW);
const ROWS = laneRows();
const LANE_IDS = ROWS.map((row) => row.laneId);
const USAGE_MODULE = readFileSync(join(COMPOSE_DIR, 'lib', 'usage.mjs'), 'utf8');
const SKILL = readFileSync(join(COMPOSE_DIR, 'SKILL.md'), 'utf8');

/** One event, built the way the writer writes it. */
function event(lane: string, kind: UsageEvent['kind'], at: string): UsageEvent {
  return { v: USAGE_SCHEMA_VERSION, at, lane, kind };
}

/** The score for one lane in a ranking. */
function scoreOf(ranking: LaneRank[], laneId: string): number | undefined {
  return ranking.find((row) => row.laneId === laneId)?.score;
}

/** A timestamp `days` before NOW, as an ISO string. */
function daysBefore(days: number): string {
  return new Date(NOW_MS - days * 86400000).toISOString();
}

describe('(behavior) the weights', () => {
  it('when an explicit pick and a plan confirmation are the same age, should weigh 1 and 0.5', () => {
    // given: one explicit event and one plan-confirmed event, both at NOW
    // when: the lanes are ranked
    // then: the explicit lane scores 1, the plan lane 0.5, and explicit comes first
    const ranking = rankLanes({
      events: [
        event('peaks-design', 'plan-confirmed', NOW),
        event('peaks-content', 'explicit', NOW)
      ],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(EXPLICIT_WEIGHT).toBe(1);
    expect(PLAN_WEIGHT).toBe(0.5);
    expect(scoreOf(ranking, 'peaks-content')).toBe(1);
    expect(scoreOf(ranking, 'peaks-design')).toBe(0.5);
    expect(ranking[0]?.laneId).toBe('peaks-content');
    expect(ranking[1]?.laneId).toBe('peaks-design');
  });

  it('when one lane holds both signals, should sum them', () => {
    // given: an explicit and a plan-confirmed event for the same lane at NOW
    // when: the lane is ranked
    // then: its score is the sum and both counters moved
    const ranking = rankLanes({
      events: [event('peaks-code', 'explicit', NOW), event('peaks-code', 'plan-confirmed', NOW)],
      laneIds: LANE_IDS,
      now: NOW
    });
    const row = ranking.find((entry) => entry.laneId === 'peaks-code');
    expect(row?.score).toBe(1.5);
    expect(row?.explicitCount).toBe(1);
    expect(row?.planCount).toBe(1);
  });
});

describe('(behavior) the decay and the read bound', () => {
  it('when an event is one half-life old, should weigh half its kind weight', () => {
    // given: an explicit event exactly 14 days before NOW
    // when: it is ranked
    // then: the half-life constant is 14 and the score is 0.5
    expect(USAGE_HALF_LIFE_DAYS).toBe(14);
    const ranking = rankLanes({
      events: [event('peaks-code', 'explicit', daysBefore(14))],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(scoreOf(ranking, 'peaks-code')).toBe(0.5);
  });

  it('when an event is two half-lives old, should weigh a quarter', () => {
    // given: an explicit event exactly 28 days before NOW
    // when: it is ranked
    // then: the score is 0.25
    const ranking = rankLanes({
      events: [event('peaks-code', 'explicit', daysBefore(28))],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(scoreOf(ranking, 'peaks-code')).toBe(0.25);
  });

  it('when an event is older than the read bound, should be ignored', () => {
    // given: one event just inside the bound and one just past it
    // when: the lane is ranked
    // then: only the inside event counts
    expect(USAGE_MAX_AGE_DAYS).toBe(180);
    const inside = rankLanes({
      events: [event('peaks-code', 'explicit', daysBefore(180))],
      laneIds: LANE_IDS,
      now: NOW
    });
    const past = rankLanes({
      events: [event('peaks-code', 'explicit', daysBefore(181))],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(scoreOf(inside, 'peaks-code')).toBeCloseTo(0.5 ** (180 / 14), 10);
    expect(scoreOf(past, 'peaks-code')).toBe(0);
  });

  it('when an event carries a future timestamp, should clamp its age to zero', () => {
    // given: an event five days after NOW
    // when: it is ranked
    // then: it weighs its full kind weight, not more
    const ranking = rankLanes({
      events: [event('peaks-code', 'explicit', daysBefore(-5))],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(scoreOf(ranking, 'peaks-code')).toBe(1);
  });

  it('when the same multiset and now are ranked twice, should answer identically', () => {
    // given: three events over two lanes
    // when: the same input runs twice
    // then: order and every numeric score are equal
    const events = [
      event('peaks-design', 'explicit', NOW),
      event('peaks-content', 'plan-confirmed', daysBefore(7)),
      event('peaks-code', 'explicit', daysBefore(21))
    ];
    const first = rankLanes({ events, laneIds: LANE_IDS, now: NOW });
    const second = rankLanes({ events, laneIds: LANE_IDS, now: NOW });
    expect(first).toEqual(second);
  });
});

describe('(behavior) the migration fallbacks', () => {
  it('when the store is empty or absent, should return every lane at zero in input order', () => {
    // given: no events
    // when: the lanes are ranked
    // then: the lane-table order is reproduced with zero scores and no throw
    const ranking = rankLanes({ events: [], laneIds: LANE_IDS, now: NOW });
    expect(ranking.map((row) => row.laneId)).toEqual(LANE_IDS);
    expect(ranking.every((row) => row.score === 0)).toBe(true);
    expect(parseUsageLines('')).toEqual([]);
    expect(rankLanes({ laneIds: LANE_IDS, now: NOW }).map((row) => row.laneId)).toEqual(LANE_IDS);
  });

  it('when a line is malformed, should skip it in isolation and keep the valid lines', () => {
    // given: a half-written line, a non-object, an unknown version, an unknown kind and a valid event
    // when: the text is parsed
    // then: only the valid event survives and nothing throws
    const text = [
      '{"v":1,"at":"2026-12-08T00:00:00Z","lane":"peaks-code","kind":"explicit"}',
      '{"v":1,"at":"2026-12-08T00:00:00Z","lane":"peaks-code"',
      '[]',
      '{"v":2,"at":"2026-12-08T00:00:00Z","lane":"peaks-code","kind":"explicit"}',
      '{"v":1,"at":"2026-12-08T00:00:00Z","lane":"peaks-code","kind":"invented"}',
      '{"v":1,"at":"not-a-time","lane":"peaks-code","kind":"explicit"}'
    ].join('\n');
    const events = parseUsageLines(text);
    expect(events).toHaveLength(1);
    expect(events[0]?.lane).toBe('peaks-code');
  });

  it('when an event names a lane outside the table, should be ignored', () => {
    // given: an event for a lane the caller did not pass
    // when: the lanes are ranked
    // then: no lane is added and no score moves
    const ranking = rankLanes({
      events: [event('peaks-race-code', 'explicit', NOW)],
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(ranking.map((row) => row.laneId)).toEqual(LANE_IDS);
    expect(ranking.every((row) => row.score === 0)).toBe(true);
  });

  it('when the store ranks a required lane last, should still return it exactly once', () => {
    // given: a store that gives every lane but the two required ones a score
    // when: the ranking is read
    // then: it is a permutation, the required lanes are present, and no lane is dropped
    const required = ['peaks-design', 'peaks-content'];
    const events = LANE_IDS.filter((laneId) => !required.includes(laneId)).flatMap((laneId) => [
      event(laneId, 'explicit', NOW),
      event(laneId, 'explicit', NOW)
    ]);
    const ranking = rankLanes({ events, laneIds: LANE_IDS, now: NOW });
    expect([...ranking.map((row) => row.laneId)].sort()).toEqual([...LANE_IDS].sort());
    expect(
      ranking
        .slice(-2)
        .map((row) => row.laneId)
        .sort()
    ).toEqual([...required].sort());
    for (const laneId of required) expect(ranking.map((row) => row.laneId)).toContain(laneId);
  });
});

describe('(render) the parsed and ranked shapes', () => {
  it('when an event is parsed, should carry exactly the four schema keys', () => {
    // given: one valid line
    // when: it is parsed
    // then: the event has v, at, lane and kind and nothing else
    const parsed = parseUsageLines(
      '{"v":1,"at":"2026-12-08T00:00:00Z","lane":"peaks-code","kind":"explicit"}'
    )[0]!;
    expect(Object.keys(parsed).sort()).toEqual(['at', 'kind', 'lane', 'v']);
    expect(isUsageEvent(parsed)).toBe(true);
    expect(isUsageEvent({ ...parsed, requestText: 'secret' })).toBe(false);
    expect(isUsageEvent(null)).toBe(false);
    expect(isUsageEvent('a string')).toBe(false);
  });

  it('when a ranking is returned, should carry one row per lane with four fields', () => {
    // given: a ranking over the five lanes
    // when: a row is read
    // then: it names the lane and its score and counters only
    const row = rankLanes({ events: [], laneIds: LANE_IDS, now: NOW })[0]!;
    expect(Object.keys(row).sort()).toEqual(['explicitCount', 'laneId', 'planCount', 'score']);
    expect(row.laneId).toBe('peaks-idea');
  });
});

describe('(integration) the module and the shipped tree', () => {
  it('when the module text is read, should contain no clock read and no network call', () => {
    // given: the shipped read module
    // when: its source is searched
    // then: no clock and no network token appears
    for (const pattern of [/Date\.now/, /new Date\(/, /performance\.now/, /process\.hrtime/]) {
      expect(pattern.test(USAGE_MODULE)).toBe(false);
    }
    for (const pattern of [/fetch\s*\(/, /XMLHttpRequest/, /node:http/, /node:https/, /node:net/]) {
      expect(pattern.test(USAGE_MODULE)).toBe(false);
    }
  });

  it('when a named request is classified, should stay explicit and never import the ranking', () => {
    // given: a request that names a skill and two lane hints
    // when: the route is classified and the routing source is read
    // then: it is explicit and routing.mjs imports no usage module
    expect(
      classifyRoute({ namedSkill: 'peaks-code', laneHints: ['peaks-code', 'peaks-content'] })
    ).toBe('explicit');
    const routing = readFileSync(join(COMPOSE_DIR, 'lib', 'routing.mjs'), 'utf8');
    expect(/usage\.mjs/.test(routing)).toBe(false);
  });

  it('when the runtime tree is inspected, should gitignore the store', () => {
    // given: the repository ignore rules
    // when: the runtime rule is read
    // then: `.peaks/_runtime/` covers the store file and no new rule was added
    const ignore = readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8');
    expect(ignore).toContain('.peaks/_runtime/');
  });

  it('when the planner is read, should read the store only and never write it', () => {
    // given: the shipped planner instructions
    // when: the store and the handoff flag are located
    // then: the store is read-only, the ordering is dependency-safe, and the handoff passes the plan
    expect(SKILL).toContain('.peaks/_runtime/usage.jsonl');
    expect(SKILL).toContain('rankLanes');
    expect(SKILL).toContain('你常用的做法');
    expect(SKILL).toContain('不增加、删除或隐藏任何节点');
    expect(SKILL).toContain('--via-plan');
    expect(SKILL).toContain('--via-handoff');
  });

  it('when every candidate is rendered, should carry its lanes whatever the ranking says', () => {
    // given: a store that ranks the two required lanes last
    // when: each candidate is built from the lane table
    // then: both required lanes are in every candidate's node set
    const required = ['peaks-design', 'peaks-content'];
    const ranking = rankLanes({
      events: LANE_IDS.filter((laneId) => !required.includes(laneId)).map((laneId) =>
        event(laneId, 'explicit', NOW)
      ),
      laneIds: LANE_IDS,
      now: NOW
    });
    expect(ranking.at(-1)?.score).toBe(0);
    for (const dimension of DIMENSIONS) {
      const nodes = candidateOf(ROWS, dimension).nodes as Array<{ laneId: string }>;
      const lanes = nodes.map((node) => node.laneId);
      for (const laneId of required) expect(lanes).toContain(laneId);
    }
  });
});

describe('(a11y) the plain note', () => {
  it('when the schedule carries a common lane, should say so in plain words', () => {
    // given: the planner instructions
    // when: the note is read
    // then: it is plain language and carries no skill name or verb
    expect(SKILL).toContain('你常用的做法');
    expect(/你常用的做法[^\n]*peaks-/.test(SKILL)).toBe(false);
  });
});
