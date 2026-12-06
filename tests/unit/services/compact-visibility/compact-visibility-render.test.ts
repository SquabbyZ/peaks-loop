// tests/unit/services/compact-visibility/compact-visibility-render.test.ts
//
// Render + lifecycle-dispatch behaviour, split out of compact-visibility.test.ts
// (5.0.7). Every case is moved verbatim.
//
// Dimensions covered: render (cell-bar strings), behavior (lifecycle -> cells).
// Omitted: integration (fs cases live in the sibling files), a11y (label hygiene
// lives in the a11y file).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  decideCompactStatusline,
  renderCompactStatusline
} from '~/src/services/compact-statusline/compact-statusline-service';
import { writeCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';
import {
  EXPECTED_CELLS,
  LIFECYCLE_SID,
  NOW_MS,
  makeEvent,
  makeLifecycleRecord
} from './_compact-visibility-helpers.js';

declareDimensions(
  'tests/unit/services/compact-visibility/compact-visibility-render.test.ts',
  ['render', 'behavior'],
  [
    { dim: 'integration', reason: 'real-fs cases live in the sibling files' },
    { dim: 'a11y', reason: 'rendered-label hygiene lives in the a11y file' }
  ]
);

describe('Scenario: render — compact cell-bar strings', () => {
  it('when invoked, should every lifecycle stage maps to the documented fixed cell count', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const expectations: Array<{
      stage: 'queued' | 'preparing' | 'compacting' | 'verifying' | 'completed';
      cells: 0 | 2 | 4 | 6 | 8;
    }> = [
      { stage: 'queued', cells: 0 },
      { stage: 'preparing', cells: 2 },
      { stage: 'compacting', cells: 4 },
      { stage: 'verifying', cells: 6 },
      { stage: 'completed', cells: 8 }
    ];
    for (const e of expectations) {
      expect(EXPECTED_CELLS[e.stage]).toBe(e.cells);
    }
  });

  it('when invoked, should renderCompactStatusline: idempotent on empty semantic state', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    expect(renderCompactStatusline({ kind: 'none', filledCells: 0 })).toBe('compact [░░░░░░░░]');
  });

  it('when invoked, should renderCompactStatusline: 4 cells filled = compacting', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({ kind: 'compacting', filledCells: 4 });
    expect(out).toBe('compact [████░░░░]');
    expect(out).not.toMatch(/\?/);
  });

  it('when invoked, should renderCompactStatusline: 8 cells filled = completed (always surfaces the no-after-ratio hint)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({ kind: 'completed', filledCells: 8 });
    expect(out).toContain('████████');
    expect(out).not.toMatch(/\?/);
    // The hint is the only honest thing to render when no
    // after-ratio is carried — never invent a number.
    expect(out).toMatch(/no measurement|after-ratio unknown|after-ratio not recorded/i);
  });

  it('when invoked, should renderCompactStatusline: failed retains the failedAt cell (default compacting = 4)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({ kind: 'failed', filledCells: 4, failedAt: 'compacting' });
    expect(out).toContain('[████░░░░]');
    expect(out).not.toMatch(/\?/);
  });

  it('when invoked, should renderCompactStatusline: invalid state never renders a reassuring progress bar', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({
      kind: 'invalid',
      filledCells: 0,
      detail: 'lifecycle JSON malformed'
    });
    expect(out).not.toMatch(/\[/);
    expect(out).not.toMatch(/\?/);
  });

  it('when invoked, should renderCompactStatusline: stalled renders an explicit warning, no guess', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({
      kind: 'stalled',
      filledCells: 4,
      detail: 'no heartbeat for 180s'
    });
    expect(out).not.toMatch(/\?/);
    // stalled is not a green bar — it must surface as a warning
    expect(out).toMatch(/stalled/i);
  });

  it('when invoked, should renderCompactStatusline: completed with afterRatio surfaces the real after', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({ kind: 'completed', filledCells: 8, afterRatio: 0.42 });
    expect(out).toContain('0.42');
    expect(out).not.toMatch(/\?/);
  });

  it('when invoked, should renderCompactStatusline: completed WITHOUT afterRatio surfaces the "no measurement" hint (no guess)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderCompactStatusline({ kind: 'completed', filledCells: 8 });
    expect(out).not.toMatch(/\?/);
    // The hint must be a stable English token, not a number we invented.
    expect(out).toMatch(/no measurement|after-ratio unknown|after-ratio not recorded/i);
  });
});

