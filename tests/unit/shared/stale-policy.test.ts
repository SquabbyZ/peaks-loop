// tests/unit/shared/stale-policy.test.ts
//
// 4-dimension unit test for the stale-detection helper used by memory and
// retrospective index entries.
//
// Dimensions covered:
//   - behavior:    staleness thresholds, age math, filtering and immutability
//   - render:      annotated entry and result shapes
//   - integration: OMITTED — pure helper with an injectable clock; no fs/env/process boundary
//   - a11y:        OMITTED — no user-visible message, label or exit-code surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  DAY_MS,
  DEFAULT_STALE_DAYS,
  ageInDays,
  applyStalePolicy,
  isStale
} from '../../../src/shared/stale-policy.js';

declareDimensions(
  'tests/unit/shared/stale-policy.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure helper with an injectable clock; no fs, env or process boundary.'
    },
    {
      dim: 'a11y',
      reason: 'it returns structured records only and owns no user-facing message or exit code.'
    }
  ]
);

const NOW = Date.parse('2026-12-22T00:00:00.000Z');

function isoAt(offsetMs: number): string {
  return new Date(NOW + offsetMs).toISOString();
}

describe('behavior — isStale', () => {
  it('when updatedAt is missing, blank or unparseable, should treat the entry as fresh', () => {
    // given: undefined, null, empty and malformed timestamps
    // when: isStale checks each against an injected clock
    // then: every case returns false without throwing
    expect(isStale(undefined, { now: NOW })).toBe(false);
    expect(isStale(null, { now: NOW })).toBe(false);
    expect(isStale('', { now: NOW })).toBe(false);
    expect(isStale('not-a-date', { now: NOW })).toBe(false);
  });

  it('when the age is exactly the threshold, should not be stale but one millisecond past should be', () => {
    // given: timestamps exactly 30 days old and 30 days plus 1ms old
    // when: isStale uses the default threshold
    // then: the boundary is strict greater-than
    expect(isStale(isoAt(-30 * DAY_MS), { now: NOW })).toBe(false);
    expect(isStale(isoAt(-30 * DAY_MS - 1), { now: NOW })).toBe(true);
  });

  it('when a custom threshold is supplied, should compare against that threshold', () => {
    // given: timestamps 2 days old and 1 day plus 1ms old
    // when: isStale is called with a 1-day threshold
    // then: only the older timestamp is stale
    expect(isStale(isoAt(-DAY_MS), { now: NOW, thresholdDays: 1 })).toBe(false);
    expect(isStale(isoAt(-DAY_MS - 1), { now: NOW, thresholdDays: 1 })).toBe(true);
  });

  it('when now is omitted, should default to the current wall clock', () => {
    // given: one timestamp 31 days ago and one just now relative to Date.now
    // when: isStale runs without an injected now
    // then: the older timestamp is stale and the fresh one is not
    expect(isStale(new Date(Date.now() - 31 * DAY_MS).toISOString())).toBe(true);
    expect(isStale(new Date().toISOString())).toBe(false);
  });

  it('when updatedAt lies in the future, should not be stale', () => {
    // given: a timestamp ahead of the injected clock
    // when: isStale checks it
    // then: the negative difference is below the threshold
    expect(isStale(isoAt(DAY_MS), { now: NOW })).toBe(false);
  });
});

describe('behavior — ageInDays', () => {
  it('when updatedAt is missing or unparseable, should return zero days', () => {
    // given: undefined, null, empty and malformed timestamps
    // when: ageInDays measures each
    // then: every case returns 0
    expect(ageInDays(undefined, NOW)).toBe(0);
    expect(ageInDays(null, NOW)).toBe(0);
    expect(ageInDays('', NOW)).toBe(0);
    expect(ageInDays('not-a-date', NOW)).toBe(0);
  });

  it('when the timestamp is in the past, should floor elapsed whole days', () => {
    // given: timestamps 0, 1.9 days and 10 days plus 1 hour old
    // when: ageInDays measures each against the injected clock
    // then: the result floors fractional days
    expect(ageInDays(isoAt(0), NOW)).toBe(0);
    expect(ageInDays(isoAt(-1.9 * DAY_MS), NOW)).toBe(1);
    expect(ageInDays(isoAt(-10 * DAY_MS - 3_600_000), NOW)).toBe(10);
  });

  it('when the timestamp is in the future, should clamp the age at zero', () => {
    // given: a timestamp five days ahead of the injected clock
    // when: ageInDays measures it
    // then: the negative age is clamped to 0
    expect(ageInDays(isoAt(5 * DAY_MS), NOW)).toBe(0);
  });

  it('when now is omitted, should measure against the current wall clock', () => {
    // given: a timestamp ten days and one hour before Date.now
    // when: ageInDays runs without an explicit now
    // then: the reported age is ten days
    const updatedAt = new Date(Date.now() - 10 * DAY_MS - 3_600_000).toISOString();
    expect(ageInDays(updatedAt)).toBe(10);
  });
});

