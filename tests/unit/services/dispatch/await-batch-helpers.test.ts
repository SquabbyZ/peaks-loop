// tests/unit/services/dispatch/await-batch-helpers.test.ts
//
// The per-slot half of awaitBatch: dispatch-record reading, slot seeding,
// terminal status mapping, the no-progress watchdog, the tick sleep and the
// per-dispatch result/note rendering.
//
// Dimensions:
//   - behavior:    statuses, notes, durations, sorting and watchdog predicates
//   - integration: defaultReadOutcome over real record files on disk
//   - a11y:        unreadable records and per-IDE notes stay readable strings
//   - render:      omitted — results are data objects, not a rendered view

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildBatchResults,
  createSlotTable,
  defaultReadOutcome,
  hasNoProgress,
  pollSlotsOnce,
  sleepTick,
  type AwaitBatchSlot,
  type AwaitBatchSlotTable
} from '../../../../src/services/dispatch/await-batch-helpers.js';

declareDimensions(
  'tests/unit/services/dispatch/await-batch-helpers.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'results are plain data objects, not a rendered view' }]
);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-await-batch-helpers-'));
  dirs.push(dir);
  return dir;
}

function recordFile(payload: unknown): string {
  const path = join(makeDir(), 'record.json');
  writeFileSync(path, JSON.stringify(payload), 'utf8');
  return path;
}

function makeSlot(recordPath: string, overrides: Partial<AwaitBatchSlot> = {}): AwaitBatchSlot {
  return {
    recordPath,
    status: 'timeout',
    note: null,
    finishedAt: null,
    lastProgress: 0,
    ...overrides
  };
}

function makeTable(entries: Array<[number, AwaitBatchSlot]>, startedAt = 100): AwaitBatchSlotTable {
  return { startedAt, slots: new Map(entries), lastProgressAt: new Map() };
}

describe('Scenario: behavior — dispatch records are read defensively', () => {
  it('when the path is empty or missing, should answer null status and outcome', () => {
    // given: an empty path and a path that does not exist
    // when: each record is read
    // then: both return null fields without throwing
    expect(defaultReadOutcome('')).toEqual({ status: null, outcome: null });
    expect(defaultReadOutcome(join(makeDir(), 'missing.json'))).toEqual({
      status: null,
      outcome: null
    });
  });

  it('when the record carries string status and outcome, should return both', () => {
    // given: a JSON record with string status and outcome fields
    // when: the record is read
    // then: both string values are returned
    const path = recordFile({ status: 'done', outcome: 'all green' });
    expect(defaultReadOutcome(path)).toEqual({ status: 'done', outcome: 'all green' });
  });

  it('when record fields are not strings, should coerce each independently to null', () => {
    // given: records whose status and outcome are numbers or absent
    // when: each record is read
    // then: only the string fields survive
    expect(defaultReadOutcome(recordFile({ status: 7, outcome: 8 }))).toEqual({
      status: null,
      outcome: null
    });
    expect(defaultReadOutcome(recordFile({ status: 'failed', outcome: null }))).toEqual({
      status: 'failed',
      outcome: null
    });
  });

  it('when the record is unreadable or malformed, should return null fields', () => {
    // given: a malformed JSON file and a directory path
    // when: each is read
    // then: both return null fields rather than throwing
    const bad = join(makeDir(), 'bad.json');
    writeFileSync(bad, '{not json', 'utf8');
    expect(defaultReadOutcome(bad)).toEqual({ status: null, outcome: null });
    expect(defaultReadOutcome(makeDir())).toEqual({ status: null, outcome: null });
  });
});

describe('Scenario: behavior — slot tables are seeded per record path', () => {
  it('when record paths are supplied, should seed timeout slots and progress times', () => {
    // given: two record paths, a sparse array and an empty list
    // when: slot tables are created
    // then: each slot starts as timeout with the progress map at the start time
    const table = createSlotTable(['a', 'b'], 100);
    expect(table.startedAt).toBe(100);
    expect(table.slots.size).toBe(2);
    expect(table.slots.get(0)).toEqual({
      recordPath: 'a',
      status: 'timeout',
      note: null,
      finishedAt: null,
      lastProgress: 0
    });
    expect(table.lastProgressAt.get(1)).toBe(100);
    const sparse = createSlotTable(new Array<string>(1), 50);
    expect(sparse.slots.get(0)?.recordPath).toBe('');
    expect(createSlotTable([], 0).slots.size).toBe(0);
  });
});

