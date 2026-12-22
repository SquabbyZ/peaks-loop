// tests/unit/services/dispatch/stage-enum.test.ts
//
// Coverage for the bounded swarm stage vocabulary: listed labels, the type
// guard's string/non-string branches, and normalizeStage's null/undefined,
// non-string, blank, padded, valid and unknown inputs.
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — the enum and validators are pure in-memory helpers with no
//                 fs, subprocess, network or env boundary
//   a11y        — no user-facing surface: returns typed labels/booleans and
//                 emits no message or exit code

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_STAGE_LABELS,
  STAGE_LABELS,
  isStageLabel,
  normalizeStage
} from '../../../../src/services/dispatch/stage-enum.js';

declareDimensions(
  'tests/unit/services/dispatch/stage-enum.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory enum and validators; no fs, subprocess, network or env boundary'
    },
    {
      dim: 'a11y',
      reason: 'returns typed labels and booleans only; emits no user-facing message or exit code'
    }
  ]
);

describe('render — stage vocabulary constants', () => {
  it('when the stage labels are read, should expose the ordered eight-label vocabulary', () => {
    // given: the exported label list and default alias
    // when: both are inspected
    // then: the exact ordered labels are present and the default aliases the same list
    expect(STAGE_LABELS).toEqual([
      'intake',
      'planning',
      'gathering',
      'analyzing',
      'writing',
      'testing',
      'reviewing',
      'finalizing'
    ]);
    expect(DEFAULT_STAGE_LABELS).toBe(STAGE_LABELS);
    expect(DEFAULT_STAGE_LABELS).toHaveLength(8);
  });
});

describe('behavior — isStageLabel branches', () => {
  it('when given each listed label, should accept it as a stage label', () => {
    // given: every label in the vocabulary
    // when: isStageLabel runs on each
    // then: every member is accepted
    for (const label of STAGE_LABELS) {
      expect(isStageLabel(label)).toBe(true);
    }
  });

  it('when given a near-miss or padded string, should reject it', () => {
    // given: unknown, differently cased, and whitespace-padded strings
    // when: isStageLabel runs on each
    // then: none matches exactly
    for (const value of ['awaiting-coffee', 'Planning', ' planning ', '', 'planning\n']) {
      expect(isStageLabel(value)).toBe(false);
    }
  });

  it('when given a non-string value, should reject it without throwing', () => {
    // given: numbers, null, undefined, plain objects, arrays, booleans, and boxed strings
    // when: isStageLabel runs on each
    // then: every non-string is rejected
    const nonStrings: readonly unknown[] = [
      1,
      null,
      undefined,
      { label: 'planning' },
      ['planning'],
      true,
      new String('planning')
    ];
    for (const value of nonStrings) {
      expect(isStageLabel(value)).toBe(false);
    }
  });
});

describe('behavior — normalizeStage branches', () => {
  it('when given null or undefined, should return null', () => {
    // given: the two absent-value inputs
    // when: normalizeStage runs
    // then: both return null
    expect(normalizeStage(null)).toBeNull();
    expect(normalizeStage(undefined)).toBeNull();
  });

  it('when given a non-string at runtime, should return null', () => {
    // given: a number passed through the string-typed seam
    // when: normalizeStage runs
    // then: the runtime type guard returns null
    expect(normalizeStage(42 as unknown as string)).toBeNull();
    expect(normalizeStage({} as unknown as string)).toBeNull();
  });

  it('when given a blank or whitespace-only string, should return null', () => {
    // given: empty, space, and tab/newline strings
    // when: normalizeStage runs
    // then: every blank value normalizes to null
    for (const value of ['', '   ', '\t\n']) {
      expect(normalizeStage(value)).toBeNull();
    }
  });

  it('when given a listed label with surrounding whitespace, should return the trimmed label', () => {
    // given: exact and padded spellings of listed labels
    // when: normalizeStage runs
    // then: both normalize to the canonical label
    expect(normalizeStage('planning')).toBe('planning');
    expect(normalizeStage('  planning  ')).toBe('planning');
    expect(normalizeStage('\tfinalizing\n')).toBe('finalizing');
    for (const label of STAGE_LABELS) {
      expect(normalizeStage(` ${label} `)).toBe(label);
    }
  });

  it('when given an unknown or differently cased label, should return null', () => {
    // given: unknown, wrong-case, and numeric strings
    // when: normalizeStage runs
    // then: each fails the membership check and returns null
    for (const value of ['awaiting-coffee', 'PLANNING', '123', 'plan ning']) {
      expect(normalizeStage(value)).toBeNull();
    }
  });
});
