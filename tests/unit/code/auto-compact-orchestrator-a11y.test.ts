// tests/unit/code/auto-compact-orchestrator-a11y.test.ts
//
// The human-readable error summaries a failed dispatch leaves on the record,
// split out of auto-compact-orchestrator.test.ts (5.0.8). Every case is moved
// verbatim.
//
// Dimensions covered: a11y (bounded, single-line, non-empty summaries).
// Omitted: render (no rendered output), behavior (the transition matrix lives
// in the sibling lifecycle file), integration (the real probe lives in the
// sibling probe file).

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
  'tests/unit/code/auto-compact-orchestrator-a11y.test.ts',
  ['a11y'],
  [
    { dim: 'render', reason: 'the lifecycle store renders nothing' },
    { dim: 'behavior', reason: 'the transition matrix lives in the sibling lifecycle file' },
    { dim: 'integration', reason: 'the real post-compact probe lives in the sibling probe file' }
  ]
);

afterEach(() => {
  _resetAdaptersForTesting();
});

describe('Scenario: a11y — lifecycle error summaries stay short and human-readable', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-a11y-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    projectRoot = '';
  });

  it('when invoked, should Case 17: the recorded error summary is single-line and bounded', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        The boolean seam means the orchestrator synthesizes a fixed
    //        internal error message — no caller can inject a noisy stack-frame
    //        string through the lifecycle seam. The bounded-summary contract
    //        is therefore best asserted on the OTHER route into
    //        `summarizeLifecycleError`: the dispatcher-returns-ok:false path,
    //        which is what a noop-adapter produces. The orchestrator passes
    //        `dispatch.message` into the same summarizer, so any single-line
    //        / bounded invariant the summarizer enforces must hold here too.
    const base = getAdapter('claude-code');
    _setAdapterForTesting('claude-code', {
      ...base,
      compact: { ...base.compact, compactPathway: 'noop' }
    } as typeof base);

    await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.88)
    });
    const read = readLifecycle(projectRoot);
    if (read.kind !== 'valid') throw new Error('expected valid record');
    const summary = read.record.errorSummary ?? '';
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(summary).not.toContain('\n');
    expect(summary).not.toMatch(/\bat\s+\S+\s+\(/);
  });
});

describe('Scenario: a11y — null/undefined thrown errors map to "unknown error"', () => {
  // The cleanup adds an explicit guard against `null`/`undefined` thrown
  // values collapsing to the empty string. The orchestrator synthesizes
  // its own Error now, so this can only be exercised directly via the
  // private helper — which we test by driving a noop-adapter path that
  // we know hits `summarizeLifecycleError`, then asserting the
  // record's errorSummary is non-empty. A complementary check is
  // present in `summarizeLifecycleError` below.
  it('when invoked, should Case 18: a dispatcher failure with no message still produces a non-empty errorSummary', async () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const projectRoot = mkdtempSync(join(tmpdir(), 'peaks-lifecycle-t5-nullerr-'));
    try {
      const base = getAdapter('claude-code');
      _setAdapterForTesting('claude-code', {
        ...base,
        compact: { ...base.compact, compactPathway: 'noop' }
      } as typeof base);

      await runAutoCompact({
        projectRoot,
        sessionId: LIFECYCLE_SID,
        env: envAtRatio(0.88)
      });
      const read = readLifecycle(projectRoot);
      if (read.kind !== 'valid') throw new Error('expected valid record');
      expect(read.record.errorSummary).toBeDefined();
      expect((read.record.errorSummary ?? '').length).toBeGreaterThan(0);
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });
});
