// tests/unit/services/quality/quality-waiver.test.ts
//
// Exhaustive verdict coverage for the waiver rule, so a scoped mutation run has a
// target whose branches are all exercised.

import { describe, expect, it } from 'vitest';

import {
  MAX_WAIVER_DAYS,
  waiverFor,
  waiverProblem
} from '../../../../src/services/quality/quality-waiver.js';
import type { QualityWaiver } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T00:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function waiver(overrides: Partial<QualityWaiver> = {}): QualityWaiver {
  return {
    checkId: 'routes',
    owner: 'alice',
    reason: 'preview lag',
    approvedBy: 'bob',
    approvedAt: '2026-12-10T00:00:00.000Z',
    expiresAt: '2026-12-14T00:00:00.000Z',
    ...overrides
  };
}

describe('waiver lookup', () => {
  it('when several waivers exist, should return the one for the check', () => {
    // given: two waivers with different check ids
    // when: the lookup runs
    // then: it returns the matching waiver
    const found = waiverFor(
      [waiver({ checkId: 'style' }), waiver({ checkId: 'routes' })],
      'routes'
    );
    expect(found?.checkId).toBe('routes');
  });

  it('when no waiver matches, should return null', () => {
    // given: a waiver for another check
    // when: the lookup runs
    // then: the answer is null
    expect(waiverFor([waiver({ checkId: 'style' })], 'routes')).toBeNull();
  });
});

describe('waiver validity', () => {
  it('when the dates are unreadable, should name the unreadable date', () => {
    // given: an unreadable approvedAt and an unreadable expiresAt
    // when: the waiver is checked
    // then: both report an unreadable date
    expect(waiverProblem(waiver({ approvedAt: 'not-a-date' }), NOW)).toContain('unreadable');
    expect(waiverProblem(waiver({ expiresAt: 'not-a-date' }), NOW)).toContain('unreadable');
  });

  it('when the waiver expired at now or earlier, should report expired', () => {
    // given: an expiry at exactly now and one in the past
    // when: each waiver is checked
    // then: both are expired
    expect(waiverProblem(waiver({ expiresAt: NOW.toISOString() }), NOW)).toContain('expired');
    expect(waiverProblem(waiver({ expiresAt: '2026-12-11T00:00:00.000Z' }), NOW)).toContain(
      'expired'
    );
  });

  it('when the span is exactly seven days, should accept it', () => {
    // given: an approval and expiry exactly seven days apart
    // when: the waiver is checked
    // then: it is valid
    const approved = new Date(NOW.getTime() - MAX_WAIVER_DAYS * 24 * HOUR_MS + HOUR_MS);
    const expires = new Date(approved.getTime() + MAX_WAIVER_DAYS * 24 * HOUR_MS);
    expect(
      waiverProblem(
        waiver({ approvedAt: approved.toISOString(), expiresAt: expires.toISOString() }),
        NOW
      )
    ).toBeNull();
  });

  it('when the span is longer than seven days, should report the limit', () => {
    // given: an approval and expiry one second longer than seven days
    // when: the waiver is checked
    // then: it exceeds the limit
    const approved = new Date(NOW.getTime() - MAX_WAIVER_DAYS * 24 * HOUR_MS);
    const expires = new Date(approved.getTime() + MAX_WAIVER_DAYS * 24 * HOUR_MS + 1000);
    expect(
      waiverProblem(
        waiver({ approvedAt: approved.toISOString(), expiresAt: expires.toISOString() }),
        NOW
      )
    ).toContain('7-day');
  });

  it('when the owner is blank, should report no owner', () => {
    // given: an empty owner and a whitespace-only owner
    // when: each waiver is checked
    // then: both report no owner
    expect(waiverProblem(waiver({ owner: '' }), NOW)).toContain('owner');
    expect(waiverProblem(waiver({ owner: '   ' }), NOW)).toContain('owner');
  });

  it('when the approver is blank, should report no approver', () => {
    // given: an empty approver
    // when: the waiver is checked
    // then: it reports no approver
    expect(waiverProblem(waiver({ approvedBy: '' }), NOW)).toContain('approver');
  });

  it('when every field is valid, should return null', () => {
    // given: a fully specified, unexpired waiver
    // when: it is checked
    // then: no problem is reported
    expect(waiverProblem(waiver(), NOW)).toBeNull();
  });
});
