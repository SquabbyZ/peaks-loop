// tests/unit/cli/commands/heartbeat-watch-command.test.ts
//
// `peaks heartbeat watch` pure helpers and record discovery: parsePositiveMs,
// isTerminal, snapshot stale-threshold rendering, and findBatchRecords.
// CLI emission/error paths live in heartbeat-watch-command-action.test.ts.
//
// Dimensions covered: behavior, integration. Render/a11y are omitted here
// because this file asserts pure return values and filesystem discovery only.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  __test__,
  DEFAULT_INTERVAL_MS,
  DEFAULT_STALE_THRESHOLD_MS
} from '../../../../src/cli/commands/heartbeat-watch-command.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-writer.js';

declareDimensions(
  'tests/unit/cli/commands/heartbeat-watch-command.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'this file asserts pure returns, not CLI output' },
    { dim: 'a11y', reason: 'exit codes and error envelopes live in the action test file' }
  ]
);

const SID = 'sid-watch';
const BATCH = 'batch-watch';
const NOW = (): Date => new Date('2026-12-22T12:00:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-heartbeat-watch-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '4.1.0',
    createdAt: '2026-12-22T11:00:00.000Z',
    role: 'rd',
    requestId: 'req-1',
    sessionId: SID,
    prompt: 'watch test',
    toolCall: { name: 'Task', args: {} },
    batchId: BATCH,
    heartbeats: [],
    lastBeatAt: null,
    status: 'queued',
    ...overrides
  };
}

function writeRecordFile(filename: string, value: Record<string, unknown> | string): string {
  const dir = join(ws.path, '.peaks', '_sub_agents', SID);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, filename);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
  return path;
}

function asRecord(overrides: Record<string, unknown> = {}): DispatchRecord {
  return {
    role: 'rd',
    status: 'running',
    heartbeats: [],
    lastBeatAt: null,
    stage: null,
    ...overrides
  } as unknown as DispatchRecord;
}

