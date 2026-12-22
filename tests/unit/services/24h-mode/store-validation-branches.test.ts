// tests/unit/services/24h-mode/store-validation-branches.test.ts
//
// Refusal branches of the 24h state store: every malformed identity, counter,
// attempt and root shape is refused by `24H_STATE_INVALID` with the offending
// field named, while valid optional values still read.
//
// Dimensions:
//   - behavior:    each validation arm and its success arm
//   - integration: real state files under a temporary project root
//   - a11y:        the refusal names the field in a human-readable sentence
//   - render:      omitted — the store returns a snapshot, not a rendered view

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  emptySnapshot,
  read24hState,
  STATE_STORE_CONSTANTS,
  write24hState
} from '../../../../src/services/24h-mode/store.js';

declareDimensions(
  'tests/unit/services/24h-mode/store-validation-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the store returns a snapshot object, not a rendered view' }]
);

const SID = '2026-12-22-session-store-validation';
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-store-validation-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function validRaw(root: string): Record<string, unknown> {
  const written = write24hState(root, SID, emptySnapshot(new Date('2026-12-22T00:00:00.000Z')));
  return JSON.parse(readFileSync(written.path, 'utf8')) as Record<string, unknown>;
}

function writeRaw(root: string, body: unknown): void {
  const written = write24hState(root, SID, emptySnapshot());
  writeFileSync(written.path, JSON.stringify(body), 'utf8');
}

