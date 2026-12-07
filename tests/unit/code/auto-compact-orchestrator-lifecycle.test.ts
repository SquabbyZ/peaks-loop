// tests/unit/code/auto-compact-orchestrator-lifecycle.test.ts
//
// Observable lifecycle transitions published from a dispatch attempt, and the
// failure transitions that carry the last active stage. Split out of
// auto-compact-orchestrator.test.ts (5.0.8). Every case is moved verbatim.
//
// Dimensions covered: behavior (stages, failures, envelopes). Omitted: render
// (no rendered output), integration (the real probe lives in the sibling
// files), a11y (error-summary hygiene lives in the sibling a11y file).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { runAutoCompact } from '~/src/services/code/auto-compact-orchestrator';
import {
  getAdapter,
  _resetAdaptersForTesting,
  _setAdapterForTesting
} from '~/src/services/ide/ide-registry';
import { LIFECYCLE_SID, envAtRatio, readLifecycle } from './_auto-compact-orchestrator-helpers.js';

declareDimensions(
  'tests/unit/code/auto-compact-orchestrator-lifecycle.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the lifecycle store renders nothing' },
    { dim: 'integration', reason: 'the real post-compact probe lives in the sibling files' },
    { dim: 'a11y', reason: 'error-summary hygiene lives in the sibling a11y file' }
  ]
);

// File-level safety net: any test that swaps the claude-code adapter via
// `_setAdapterForTesting` MUST be followed by a reset, but vitest runs
// every test file in its own fork so a stray mutation cannot leak into
// another file's tests. This afterEach guards against within-file
// pollution — Case 12 used to rely on per-test `finally`, which leaves a
// window where an assertion failure between set and finally could leave
// the registry in a broken state for the next test in the same file.
afterEach(() => {
  _resetAdaptersForTesting();
});

describe('Scenario: behavior — lifecycle transitions observable from a dispatch attempt', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    projectRoot = '';
  });

  it('when invoked, should Case 5: records the stages the dispatching process can actually prove, in order', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const seen: string[] = [];
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88),
      onLifecycleStage: (stage) => {
        seen.push(stage);
      }
    });

    // The dispatching process can prove exactly these three, in this order.
    // It CANNOT prove verifying/completed — the IDE compacts out-of-process.
    // Slice 2026-09-12-compact-band-policy: at 0.88 (< red line) the
    // claude-code `ide-native` pathway only ARMS its ≥95% PreToolUse
    // hook, so `armed` is the last stage this process can honestly
    // claim. `compacting` here was the defect: a heartbeat nobody sends.
    expect(seen).toEqual(['queued', 'preparing', 'armed']);
    expect(result.ok).toBe(true);
  });

  it('when invoked, should Case 6: does NOT claim verifying or completed merely because dispatch returned', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const seen: string[] = [];
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88),
      onLifecycleStage: (stage) => {
        seen.push(stage);
      }
    });
    expect(seen).not.toContain('verifying');
    expect(seen).not.toContain('completed');

    // The persisted record must rest at `armed` — the honest answer for
    // a dispatch that only registered the ≥95% in-band trigger. It must
    // NOT claim `compacting`, which would promise a heartbeat that the
    // 0.88 band never produces (slice 2026-09-12-compact-band-policy).
    const read = readLifecycle(projectRoot);
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).toBe('armed');
    expect(read.record.stage).not.toBe('compacting');
  });

  it('when invoked, should Case 7: persists runId, triggerRatio and redLine on the record', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.97)
    });
    const read = readLifecycle(projectRoot);
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.runId.length).toBeGreaterThan(0);
    expect(read.record.triggerRatio).toBeCloseTo(0.97, 5);
    expect(read.record.redLine).toBe(true);
    // Nothing has measured a post-compact ratio yet — must be absent.
    expect(read.record.afterRatio).toBeUndefined();
  });

  it('when invoked, should Case 8: preserves the same runId across every transition of one attempt', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runIds = new Set<string>();
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88),
      onLifecycleStage: (_stage, record) => {
        runIds.add(record.runId);
      }
    });
    expect(runIds.size).toBe(1);
  });

  it('when invoked, should Case 9: writes no lifecycle record at all when the run is below threshold', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const seen: string[] = [];
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.1),
      onLifecycleStage: (stage) => {
        seen.push(stage);
      }
    });
    // A skipped run never "queued" anything; publishing `queued` here would
    // make the statusline show a compact that is not happening.
    expect(seen).toEqual([]);
    expect(result.code).toBe('AUTO_COMPACT_SKIP');
    expect(readLifecycle(projectRoot).kind).toBe('missing');
  });
});

describe('Scenario: behavior — failure transitions carry the last active stage', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-fail-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    projectRoot = '';
  });

  it('when invoked, should Case 10: checkpoint/preparation failure records failedAt="preparing"', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88),
      // Test seam: force the checkpoint/plan phase to throw.
      testHooks: { failPreparing: true }
    });

    const read = readLifecycle(projectRoot);
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).toBe('failed');
    expect(read.record.failedAt).toBe('preparing');
    expect(read.record.errorSummary).toContain('disk full');

    // Original error contract preserved: the caller still gets a failure
    // envelope, not a thrown exception, and not a success.
    expect(result.ok).toBe(false);
  });

  it('when invoked, should Case 11: dispatch failure records failedAt="compacting"', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88),
      testHooks: { failCompacting: true }
    });

    const read = readLifecycle(projectRoot);
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).toBe('failed');
    expect(read.record.failedAt).toBe('compacting');
    expect(read.record.errorSummary).toContain('IDE dispatch exploded');
    expect(result.ok).toBe(false);
  });

  it('when invoked, should Case 12: a dispatcher that returns ok:false also records failedAt="compacting"', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        An adapter that opted out of compact returns `ok:false` from the
    //        dispatcher WITHOUT throwing. That is still a failed compact, not a
    //        success, and must not be left looking like a run still in progress.
    //        We keep the env-var so the ratio probe still reads 0.88, and swap only
    //        the compact pathway to 'noop'. Registry reset is handled by the
    //        file-level afterEach above — no per-test finally needed.
    const base = getAdapter('claude-code');
    const optedOut = {
      ...base,
      compact: { ...base.compact, compactPathway: 'noop' }
    } as typeof base;
    _setAdapterForTesting('claude-code', optedOut);

    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    expect(result.ok).toBe(false);

    const read = readLifecycle(projectRoot);
    expect(read.kind).toBe('valid');
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).toBe('failed');
    expect(read.record.failedAt).toBe('compacting');
  });

  it('when invoked, should Case 13: lifecycle write failure never changes the compact return envelope', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Telemetry must not alter threshold or dispatch decisions.
    const withTelemetry = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    const clean = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-nolc-'));
    try {
      const withBrokenTelemetry = await runAutoCompact({
        projectRoot: clean,
        sessionId: LIFECYCLE_SID,
        env: envAtRatio(0.88),
        testHooks: { failLifecycleWrite: true }
      });
      expect(withBrokenTelemetry.ok).toBe(withTelemetry.ok);
      expect(withBrokenTelemetry.code).toBe(withTelemetry.code);
    } finally {
      try {
        rmSync(clean, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  });
});