describe('Scenario: behavior — one poll maps terminal statuses and notes', () => {
  it('when slots report mixed outcomes, should mark terminal ones and keep pending ones open', () => {
    // given: eight slots covering done, success, failed with and without reason, cancelled, stale, running and null
    // when: pollSlotsOnce runs once at time 1005
    // then: terminal slots carry their mapped status and note and pending ones remain timeout
    const table = createSlotTable(
      ['done', 'success', 'failed', 'failed-empty', 'cancelled', 'stale', 'running', 'missing'],
      1000
    );
    const outcomes: Record<string, string> = {
      done: 'done',
      success: 'success',
      failed: 'failed',
      'failed-empty': 'failed',
      cancelled: 'cancelled',
      stale: 'stale',
      running: 'running',
      missing: 'missing'
    };
    const allDone = pollSlotsOnce(
      table,
      (path) => (path === 'missing' ? null : (outcomes[path] ?? null)),
      (path) => ({
        status: path === 'failed' || path === 'failed-empty' ? 'failed' : null,
        outcome: path === 'failed' ? 'boom' : null
      }),
      () => 1005
    );
    expect(allDone).toBe(false);
    expect(table.slots.get(0)).toMatchObject({ status: 'done', note: null, finishedAt: 1005 });
    expect(table.slots.get(1)).toMatchObject({ status: 'done', note: null, finishedAt: 1005 });
    expect(table.slots.get(2)).toMatchObject({
      status: 'failed',
      note: 'boom',
      finishedAt: 1005
    });
    expect(table.slots.get(3)).toMatchObject({
      status: 'failed',
      note: null,
      finishedAt: 1005
    });
    expect(table.slots.get(4)).toMatchObject({
      status: 'cancelled',
      note: null,
      finishedAt: 1005
    });
    expect(table.slots.get(5)).toMatchObject({
      status: 'timeout',
      note: 'stale',
      finishedAt: 1005
    });
    expect(table.slots.get(6)).toMatchObject({ status: 'timeout', finishedAt: null });
    expect(table.slots.get(7)).toMatchObject({ status: 'timeout', finishedAt: null });
    expect(table.lastProgressAt.get(0)).toBe(1005);
    expect(table.lastProgressAt.get(6)).toBe(1000);
    expect(table.lastProgressAt.get(7)).toBe(1000);
  });

  it('when a slot is already finished, should skip reading it on later polls', () => {
    // given: a two-slot table whose first slot finished on the first poll
    // when: a second poll runs with different outcomes
    // then: the finished slot is not read again and the second slot finishes
    const table = createSlotTable(['a', 'b'], 0);
    let reads = 0;
    expect(
      pollSlotsOnce(
        table,
        (path) => {
          reads += 1;
          return path === 'a' ? 'done' : 'running';
        },
        () => ({ status: null, outcome: null }),
        () => 10
      )
    ).toBe(false);
    expect(table.slots.get(0)?.finishedAt).toBe(10);
    reads = 0;
    const second = pollSlotsOnce(
      table,
      (path) => {
        reads += 1;
        return path === 'a' ? 'failed' : 'done';
      },
      () => ({ status: 'failed', outcome: 'ignored' }),
      () => 20
    );
    expect(second).toBe(true);
    expect(reads).toBe(1);
    expect(table.slots.get(0)?.status).toBe('done');
    expect(table.slots.get(1)).toMatchObject({ status: 'done', finishedAt: 20 });
  });

  it('when there are no slots, should report the batch as all done', () => {
    // given: an empty slot table
    // when: pollSlotsOnce runs
    // then: allDone is true and no read occurs
    const empty = createSlotTable([], 0);
    expect(
      pollSlotsOnce(
        empty,
        () => null,
        () => ({ status: null, outcome: null }),
        () => 1
      )
    ).toBe(true);
  });
});