function readRefusal(overrides: Record<string, unknown>): string {
  const root = makeRoot();
  const raw = { ...validRaw(root), ...overrides };
  writeRaw(root, raw);
  try {
    read24hState(root, SID);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the snapshot to be refused');
}

describe('Scenario: behavior — the root and identity fields are validated', () => {
  it('when the state file root is not an object, should refuse it', () => {
    // given: state files holding null, an array, a string and a number
    // when: each snapshot is read
    // then: each refusal names the root object requirement
    for (const body of [null, [], 'text', 42]) {
      const root = makeRoot();
      writeRaw(root, body);
      expect(() => read24hState(root, SID)).toThrow('24H_STATE_INVALID: root must be an object');
    }
  });

  it('when the state field is not a known state, should refuse it', () => {
    // given: a snapshot with a numeric state and one with an unknown state name
    // when: each snapshot is read
    // then: both refusals name the state field
    expect(readRefusal({ state: 5 })).toContain('24H_STATE_INVALID: state must be one of');
    expect(readRefusal({ state: 'UNKNOWN' })).toContain('got "UNKNOWN"');
  });

  it('when enteredAt is not a string, should refuse it', () => {
    // given: a snapshot whose enteredAt is a number
    // when: the snapshot is read
    // then: the refusal names enteredAt
    expect(readRefusal({ enteredAt: 123 })).toBe(
      '24H_STATE_INVALID: enteredAt must be an ISO string'
    );
  });

  it('when enteredFrom is invalid, should refuse non-strings and unknown states', () => {
    // given: snapshots whose enteredFrom is a number and an unknown state name
    // when: each is read
    // then: each refusal names enteredFrom
    expect(readRefusal({ enteredFrom: 42 })).toBe(
      '24H_STATE_INVALID: enteredFrom must be a State or null'
    );
    expect(readRefusal({ enteredFrom: 'NOPE' })).toBe(
      '24H_STATE_INVALID: enteredFrom must be a State or null'
    );
  });

  it('when activeSlices is not a string array, should refuse it', () => {
    // given: snapshots whose activeSlices is a string and a mixed array
    // when: each is read
    // then: both refusals name activeSlices
    expect(readRefusal({ activeSlices: 'slices' })).toBe(
      '24H_STATE_INVALID: activeSlices must be string[]'
    );
    expect(readRefusal({ activeSlices: ['ok', 7] })).toBe(
      '24H_STATE_INVALID: activeSlices must be string[]'
    );
  });
});

describe('Scenario: behavior — numeric and nullable fields are validated', () => {
  it('when counters are not integers, should refuse each counter by name', () => {
    // given: snapshots with non-numeric and fractional counters
    // when: each is read
    // then: each refusal names the counter
    expect(readRefusal({ monotonicGuards: 'x' })).toContain('monotonicGuards');
    expect(readRefusal({ monotonicGuards: 1.5 })).toContain('monotonicGuards');
    expect(readRefusal({ autoCompactCount: null })).toContain('autoCompactCount');
    expect(readRefusal({ autoCompactCount: 2.5 })).toContain('autoCompactCount');
    expect(readRefusal({ checkpoints: true })).toContain('checkpoints');
    expect(readRefusal({ checkpoints: -0.5 })).toContain('checkpoints');
  });

  it('when nullable scalar fields have the wrong type, should refuse them', () => {
    // given: snapshots with numeric lastCheckpointAt and exitCondition plus a bad driverSince
    // when: each is read
    // then: each refusal names its field
    expect(readRefusal({ lastCheckpointAt: 99 })).toBe(
      '24H_STATE_INVALID: lastCheckpointAt must be ISO string or null'
    );
    expect(readRefusal({ exitCondition: 99 })).toBe(
      '24H_STATE_INVALID: exitCondition must be string or null'
    );
    expect(readRefusal({ driverSince: 99 })).toBe(
      '24H_STATE_INVALID: driverSince must be ISO string or null'
    );
  });

  it('when nullable fields carry valid values, should accept the snapshot', () => {
    // given: a snapshot with string timestamps, a string condition and a state string array
    // when: the snapshot is read
    // then: the valid values survive unchanged
    const root = makeRoot();
    const raw = {
      ...validRaw(root),
      enteredFrom: 'IDLE',
      activeSlices: ['slice-a'],
      lastCheckpointAt: '2026-12-22T01:00:00.000Z',
      exitCondition: 'done',
      driver: 'peaks-code',
      driverSince: '2026-12-22T00:30:00.000Z',
      checkpoints: 3
    };
    writeRaw(root, raw);
    const read = read24hState(root, SID);
    expect(read.enteredFrom).toBe('IDLE');
    expect(read.activeSlices).toEqual(['slice-a']);
    expect(read.lastCheckpointAt).toBe('2026-12-22T01:00:00.000Z');
    expect(read.exitCondition).toBe('done');
    expect(read.checkpoints).toBe(3);
    expect(STATE_STORE_CONSTANTS.STATE_FILENAME).toBe('24h-state.json');
  });
});

describe('Scenario: a11y — attempts are validated with named fields', () => {
  it('when attempts is not a plain object, should refuse the snapshot', () => {
    // given: snapshots with attempts as an array, null and a string
    // when: each is read
    // then: every shape is refused with the attempts message
    for (const attempts of [[], null, 'none']) {
      expect(readRefusal({ attempts })).toBe('24H_STATE_INVALID: attempts must be an object');
    }
    const root = makeRoot();
    const raw = validRaw(root);
    delete raw.attempts;
    writeRaw(root, raw);
    expect(() => read24hState(root, SID)).toThrow('24H_STATE_INVALID: attempts must be an object');
  });

  it('when attempts has an unknown key, should name the key', () => {
    // given: attempts carrying a key that is not a decision key
    // when: the snapshot is read
    // then: the refusal names the unknown key
    const attempts = { ...emptySnapshot().attempts, unknown_key: 1 };
    expect(readRefusal({ attempts })).toBe(
      '24H_STATE_INVALID: attempts has unknown key unknown_key'
    );
  });

  it('when an attempt count is not a non-negative integer, should refuse it', () => {
    // given: attempt values that are a string, fractional and negative
    // when: each snapshot is read
    // then: each refusal names the attempt key
    const base = emptySnapshot().attempts;
    const cases: unknown[] = ['2', 1.5, -1];
    for (const value of cases) {
      expect(readRefusal({ attempts: { ...base, prd_direction_change: value } })).toBe(
        '24H_STATE_INVALID: attempts.prd_direction_change must be a non-negative integer'
      );
    }
  });
});
