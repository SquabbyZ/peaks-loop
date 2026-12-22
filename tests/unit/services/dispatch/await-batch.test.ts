// tests/unit/services/dispatch/await-batch.test.ts
//
// Behaviour coverage for the awaitBatch poll loop itself: empty batches,
// budget clamping, timeout/clamped/no-progress/completed outcomes, the
// production seams, the fail-fast env de-escalation and per-IDE notes.
//
// Dimensions:
//   - behavior:    budget and outcome branches with injected clock seams
//   - integration: real record files, default seams and env-driven module load
//   - a11y:        readable per-IDE notes for failures and timeouts
//   - render:      omitted — results are plain data objects, not a rendered view

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  awaitBatch,
  type AwaitBatchOptions
} from '../../../../src/services/dispatch/await-batch.js';

declareDimensions(
  'tests/unit/services/dispatch/await-batch.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'results are plain data objects, not a rendered view' }]
);

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function clock(step: number): Pick<AwaitBatchOptions, 'now' | 'schedule'> {
  let time = 0;
  return {
    now: () => time,
    schedule: (cb) => {
      time += step;
      cb();
    }
  };
}

describe('Scenario: behavior — zero slots and the budget/outcome matrix', () => {
  it('when dispatchCount or recordPaths is empty, should return an empty completed batch', async () => {
    // given: a zero dispatch count, a negative count and an empty recordPaths list
    // when: awaitBatch runs for each
    // then: each returns no results, zero elapsed time and the resolved timeout defaults
    const zeroCount = await awaitBatch(0, ['rec'], 500, { defaultTimeoutMs: 100, hardCapMs: 50 });
    expect(zeroCount).toEqual({
      results: [],
      outcome: 'completed',
      requestedTimeoutMs: 500,
      effectiveTimeoutMs: 0,
      hardCapMs: 50
    });
    const emptyPaths = await awaitBatch(3, [], undefined, { defaultTimeoutMs: 70 });
    expect(emptyPaths).toEqual({
      results: [],
      outcome: 'completed',
      requestedTimeoutMs: 70,
      effectiveTimeoutMs: 0,
      hardCapMs: 120_000
    });
    const negative = await awaitBatch(-1, ['rec'], 25, { defaultTimeoutMs: 10 });
    expect(negative.outcome).toBe('completed');
    expect(negative.requestedTimeoutMs).toBe(25);
  });

  it('when the requested timeout exceeds the hard cap, should clamp and report clamped', async () => {
    // given: a 500000 ms request capped at 100 ms with a pending slot
    // when: awaitBatch polls until the effective budget elapses
    // then: the budget is clamped to 100 and the outcome is clamped
    const result = await awaitBatch(1, ['rec'], 500_000, {
      defaultTimeoutMs: 1000,
      hardCapMs: 100,
      noProgressMs: 10_000,
      ...clock(30),
      readOutcome: () => 'running',
      readRecord: () => ({ status: null, outcome: null })
    });
    expect(result.outcome).toBe('clamped');
    expect(result.requestedTimeoutMs).toBe(500_000);
    expect(result.effectiveTimeoutMs).toBe(100);
    expect(result.hardCapMs).toBe(100);
    expect(result.results).toEqual([
      {
        dispatchIndex: 0,
        recordPath: 'rec',
        status: 'timeout',
        durationMs: 100,
        note: null
      }
    ]);
  });

  it('when the effective budget elapses unclamped, should report timed-out', async () => {
    // given: an omitted timeout falling back to the default beside a pending slot
    // when: awaitBatch polls until the default 90 ms budget elapses
    // then: the outcome is timed-out with the default budget reported
    const result = await awaitBatch(1, ['rec'], undefined, {
      defaultTimeoutMs: 90,
      noProgressMs: 10_000,
      ...clock(50),
      readOutcome: () => 'running',
      readRecord: () => ({ status: null, outcome: null })
    });
    expect(result.outcome).toBe('timed-out');
    expect(result.requestedTimeoutMs).toBe(90);
    expect(result.effectiveTimeoutMs).toBe(90);
    expect(result.hardCapMs).toBe(120_000);
    expect(result.results[0]?.status).toBe('timeout');
  });

  it('when the requested timeout is negative, should clamp the effective budget to zero', async () => {
    // given: a negative requested timeout
    // when: awaitBatch runs
    // then: no tick is waited and the pending slot is reported timed-out
    const result = await awaitBatch(1, ['rec'], -5, {
      defaultTimeoutMs: 100,
      ...clock(10),
      readOutcome: () => 'running'
    });
    expect(result.effectiveTimeoutMs).toBe(0);
    expect(result.requestedTimeoutMs).toBe(-5);
    expect(result.outcome).toBe('timed-out');
    expect(result.results[0]?.durationMs).toBe(0);
  });

  it('when a window passes without progress, should escalate with no-progress', async () => {
    // given: a pending slot, a 1000 ms budget and a 20 ms no-progress watchdog
    // when: awaitBatch advances the clock in 10 ms ticks
    // then: the watchdog escalates to no-progress before the full deadline
    const result = await awaitBatch(1, ['rec'], 1000, {
      defaultTimeoutMs: 1000,
      noProgressMs: 20,
      ...clock(10),
      readOutcome: () => 'running',
      readRecord: () => ({ status: null, outcome: null })
    });
    expect(result.outcome).toBe('no-progress');
    expect(result.effectiveTimeoutMs).toBe(1000);
    expect(result.results[0]?.status).toBe('timeout');
  });

  it('when a slot finishes after a tick, should report completed with its duration', async () => {
    // given: a slot reporting running first and done on the second poll
    // when: awaitBatch ticks 25 ms and polls again
    // then: the loop stops at completion and reports the done duration
    let polls = 0;
    const result = await awaitBatch(1, ['rec'], 1000, {
      defaultTimeoutMs: 1000,
      noProgressMs: 10_000,
      ...clock(25),
      readOutcome: () => {
        polls += 1;
        return polls === 1 ? 'running' : 'done';
      }
    });
    expect(result.outcome).toBe('completed');
    expect(result.results[0]).toEqual({
      dispatchIndex: 0,
      recordPath: 'rec',
      status: 'done',
      durationMs: 25,
      note: null
    });
  });

  it('when the deadline passes during a poll, should skip the no-progress watchdog', async () => {
    // given: a clock reporting 0 at start and 200 after the first poll against a 100 ms budget
    // when: awaitBatch polls a pending slot
    // then: the re-check skips the watchdog and the loop exits as timed-out
    const times = [0, 0, 200, 200];
    let index = 0;
    const now = (): number => times[Math.min(index++, times.length - 1)] ?? 200;
    const result = await awaitBatch(1, ['rec'], 100, {
      defaultTimeoutMs: 100,
      noProgressMs: 50,
      now,
      schedule: (cb) => cb(),
      readOutcome: () => 'running'
    });
    expect(result.outcome).toBe('timed-out');
    expect(result.effectiveTimeoutMs).toBe(100);
    expect(result.results[0]?.status).toBe('timeout');
  });

  it('when a clamped request completes immediately, should still report clamped', async () => {
    // given: a 2000 ms request capped at 1000 ms and a slot already done
    // when: awaitBatch polls once
    // then: completion wins allReached but the clamp flag still yields clamped
    const result = await awaitBatch(1, ['rec'], 2000, {
      defaultTimeoutMs: 2000,
      hardCapMs: 1000,
      ...clock(10),
      readOutcome: () => 'done'
    });
    expect(result.outcome).toBe('clamped');
    expect(result.results[0]?.status).toBe('done');
  });
});