describe('behavior — applyStalePolicy', () => {
  it('when entries mix fresh, stale, future and missing timestamps, should annotate and drop only stale ones', () => {
    // given: entries covering fresh, stale, boundary, future and missing timestamps
    // when: applyStalePolicy runs with an injected clock
    // then: only the stale entry is dropped and every returned entry is annotated
    const entries = [
      { id: 'fresh', updatedAt: isoAt(-DAY_MS) },
      { id: 'stale', updatedAt: isoAt(-31 * DAY_MS) },
      { id: 'boundary', updatedAt: isoAt(-30 * DAY_MS) },
      { id: 'future', updatedAt: isoAt(10 * DAY_MS) },
      { id: 'missing' },
      { id: 'null', updatedAt: null },
      { id: 'empty', updatedAt: '' },
      { id: 'bad', updatedAt: 'not-a-date' }
    ];
    const result = applyStalePolicy(entries, { now: NOW });
    expect(result.totalCount).toBe(8);
    expect(result.droppedCount).toBe(1);
    expect(result.entries.map((e) => e.id)).toEqual([
      'fresh',
      'boundary',
      'future',
      'missing',
      'null',
      'empty',
      'bad'
    ]);
    expect(result.entries.find((e) => e.id === 'fresh')).toMatchObject({
      stale: false,
      ageDays: 1
    });
    expect(result.entries.find((e) => e.id === 'boundary')).toMatchObject({
      stale: false,
      ageDays: 30
    });
    expect(result.entries.find((e) => e.id === 'future')).toMatchObject({
      stale: false,
      ageDays: 0
    });
    expect(result.entries.find((e) => e.id === 'missing')).toMatchObject({
      stale: false,
      ageDays: 0
    });
  });

  it('when includeStale is true, should retain stale entries and report zero dropped', () => {
    // given: a list with one stale and one fresh entry
    // when: applyStalePolicy runs with includeStale true
    // then: both entries remain and the stale one carries stale true
    const entries = [
      { id: 'fresh', updatedAt: isoAt(-DAY_MS) },
      { id: 'stale', updatedAt: isoAt(-31 * DAY_MS) }
    ];
    const result = applyStalePolicy(entries, {
      now: NOW,
      thresholdDays: 30,
      includeStale: true
    });
    expect(result.entries).toHaveLength(2);
    expect(result.droppedCount).toBe(0);
    expect(result.entries.find((e) => e.id === 'stale')).toMatchObject({
      stale: true,
      ageDays: 31
    });
  });

  it('when thresholdDays is narrower, should drop entries past the custom boundary', () => {
    // given: entries two days old and half a day old
    // when: applyStalePolicy runs with a one-day threshold
    // then: only the two-day-old entry is dropped
    const entries = [
      { id: 'old', updatedAt: isoAt(-2 * DAY_MS) },
      { id: 'young', updatedAt: isoAt(-DAY_MS / 2) }
    ];
    const result = applyStalePolicy(entries, { now: NOW, thresholdDays: 1 });
    expect(result.entries.map((e) => e.id)).toEqual(['young']);
    expect(result.droppedCount).toBe(1);
  });

  it('when options are omitted, should use default clock, threshold and exclude stale entries', () => {
    // given: entries 31 days ago and just now relative to Date.now
    // when: applyStalePolicy runs with no options
    // then: default 30-day policy drops the old entry
    const entries = [
      { id: 'old', updatedAt: new Date(Date.now() - 31 * DAY_MS).toISOString() },
      { id: 'new', updatedAt: new Date().toISOString() }
    ];
    const result = applyStalePolicy(entries);
    expect(DEFAULT_STALE_DAYS).toBe(30);
    expect(result.entries.map((e) => e.id)).toEqual(['new']);
    expect(result.droppedCount).toBe(1);
    expect(result.totalCount).toBe(2);
  });

  it('when includeStale is explicitly false, should still filter stale entries', () => {
    // given: a list containing one stale entry
    // when: applyStalePolicy runs with includeStale false
    // then: the stale entry is dropped
    const result = applyStalePolicy([{ id: 'old', updatedAt: isoAt(-31 * DAY_MS) }], {
      now: NOW,
      includeStale: false
    });
    expect(result.entries).toEqual([]);
    expect(result.droppedCount).toBe(1);
  });

  it('when entries are empty, should return empty counts', () => {
    // given: an empty entry list
    // when: applyStalePolicy runs
    // then: all counts are zero
    const result = applyStalePolicy([], { now: NOW });
    expect(result).toEqual({ entries: [], droppedCount: 0, totalCount: 0 });
  });

  it('when annotating entries, should not mutate the input objects', () => {
    // given: a fresh entry object
    // when: applyStalePolicy returns an annotated copy
    // then: the original lacks stale/ageDays and is a different reference
    const original = { id: 'a', updatedAt: isoAt(-2 * DAY_MS) };
    const result = applyStalePolicy([original], { now: NOW });
    expect(result.entries[0]).not.toBe(original);
    expect(original).toEqual({ id: 'a', updatedAt: isoAt(-2 * DAY_MS) });
    expect('stale' in original).toBe(false);
  });
});

describe('render — annotated result shape', () => {
  it('when applyStalePolicy returns, should expose entries, droppedCount and totalCount', () => {
    // given: two entries with one stale
    // when: applyStalePolicy runs
    // then: the result has only the three documented keys
    const result = applyStalePolicy(
      [
        { id: 'a', updatedAt: isoAt(-DAY_MS) },
        { id: 'b', updatedAt: isoAt(-31 * DAY_MS) }
      ],
      { now: NOW }
    );
    expect(Object.keys(result).sort()).toEqual(['droppedCount', 'entries', 'totalCount']);
    expect(Object.keys(result.entries[0] ?? {}).sort()).toEqual([
      'ageDays',
      'id',
      'stale',
      'updatedAt'
    ]);
    expect(DAY_MS).toBe(86_400_000);
  });
});