describe('Scenario: behavior — lifecycle dispatch + cell mapping (Task 3)', () => {
  withTmpWorkspacePerTest();

  it('when invoked, should queued lifecycle → 0 cells, kind=queued', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({ stage: 'queued', updatedAt: '2026-08-01T11:59:59.000Z' });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('queued');
    expect(out.filledCells).toBe(0);
    expect(out.triggerRatio).toBe(0.87);
  });

  it('when invoked, should preparing lifecycle → 2 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'preparing',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('preparing');
    expect(out.filledCells).toBe(2);
  });

  it('when invoked, should compacting lifecycle → 4 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'compacting',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('compacting');
    expect(out.filledCells).toBe(4);
  });

  it('when invoked, should verifying lifecycle → 6 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'verifying',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('verifying');
    expect(out.filledCells).toBe(6);
  });

  it('when invoked, should completed lifecycle → 8 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'completed',
      updatedAt: '2026-08-01T11:59:59.000Z',
      afterRatio: 0.31
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('completed');
    expect(out.filledCells).toBe(8);
    expect(out.afterRatio).toBe(0.31);
  });

  it('when invoked, should completed lifecycle WITHOUT afterRatio — never invents one', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'completed',
      updatedAt: '2026-08-01T11:59:59.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('completed');
    expect(out.filledCells).toBe(8);
    expect(out.afterRatio).toBeUndefined();
  });

  it('when invoked, should failed-at-compacting lifecycle → kept at 4 cells, retains failedAt hint', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'failed',
      updatedAt: '2026-08-01T11:59:59.000Z',
      triggerRatio: 0.97,
      redLine: true,
      failedAt: 'compacting',
      errorSummary: 'transcript fallback empty'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('failed');
    expect(out.filledCells).toBe(4);
    expect(out.failedAt).toBe('compacting');
    expect(out.redLine).toBe(true);
  });

  it('when invoked, should failed-at-preparing lifecycle → kept at 2 cells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'failed',
      updatedAt: '2026-08-01T11:59:59.000Z',
      failedAt: 'preparing',
      errorSummary: 'IDE bridge never opened'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('failed');
    expect(out.filledCells).toBe(2);
    expect(out.failedAt).toBe('preparing');
  });

  it('when invoked, should stalled active-stage lifecycle → surfaces stalled kind, retains filledCells', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'compacting',
      updatedAt: '2026-08-01T11:58:00.000Z'
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    // now=12:00:00, updatedAt=11:58:00 = 120s gap, default staleAfterMs=120_000
    // → (staleAfterMs is exclusive per the store contract) so this is right at the edge.
    // Use a more conservative now to ensure stalled.
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: Date.parse('2026-08-01T12:00:30.000Z')
    });
    expect(out.kind).toBe('stalled');
    expect(out.filledCells).toBe(4);
  });

  it('when invoked, should invalid lifecycle → kind=invalid, no legacy fallback (no false reassurance)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const runtime = join(process.cwd(), '.peaks', '_runtime', LIFECYCLE_SID);
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, 'compact-lifecycle.json'), '{ not valid json', 'utf8');
    // ALSO seed a legacy pending + recent history, so an invalid-aware
    // implementation must NOT fall through to them.
    mkdirSync(join(runtime, 'txt'), { recursive: true });
    writeFileSync(
      join(runtime, 'txt', 'auto-compact-pending.json'),
      JSON.stringify({
        schemaVersion: 1,
        pending: true,
        target: 'main',
        ratio: 0.85,
        redLine: false
      }),
      'utf8'
    );
    writeFileSync(
      join(runtime, 'compact-history.jsonl'),
      JSON.stringify(makeEvent()) + '\n',
      'utf8'
    );
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.kind).toBe('invalid');
    expect(out.filledCells).toBe(0);
    expect(out.detail).toBeDefined();
  });

  it('when invoked, should redLine is propagated from lifecycle to the decided state', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const record = makeLifecycleRecord({
      stage: 'compacting',
      updatedAt: '2026-08-01T11:59:59.000Z',
      triggerRatio: 0.97,
      redLine: true
    });
    writeCompactLifecycle({ projectRoot: process.cwd(), sessionId: LIFECYCLE_SID, record });
    const out = decideCompactStatusline({
      projectRoot: process.cwd(),
      sessionId: LIFECYCLE_SID,
      now: NOW_MS
    });
    expect(out.redLine).toBe(true);
  });
});