describe('Scenario: integration — real record files, default seams and env de-escalation', () => {
  it('when only defaultTimeoutMs is provided, should finish through the production seams', async () => {
    // given: a real JSON record file showing status done on disk
    // when: awaitBatch runs with no seam overrides
    // then: the default reader completes the batch with the requested timeout
    const dir = mkdtempSync(join(tmpdir(), 'peaks-await-batch-'));
    dirs.push(dir);
    const record = join(dir, 'record.json');
    writeFileSync(record, JSON.stringify({ status: 'done', outcome: 'finished' }), 'utf8');

    const result = await awaitBatch(1, [record], undefined, { defaultTimeoutMs: 500 });

    expect(result.outcome).toBe('completed');
    expect(result.requestedTimeoutMs).toBe(500);
    expect(result.effectiveTimeoutMs).toBe(500);
    expect(result.results[0]).toMatchObject({ status: 'done', note: null });
  });

  it('when a tick is needed with default scheduler, should wait and then complete', async () => {
    // given: a readOutcome that reports running once and done on the second poll
    // when: awaitBatch uses the real default setTimeout scheduler
    // then: it waits one 50 ms tick and completes
    let polls = 0;
    const result = await awaitBatch(1, ['ghost'], 500, {
      defaultTimeoutMs: 500,
      readOutcome: () => {
        polls += 1;
        return polls === 1 ? 'running' : 'done';
      }
    });
    expect(polls).toBe(2);
    expect(result.outcome).toBe('completed');
    expect(result.results[0]?.status).toBe('done');
  });

  it('when PEAKS_DISPATCH_DISABLE_FAILFAST is truthy, should downgrade failure outcomes', async () => {
    // given: freshly imported modules under the value "1" and "true"
    // when: timed-out, no-progress and clamped batches run
    // then: each outcome is downgraded to completed while slot results stay intact
    vi.resetModules();
    vi.stubEnv('PEAKS_DISPATCH_DISABLE_FAILFAST', '1');
    try {
      const fresh = await import('../../../../src/services/dispatch/await-batch.js');
      const timed = await fresh.awaitBatch(1, ['rec'], 10, {
        defaultTimeoutMs: 10,
        noProgressMs: 1000,
        ...clock(5),
        readOutcome: () => 'running'
      });
      expect(timed.outcome).toBe('completed');
      expect(timed.results[0]?.status).toBe('timeout');
      const stalled = await fresh.awaitBatch(1, ['rec'], 1000, {
        defaultTimeoutMs: 1000,
        noProgressMs: 10,
        ...clock(10),
        readOutcome: () => 'running'
      });
      expect(stalled.outcome).toBe('completed');
      const clamped = await fresh.awaitBatch(1, ['rec'], 100, {
        defaultTimeoutMs: 100,
        hardCapMs: 10,
        noProgressMs: 1000,
        ...clock(5),
        readOutcome: () => 'running'
      });
      expect(clamped.outcome).toBe('completed');
      const done = await fresh.awaitBatch(1, ['rec'], 100, {
        defaultTimeoutMs: 100,
        readOutcome: () => 'done'
      });
      expect(done.outcome).toBe('completed');

      vi.resetModules();
      vi.stubEnv('PEAKS_DISPATCH_DISABLE_FAILFAST', 'true');
      const freshTrue = await import('../../../../src/services/dispatch/await-batch.js');
      const timedTrue = await freshTrue.awaitBatch(1, ['rec'], 10, {
        defaultTimeoutMs: 10,
        noProgressMs: 1000,
        ...clock(5),
        readOutcome: () => 'running'
      });
      expect(timedTrue.outcome).toBe('completed');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('Scenario: a11y — per-IDE notes stay human readable', () => {
  it('when a slot fails or times out with a prefix, should render readable notes', async () => {
    // given: a failed slot with an outcome reason and a pending slot with a timeout
    // when: results are built with the codex and claude-code prefixes
    // then: the failure note carries the reason and the timeout note carries its suffix
    const failed = await awaitBatch(1, ['rec'], 50, {
      defaultTimeoutMs: 50,
      notePrefix: 'codex',
      ...clock(10),
      readOutcome: () => 'failed',
      readRecord: () => ({ status: 'failed', outcome: 'mock failure at leaf-2' })
    });
    expect(failed.results[0]?.note).toBe('codex — mock failure at leaf-2');

    const timedOut = await awaitBatch(1, ['rec'], 10, {
      defaultTimeoutMs: 10,
      noProgressMs: 1000,
      notePrefix: 'claude-code',
      ...clock(10),
      readOutcome: () => 'running'
    });
    expect(timedOut.results[0]?.note).toBe('claude-code (timeout)');
  });
});