describe('Scenario: behavior — the no-progress watchdog', () => {
  it('when no slots exist, should report no stall', () => {
    // given: an empty slot table
    // when: hasNoProgress is evaluated
    // then: the predicate is false despite every() over an empty list
    expect(hasNoProgress(createSlotTable([], 0), () => 0, 10)).toBe(false);
  });

  it('when a live slot is within or past the budget, should toggle on the elapsed time', () => {
    // given: one live slot that started at 100 ms
    // when: it is checked before and at the ten-millisecond budget
    // then: it is not stalled until the elapsed time reaches the budget
    const table = createSlotTable(['a'], 100);
    expect(hasNoProgress(table, () => 105, 10)).toBe(false);
    expect(hasNoProgress(table, () => 110, 10)).toBe(true);
  });

  it('when a slot is finished or lacks a progress entry, should use finishedAt and startedAt', () => {
    // given: a finished slot and a slot whose progress time was never recorded
    // when: hasNoProgress is evaluated
    // then: a finished slot is stalled and the fallback start time drives the budget
    const finished = createSlotTable(['a'], 100);
    const slot = finished.slots.get(0);
    if (slot === undefined) throw new Error('expected a seeded slot');
    slot.finishedAt = 100;
    expect(hasNoProgress(finished, () => 100, 100)).toBe(true);
    const fallback = createSlotTable(['a'], 100);
    fallback.lastProgressAt.delete(0);
    expect(hasNoProgress(fallback, () => 105, 10)).toBe(false);
    expect(hasNoProgress(fallback, () => 110, 10)).toBe(true);
  });

  it('when sleepTick schedules a tick, should wait for the 50 ms callback', async () => {
    // given: a scheduler that records its delay and exposes the callback
    // when: the callback fires and the returned promise is awaited
    // then: the scheduled delay is 50 ms and the promise resolves
    let scheduled: () => void = () => undefined;
    let delay = 0;
    const pending = sleepTick((callback, ms) => {
      scheduled = callback;
      delay = ms;
    });
    expect(delay).toBe(50);
    scheduled();
    await pending;
    expect(delay).toBe(50);
  });
});

describe('Scenario: behavior — batch results render notes per IDE', () => {
  it('when no note prefix is given, should surface each slot note raw', () => {
    // given: four slots in a table with one unfinished entry
    // when: results are built without a note prefix
    // then: notes are the raw slot notes and the unfinished slot uses the timeout budget
    const table = makeTable([
      [0, makeSlot('done', { status: 'done', finishedAt: 130 })],
      [1, makeSlot('failed', { status: 'failed', note: 'boom', finishedAt: 120 })],
      [2, makeSlot('stale', { status: 'timeout', note: 'stale', finishedAt: 140 })],
      [3, makeSlot('pending')]
    ]);
    const results = buildBatchResults(table, undefined, 50);
    expect(results.map((result) => result.dispatchIndex)).toEqual([0, 1, 2, 3]);
    expect(results.map((result) => result.note)).toEqual([null, 'boom', 'stale', null]);
    expect(results.map((result) => result.durationMs)).toEqual([30, 20, 40, 50]);
  });

  it('when a note prefix is given, should label timeout, failed and stale outcomes', () => {
    // given: six slots inserted out of index order with every note shape
    // when: results are built with the codex prefix
    // then: the results sort by dispatch index and each note follows the legacy shape
    const table = makeTable([
      [2, makeSlot('pending')],
      [0, makeSlot('failed', { status: 'failed', note: 'boom', finishedAt: 120 })],
      [1, makeSlot('failed-null', { status: 'failed', note: null, finishedAt: 125 })],
      [3, makeSlot('failed-empty', { status: 'failed', note: '', finishedAt: 126 })],
      [4, makeSlot('cancelled', { status: 'cancelled', note: null, finishedAt: 127 })],
      [5, makeSlot('stale', { status: 'timeout', note: 'stale', finishedAt: 128 })]
    ]);
    const results = buildBatchResults(table, 'codex', 50);
    expect(results.map((result) => result.dispatchIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(results.map((result) => result.note)).toEqual([
      'codex — boom',
      'codex',
      'codex (timeout)',
      'codex',
      'codex',
      'codex — stale'
    ]);
    expect(results.map((result) => result.durationMs)).toEqual([20, 25, 50, 26, 27, 28]);
  });
});
