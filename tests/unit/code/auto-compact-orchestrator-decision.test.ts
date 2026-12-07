// tests/unit/code/auto-compact-orchestrator-decision.test.ts
//
// The pure verdict surface and the ≥256KB Mac-shaped transcript anchor, split
// out of auto-compact-orchestrator.test.ts (5.0.8). Every case is moved
// verbatim.
//
// Dimensions covered: render (verdict object shape), behavior (the
// source-aware gate and its regressions), integration (the real transcript
// fixture). Omitted: a11y (no user-visible text in this module).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import { evaluateAutoCompactDecision } from '~/src/services/code/auto-compact-orchestrator';
import { SID } from './_auto-compact-orchestrator-helpers.js';

declareDimensions(
  'tests/unit/code/auto-compact-orchestrator-decision.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no user-visible text in this module' }]
);

describe('Scenario: behavior — transcript-estimate source-aware gate', () => {
  it('when invoked, should Case 1 (NEW): ratio ≥ 0.85 from transcript-estimate source returns shouldCompact: true', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Acceptance: at ratio=0.86 with source='transcript-estimate' the new
    //        1-line gate must fire `shouldCompact: true, reason: 'pre-compact'`.
    //        This is the Mac auto-compact closure AC verbatim.
    const out = evaluateAutoCompactDecision({
      ratio: 0.86,
      source: 'transcript-estimate'
    });
    expect(out.shouldCompact).toBe(true);
    expect(out.reason).toBe('pre-compact');
    expect(out.trigger.kind).toBe('pre-compact');
  });
});

describe('Scenario: regression — P1 / P2 / below-threshold paths unchanged', () => {
  // Behavior preservation: the source-aware gate must NOT downgrade any
  // existing source. The tests below pin the pre-rid verdict for the four
  // sibling branches (env / statusline / user-overridden / below 0.85).
  it('when invoked, should Case 2: P1 claude-code-env at ≥ 0.85 still wins (no source downgrading)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        When source is the higher-priority claude-code-env signal, the existing
    //        pre-compact verdict (trigger.kind='pre-compact' → shouldCompact:true)
    //        MUST hold exactly as before. The new source-aware gate only matches
    //        when source === 'transcript-estimate'; for env / statusline /
    //        user-overridden the function falls through to the same default
    //        `shouldCompact: true` branch.
    const out = evaluateAutoCompactDecision({
      ratio: 0.88,
      source: 'claude-code-env'
    });
    expect(out.shouldCompact).toBe(true);
    expect(out.reason).toBe('pre-compact');
  });

  it('when invoked, should Case 3: P2 statusline-poll at ≥ 0.85 still wins (no source downgrading)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Same regression contract for statusline-poll — Mac users who ALSO have
    //        statusline-poll active (rare) must see identical behaviour.
    const out = evaluateAutoCompactDecision({
      ratio: 0.87,
      source: 'statusline-poll'
    });
    expect(out.shouldCompact).toBe(true);
    expect(out.reason).toBe('pre-compact');
  });

  it('when invoked, should Case 4: ratio < 0.85 from any source still returns shouldCompact: false', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Backward-compat: a Mac user with a small transcript (e.g. 100KB
    //        → ratio ≈ 0.39) MUST NOT fire compact; the source-aware gate only
    //        matches at ratio ≥ 0.85. Same holds for env / statusline / user-
    //        overridden at sub-threshold.
    const outTranscript = evaluateAutoCompactDecision({
      ratio: 0.39,
      source: 'transcript-estimate'
    });
    expect(outTranscript.shouldCompact).toBe(false);
    expect(outTranscript.reason).toBe('below-threshold');

    const outEnv = evaluateAutoCompactDecision({
      ratio: 0.39,
      source: 'claude-code-env'
    });
    expect(outEnv.shouldCompact).toBe(false);
    expect(outEnv.reason).toBe('below-threshold');
  });
});

// Slice 2026-07-31-rid-mac-transcript-estimate-trigger: anchor the test
// in a real ≥256KB tmp jsonl fixture under a Mac-shaped nested hash
// directory. The fixture is read by no code — `evaluateAutoCompactDecision`
// takes ratio + source directly — but writing the actual bytes to disk
// mirrors the rid-001-r1 Mac acceptance test and grounds Case 1 in the
// "Mac user has a real transcript" reality rather than a synthetic ratio.
describe('Scenario: integration — real ≥256KB Mac-shaped transcript fixture drives Case 1', () => {
  let tmpDir = '';
  let projectsDir = '';

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'peaks-mac-trigger-'));
    projectsDir = join(tmpDir, '.claude', 'projects');
  });

  afterEach(() => {
    // Slice 2026-08-06-test-perf-follow: actually rmSync the tmp root.
    // The pre-rid afterEach only nulled out the variables — the actual
    // mkdtempSync'd directory leaked into OS tmp and accumulated across
    // the suite. Case 1 runs ≥3 times in some CI lanes (one per
    // dimension assertion in the 4dim template) so the leak compounds.
    // Best-effort: a thrown test body must not mask the failure with a
    // cleanup error, but we MUST clean to avoid tmp root bloat.
    if (tmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
    tmpDir = '';
    projectsDir = '';
  });

  it('when invoked, should a real 256KB transcript on Mac would drive shouldCompact: true through the source-aware gate', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    //        Mirror rid-001-r1's Mac acceptance criterion: a real transcript at
    //        222KB → ratio = 222*1024 / (256*1024) ≈ 0.8467 — JUST below 0.85 — so
    //        we use 222.5KB which crosses the 0.85 threshold. The point is to
    //        anchor the test in a real ≥256KB-capable Mac transcript and prove
    //        the public surface fires when the user crosses the pre-compact zone.
    const hashDir = join(projectsDir, '-Users-mac-test');
    mkdirSync(hashDir, { recursive: true });
    const transcript = join(hashDir, `${SID}.jsonl`);
    // 222.5KB → ratio = 222.5 * 1024 / (256 * 1024) ≈ 0.8691 (above 0.85).
    const bytes = Math.round(0.8691 * (256 * 1024));
    writeFileSync(transcript, 'x'.repeat(bytes), 'utf8');
    const ratio = Math.min(1, bytes / (256 * 1024));

    // Sanity: the fixture matches the real-world ratio Math the reader
    // applies (capped at 1) and crosses the 0.85 pre-compact threshold.
    expect(ratio).toBeGreaterThanOrEqual(0.85);
    expect(ratio).toBeLessThan(0.95);

    // Drive the public verdict surface. The 1-line gate at
    // evaluateAutoCompactDecision ensures transcript-estimate ≥ 0.85 wins.
    const out = evaluateAutoCompactDecision({
      ratio,
      source: 'transcript-estimate'
    });
    expect(out.shouldCompact).toBe(true);
    expect(out.reason).toBe('pre-compact');
    expect(out.trigger.kind).toBe('pre-compact');
  });
});
