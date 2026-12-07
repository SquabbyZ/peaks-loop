// tests/unit/code/auto-compact-orchestrator-probe.test.ts
//
// verifying/completed driven by the real post-compact probe, split out of
// auto-compact-orchestrator.test.ts (5.0.8). Every case is moved verbatim.
//
// Dimensions covered: integration (two real probes over one lifecycle record).
// Omitted: render (no rendered output), behavior (the transition matrix lives
// in the sibling lifecycle file), a11y (error-summary hygiene lives in the
// sibling a11y file).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { runAutoCompact } from '~/src/services/code/auto-compact-orchestrator';
import { LIFECYCLE_SID, envAtRatio, readLifecycle } from './_auto-compact-orchestrator-helpers.js';

declareDimensions(
  'tests/unit/code/auto-compact-orchestrator-probe.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'the lifecycle store renders nothing' },
    { dim: 'behavior', reason: 'the transition matrix lives in the sibling lifecycle file' },
    { dim: 'a11y', reason: 'error-summary hygiene lives in the sibling a11y file' }
  ]
);

describe('Scenario: integration — verifying/completed driven by the real post-compact probe', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-post-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    projectRoot = '';
  });

  it('when invoked, should Case 14: the next probe measures a dropped ratio and completes the open run', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Turn 1: the runner is full → dispatch. Record rests at `armed`
    //        (0.88 < red line: the ≥95% hook is registered, nothing compacted).
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    const mid = readLifecycle(projectRoot);
    if (mid.kind !== 'valid') throw new Error('expected valid record');
    expect(mid.record.stage).toBe('armed');
    const runId = mid.record.runId;

    // Turn 2: the IDE has compacted; the adapter's postCompactDetectCommand
    // (`peaks code auto-compact --json`) runs again and MEASURES 0.20.
    const after = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.2)
    });
    expect(after.code).toBe('AUTO_COMPACT_SKIP');

    const done = readLifecycle(projectRoot);
    expect(done.kind).toBe('valid');
    if (done.kind !== 'valid') throw new Error('expected valid record');
    expect(done.record.stage).toBe('completed');
    // Same run — completion closes out the run that was opened, not a new one.
    expect(done.record.runId).toBe(runId);
    // afterRatio comes from readContextPercent, never from a guess.
    expect(done.record.afterRatio).toBeCloseTo(0.2, 5);
    expect(done.record.triggerRatio).toBeCloseTo(0.88, 5);
  });

  it('when invoked, should Case 15: a probe that still reads high does NOT complete the run', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    // Still full → the compact has not landed. Do not "complete" the run.
    //
    // rid `2026-09-14-compact-dispatch-backoff`: this probe no longer
    // re-dispatches, and that is deliberate — the dispatch is idempotent (it
    // re-installs a PreToolUse hook that is already installed), so a second
    // dispatch from the same crossing adds a checkpoint and a row without
    // adding a capability. The assertion below is unchanged and is the one that
    // matters here: an unsettled run must not be reported as completed.
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.9)
    });
    const read = readLifecycle(projectRoot);
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).not.toBe('completed');
  });

  it('when invoked, should Case 16: an unmeasurable probe leaves the run open rather than faking completion', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    // Claude Code is still the active IDE, but no env / statusline /
    // transcript signal is available, so the reader falls through to
    // `conservative-fallback` with ratio 0. That 0 means "we could not
    // measure", NOT "the context is empty" — completing on it would
    // publish a fabricated afterRatio of 0.
    const probe = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: { CLAUDE_CODE_ENTRYPOINT: 'cli' }
    });
    // Guard the premise: this must be the below-threshold path (i.e. the
    // settle logic really did run and really did decline), not a path
    // that never reached the settle branch at all.
    expect(probe.code).toBe('AUTO_COMPACT_SKIP');
    if (!('data' in probe)) throw new Error('expected data on skip envelope');
    expect((probe.data as { source: string }).source).toBe('conservative-fallback');

    const read = readLifecycle(projectRoot);
    if (read.kind !== 'valid') throw new Error('expected valid record');
    expect(read.record.stage).toBe('armed');
    expect(read.record.afterRatio).toBeUndefined();
  });

  it('when invoked, should Case 18: a red-line (>=95%) dispatch claims `compacting` and completes with a measured afterRatio', async () => {
    // given: a red-line dispatch (the ≥95% in-band trigger IS satisfied,
    //        so a compaction really is in flight)
    // when:  the next probe measures a dropped ratio
    // then:  the run advances to `completed` carrying the real afterRatio —
    //        the verification half of the zero-pause contract
    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.97)
    });
    const mid = readLifecycle(projectRoot);
    if (mid.kind !== 'valid') throw new Error('expected valid record');
    expect(mid.record.stage).toBe('compacting');
    expect(mid.record.redLine).toBe(true);
    const runId = mid.record.runId;

    const after = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.3)
    });
    expect(after.code).toBe('AUTO_COMPACT_SKIP');

    const done = readLifecycle(projectRoot);
    if (done.kind !== 'valid') throw new Error('expected valid record');
    expect(done.record.stage).toBe('completed');
    expect(done.record.afterRatio).toBeCloseTo(0.3, 5);
    expect(done.record.runId).toBe(runId);
  });
});
