// tests/unit/services/24h-mode/store.test.ts
//
// WHAT THIS PINS. The driver fields are additive: a snapshot written before
// they existed still reads, a snapshot written with them round-trips, and a
// malformed driver is refused by name rather than silently coerced. The
// persisted file is the contract older readers rely on, so the shape written
// to disk is asserted too.
//
// Dimensions covered:
//   - behavior:    legacy read, round-trip and the empty snapshot
//   - render:      the JSON the store writes carries both driver fields
//   - integration: a real project root and a real state file on disk
//   - a11y:        a malformed field is refused with the field named

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  emptySnapshot,
  read24hState,
  stateFileExists,
  write24hState
} from '~/src/services/24h-mode/store';
import type { State24hSnapshot } from '~/src/services/24h-mode/state';

declareDimensions('tests/unit/services/24h-mode/store.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-02-session-24h-store';
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-24h-store-'));
  roots.push(root);
  return root;
}

function snapshot(): State24hSnapshot {
  return {
    ...emptySnapshot(new Date('2026-12-02T08:00:00.000Z')),
    state: '24H_ACTIVE',
    enteredAt: '2026-12-02T10:00:00.000Z',
    enteredFrom: 'USER_CONFIRM',
    attempts: { ...emptySnapshot().attempts, prd_direction_change: 2 },
    driver: 'peaks-code',
    driverSince: '2026-12-02T09:00:00.000Z'
  };
}

interface Persisted {
  driver?: unknown;
  driverSince?: unknown;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('Scenario: behavior — the store keeps legacy snapshots readable', () => {
  it('when a snapshot predates the driver fields, should read both as null', () => {
    // given: a state file written without the driver fields
    // when: the snapshot is read
    // then: the legacy file reads as no driver, with its other fields intact
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    const raw = JSON.parse(readFileSync(written.path, 'utf8')) as Persisted & { state: string };
    delete raw.driver;
    delete raw.driverSince;
    writeFileSync(written.path, JSON.stringify(raw, null, 2), 'utf8');
    const read = read24hState(root, SID);
    expect(read.driver).toBeNull();
    expect(read.driverSince).toBeNull();
    expect(read.state).toBe('24H_ACTIVE');
  });

  it('when the recorded driver is blank, should read it as no driver', () => {
    // given: a state file whose driver is an empty string
    // when: the snapshot is read
    // then: blank reads as null, so it cannot deadlock a state change
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    const raw = JSON.parse(readFileSync(written.path, 'utf8')) as Persisted;
    raw.driver = '   ';
    writeFileSync(written.path, JSON.stringify(raw, null, 2), 'utf8');
    expect(read24hState(root, SID).driver).toBeNull();
  });

  it('when the state file carries an unknown field, should preserve it through a rewrite', () => {
    // given: a state file carrying a field this version does not know
    // when: the snapshot is read and written back
    // then: the forward-compat field survives the round-trip
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    const raw = JSON.parse(readFileSync(written.path, 'utf8')) as Persisted & {
      futureField?: string;
    };
    raw.futureField = 'forward-compat';
    writeFileSync(written.path, JSON.stringify(raw, null, 2), 'utf8');
    write24hState(root, SID, read24hState(root, SID));
    const rewritten = JSON.parse(readFileSync(written.path, 'utf8')) as {
      futureField?: string;
    };
    expect(rewritten.futureField).toBe('forward-compat');
  });

  it('when a driver-carrying snapshot is written and read, should round-trip every field', () => {
    // given: a snapshot with a recorded driver
    // when: it is persisted and read back
    // then: the driver fields and the run survive unchanged
    const root = makeRoot();
    const before = snapshot();
    write24hState(root, SID, before);
    const after = read24hState(root, SID);
    expect(after).toEqual(before);
  });

  it('when no state file exists, should answer an empty snapshot and report the file absent', () => {
    // given: a project with no 24h state file
    // when: the state is read
    // then: the bootstrap snapshot has no driver and the file is reported absent
    const root = makeRoot();
    const read = read24hState(root, SID);
    expect(stateFileExists(root, SID)).toBe(false);
    expect(read.state).toBe('IDLE');
    expect(read.driver).toBeNull();
    expect(read.driverSince).toBeNull();
  });
});

describe('Scenario: render — the persisted JSON carries both driver fields', () => {
  it('should write driver and driverSince as first-class keys', () => {
    // given: a snapshot with a recorded driver
    // when: the store writes it
    // then: the file the next reader parses names both fields
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    const raw = JSON.parse(readFileSync(written.path, 'utf8')) as Persisted;
    expect(raw.driver).toBe('peaks-code');
    expect(raw.driverSince).toBe('2026-12-02T09:00:00.000Z');
  });
});

describe('Scenario: integration — the store uses the canonical session directory', () => {
  it('should place the state file under the session runtime tree', () => {
    // given: a real project root
    // when: the snapshot is written
    // then: the path is the canonical session-scoped one, and it exists
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    expect(written.path.replace(/\\/g, '/')).toContain(`/.peaks/_runtime/${SID}/24h-state.json`);
    expect(stateFileExists(root, SID)).toBe(true);
  });
});

describe('Scenario: a11y — a malformed driver is refused, not coerced', () => {
  it('when driver is not a string, should refuse the snapshot and name the field', () => {
    // given: a persisted snapshot whose driver is a number
    // when: the snapshot is read
    // then: the refusal names the offending field
    const root = makeRoot();
    const written = write24hState(root, SID, snapshot());
    const raw = JSON.parse(readFileSync(written.path, 'utf8')) as Persisted;
    raw.driver = 42;
    writeFileSync(written.path, JSON.stringify(raw, null, 2), 'utf8');
    expect(() => read24hState(root, SID)).toThrow(/24H_STATE_INVALID: driver/);
  });
});