describe('(behavior) parsing, terminal detection and snapshots', () => {
  it('when parsePositiveMs receives a valid number or undefined, should return the value or fallback', () => {
    // given: undefined, a valid positive integer string, and defaults
    // when:  parsePositiveMs is called
    // then:  the fallback or parsed integer is returned
    expect(__test__.parsePositiveMs(undefined, 123, '--x')).toBe(123);
    expect(__test__.parsePositiveMs('500', 123, '--x')).toBe(500);
    expect(DEFAULT_INTERVAL_MS).toBe(10_000);
    expect(DEFAULT_STALE_THRESHOLD_MS).toBe(300_000);
  });

  it('when parsePositiveMs receives zero, negative, fractional or non-numeric input, should throw', () => {
    // given: invalid positive-integer spellings
    // when:  parsePositiveMs parses each value
    // then:  each throws a message naming the flag and the raw value
    for (const raw of ['0', '-1', '1.5', 'abc', '']) {
      expect(() => __test__.parsePositiveMs(raw, 10, '--interval-ms')).toThrow(
        `--interval-ms must be a positive integer (got ${raw})`
      );
    }
  });

  it('when isTerminal is given records, should require non-empty and all terminal statuses', () => {
    // given: empty, mixed and all-terminal record sets
    // when:  isTerminal classifies each set
    // then:  only non-empty all-terminal sets are terminal
    expect(__test__.isTerminal([])).toBe(false);
    expect(__test__.isTerminal([asRecord({ status: 'running' })])).toBe(false);
    expect(__test__.isTerminal([asRecord({ status: 'done' })])).toBe(true);
    expect(
      __test__.isTerminal([
        asRecord({ status: 'failed' }),
        asRecord({ status: 'cancelled' }),
        asRecord({ status: 'no-execution' })
      ])
    ).toBe(true);
    expect(
      __test__.isTerminal([asRecord({ status: 'done' }), asRecord({ status: 'running' })])
    ).toBe(false);
  });

  it('when snapshot runs with the default threshold, should keep the stale marker and count stale views', () => {
    // given: a record whose last beat is 400s old
    // when:  snapshot renders at the default 300s threshold
    // then:  the line carries the stale marker and stale metadata is reported
    const records = [
      asRecord({ lastBeatAt: '2026-12-22T11:53:20.000Z', heartbeats: [{ progress: 30 }] })
    ];
    const value = __test__.snapshot(records, BATCH, DEFAULT_STALE_THRESHOLD_MS, NOW);
    expect(value.line).toContain('[peaks-heartbeat:batch-watch]');
    expect(value.line).toContain('rd 30% (400s ago)');
    expect(value.line).toContain('⚠ stale');
    expect(value.stale).toMatchObject({ count: 1, thresholdSec: 300, customThresholdSec: 300 });
    expect(value.stale.views[0]?.role).toBe('rd');
    expect(value.summary.running).toBe(1);
  });

  it('when snapshot runs with a higher threshold, should strip stale markers and not count stale views', () => {
    // given: a record whose last beat is older than 300s but under 600s
    // when:  snapshot runs with a 600s threshold
    // then:  the stale marker is removed and stale.count is zero
    const records = [asRecord({ lastBeatAt: '2026-12-22T11:53:20.000Z' })];
    const value = __test__.snapshot(records, BATCH, 600_000, NOW);
    expect(value.line).not.toContain('⚠ stale');
    expect(value.stale).toMatchObject({ count: 0, thresholdSec: 300, customThresholdSec: 600 });
  });

  it('when snapshot runs with a lower threshold, should append stale roles when not already marked', () => {
    // given: two running records 40s and 50s old under a 10s custom threshold
    // when:  snapshot renders the status line
    // then:  the line gains a stale suffix naming both roles in order
    const records = [
      asRecord({ role: 'rd', lastBeatAt: '2026-12-22T11:59:20.000Z' }),
      asRecord({ role: 'qa', lastBeatAt: '2026-12-22T11:59:10.000Z' })
    ];
    const value = __test__.snapshot(records, BATCH, 10_000, NOW);
    expect(value.line).toContain('⚠ stale (rd, qa)');
    expect(value.stale).toMatchObject({ count: 2, customThresholdSec: 10 });
  });

  it('when a lower threshold meets a record already marked stale, should not duplicate the marker', () => {
    // given: a record 400s old under a 60s custom threshold
    // when:  snapshot renders the status line
    // then:  the default renderer's stale marker is kept exactly once
    const records = [asRecord({ lastBeatAt: '2026-12-22T11:53:20.000Z' })];
    const value = __test__.snapshot(records, BATCH, 60_000, NOW);
    expect(value.line.split('⚠ stale').length - 1).toBe(1);
    expect(value.stale.count).toBe(1);
  });

  it('when records are empty or have no heartbeat, should render idle and never-started text', () => {
    // given: an empty record set and a record with no lastBeatAt
    // when:  snapshot renders both
    // then:  counts stay zero and no stale view is reported
    const empty = __test__.snapshot([], BATCH, DEFAULT_STALE_THRESHOLD_MS, NOW);
    expect(empty.line).toBe('[peaks-heartbeat:batch-watch] swarm 0/0 idle');
    expect(empty.summary.total).toBe(0);
    expect(empty.stale.count).toBe(0);
    const noBeat = __test__.snapshot(
      [asRecord({ lastBeatAt: null })],
      BATCH,
      DEFAULT_STALE_THRESHOLD_MS,
      NOW
    );
    expect(noBeat.line).toContain('no beat');
    expect(noBeat.stale.count).toBe(0);
  });
});

describe('(integration) record discovery', () => {
  it('when the session directory is absent, should return no records', () => {
    // given: no .peaks/_sub_agents/<sid> directory
    // when:  findBatchRecords scans for the batch
    // then:  it returns an empty list
    expect(__test__.findBatchRecords(ws.path, SID, BATCH)).toEqual([]);
  });

  it('when dispatch files exist, should return only records matching the batch id', () => {
    // given: two dispatch JSON files (one matching batch) and an ignored text file
    // when:  findBatchRecords scans the session directory
    // then:  only the matching batch record is returned
    writeRecordFile('dispatch-a.json', record({ requestId: 'req-a', batchId: BATCH }));
    writeRecordFile('dispatch-b.json', record({ requestId: 'req-b', batchId: 'other-batch' }));
    writeRecordFile('notes.txt', 'ignored');
    const found = __test__.findBatchRecords(ws.path, SID, BATCH);
    expect(found).toHaveLength(1);
    expect(found[0]?.requestId).toBe('req-a');
  });

  it('when a dispatch file contains invalid JSON, should throw INVALID_RECORD_JSON', () => {
    // given: a malformed dispatch JSON file in the session directory
    // when:  findBatchRecords reads the records
    // then:  the parse error propagates to the caller
    writeRecordFile('dispatch-bad.json', '{');
    expect(() => __test__.findBatchRecords(ws.path, SID, BATCH)).toThrow(
      /Invalid dispatch record JSON/
    );
  });
});
