// tests/unit/code/auto-compact-orchestrator-redline.test.ts
//
// The red line asking the harness instead of gating dispatch, and the
// calibration pair compact-history carries. Split out of
// auto-compact-orchestrator.test.ts (5.0.8). Every case is moved verbatim.
//
// Dimensions covered: behavior (red-line envelope wording and aliases),
// integration (compact-history.jsonl on disk). Omitted: render (no rendered
// output), a11y (error-summary hygiene lives in the sibling a11y file).

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  evaluateAutoCompactDecision,
  runAutoCompact
} from '~/src/services/code/auto-compact-orchestrator';
import { LIFECYCLE_SID, envAtRatio } from './_auto-compact-orchestrator-helpers.js';

declareDimensions(
  'tests/unit/code/auto-compact-orchestrator-redline.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the envelope is asserted as data, not rendered text' },
    { dim: 'a11y', reason: 'error-summary hygiene lives in the sibling a11y file' }
  ]
);

describe('Scenario: behavior — the red line asks the harness instead of gating dispatch', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-redline-t3-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  });

  it('when invoked, should Case 19: at ≥0.95 still return shouldCompact: true (a crosser is never told to stop)', () => {
    // given: a ratio above the red line
    // when:  the pure decision runs
    // then:  peaks-loop acts — it does not wait for a condition it cannot cause
    const decision = evaluateAutoCompactDecision({ ratio: 0.97 });
    expect(decision.shouldCompact).toBe(true);
    expect(decision.action).toBe('red-line');
    expect(decision.reason).toBe('red-line');
  });

  it('when invoked, should Case 20: the red-line trigger text claims no block and names the harness request', () => {
    // given: a ratio above the red line
    // when:  the LLM reads the message
    // then:  it says the harness was asked and that work continues — the old
    //        "Synchronous compact REQUIRED (LLM cannot opt out)" was unactionable
    const trigger = evaluateAutoCompactDecision({ ratio: 0.97 }).trigger;
    if (trigger.kind !== 'red-line') throw new Error('expected red-line trigger');
    expect(trigger.message).toContain('WAITING');
    expect(trigger.message).toContain('NOT blocked');
    expect(trigger.message).not.toMatch(/cannot opt out/i);
    expect(trigger.message).not.toMatch(/REQUIRED/i);
  });

  it('when invoked, should Case 21: an end-to-end red-line dispatch reports redLineRequested and promises no block', async () => {
    // given: a 0.97 ratio through the real probe + dispatch path
    // when:  the orchestrator runs
    // then:  the envelope carries the honest field name and message
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.97)
    });
    expect(result.ok).toBe(true);
    expect(result.code).toBe('AUTO_COMPACT_RED_LINE');
    expect(result.message).toContain('NOT blocked');
    expect(result.message).not.toMatch(/BLOCKED until ratio/i);
    if (result.code !== 'AUTO_COMPACT_RED_LINE')
      throw new Error('expected the red-line dispatch envelope');
    expect(result.data.redLineRequested).toBe(true);
  });

  it('when invoked, should Case 23: the renamed field keeps a deprecated alias AND says so in the envelope', async () => {
    // given: a red-line dispatch (the branch that carries the renamed field)
    // when:  the orchestrator runs
    // then:  the deprecated alias keeps resolving and the envelope says so
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.97)
    });
    if (result.code !== 'AUTO_COMPACT_RED_LINE')
      throw new Error('expected the red-line dispatch envelope');
    // `redLineGated` shipped from 2.13.0 through 4.0.46, so a consumer
    // outside this repo branches on it. It must keep resolving to the
    // same boolean — an absent key would be `undefined`, i.e. no error
    // and a silently different branch.
    expect(result.data.redLineGated).toBe(true);
    expect(result.data.redLineGated).toBe(result.data.redLineRequested);
    // and: the rename is visible IN the envelope, because the consumers this
    //      breaks are exactly the ones that never read the type file.
    expect(result.data.deprecatedFields).toEqual({ redLineGated: 'redLineRequested' });
  });

  it('when invoked, should Case 24: the alias tracks the canonical field on the non-red-line branch too', async () => {
    // given: a pre-compact dispatch, where `isRedLine` is false
    // when:  the orchestrator runs
    // then:  the alias tracks the canonical field on this branch too
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.87)
    });
    if (result.code !== 'AUTO_COMPACT_DISPATCHED')
      throw new Error('expected the pre-compact dispatch envelope');
    // The alias is emitted with the SAME value on every branch the old
    // name was ever emitted on — a consumer that only reads the alias
    // sees exactly what it saw before the rename, on every path.
    expect(result.data.redLineGated).toBe(false);
    expect(result.data.redLineGated).toBe(result.data.redLineRequested);
    expect(result.data.deprecatedFields).toEqual({ redLineGated: 'redLineRequested' });
  });

  it('when invoked, should Case 22: the red-line convergence plan hands control back instead of demanding a gate', async () => {
    // given: a red-line dispatch
    // when:  the orchestrator runs
    // then:  the resume surface hands control back and re-probes
    const result = await runAutoCompact({
      projectRoot,
      sessionId: LIFECYCLE_SID,
      env: envAtRatio(0.97)
    });
    if (result.code !== 'AUTO_COMPACT_RED_LINE')
      throw new Error('expected the red-line dispatch envelope');
    // The resume surface tells the next turn to re-probe and escalate,
    // not to sit at a gate until an impossible ratio drop.
    const plan = result.data.convergencePlan;
    expect(plan).toBeDefined();
    expect(plan!.resumeHint).toContain('CONTINUES');
    expect(plan!.resumeHint).toContain('hand control back');
    expect(plan!.resumeHint).not.toMatch(/must confirm ratio < 0\.85/i);
  });
});

describe('Scenario: integration — compact-history carries the calibration pair', () => {
  let projectRoot = '';

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'peaks-calibration-t4-'));
  });

  afterEach(() => {
    try {
      rmSync(projectRoot, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  });

  it('when invoked, should Case 23: a dispatch row carries the window it divided by, and the settling probe appends an `observed` row', async () => {
    // given: a red-line dispatch
    // when:  the orchestrator runs
    // then:  one dispatch row exists and is marked as such
    await runAutoCompact({ projectRoot, sessionId: LIFECYCLE_SID, env: envAtRatio(0.97) });
    const historyPath = join(
      projectRoot,
      '.peaks',
      '_runtime',
      LIFECYCLE_SID,
      'compact-history.jsonl'
    );
    const afterDispatch = readFileSync(historyPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(afterDispatch).toHaveLength(1);
    expect(afterDispatch[0]!['kind']).toBe('dispatch');
    expect(afterDispatch[0]!['redLine']).toBe(true);
    // The env-percent probe carries no token window, so the honest record is
    // null — NOT a default peaks-loop never used.
    expect(afterDispatch[0]!['windowTokens']).toBeNull();

    // given: the next probe measures a dropped ratio (proof a compact landed)
    // when: the orchestrator runs again
    await runAutoCompact({ projectRoot, sessionId: LIFECYCLE_SID, env: envAtRatio(0.3) });
    // then: an `observed` row follows, carrying the measured ratio and the
    //       trigger ratio of the ask it settles
    const rows = readFileSync(historyPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows).toHaveLength(2);
    expect(rows[1]!['kind']).toBe('observed');
    expect(rows[1]!['beforeRatio']).toBeCloseTo(0.97, 5);
    expect(rows[1]!['afterRatio']).toBeCloseTo(0.3, 5);
  });
});
