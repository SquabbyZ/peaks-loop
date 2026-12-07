// tests/unit/services/skills/skill-statusline-renderer-compact.test.ts
//
// Compact-precedence output contracts (exact strings, ASCII fallback, ANSI /
// stripped equivalence, and the compact.kind=none fallthrough). Split out of
// skill-statusline-renderer.test.ts (5.0.8); every case is moved verbatim.
//
// Dimensions covered: render. Omitted: behavior (mode-token and gate
// classification live in the contract sibling file), integration (pure
// formatting layer), a11y (output hygiene lives in the contract file).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import type { StatusLineModel } from '~/src/services/skills/skill-statusline-service';
import { renderStatusLine } from '~/src/services/skills/skill-statusline-renderer';
import {
  compactActiveModel,
  ROOT,
  stripped,
  withPinnedClock
} from './_skill-statusline-renderer-helpers.js';

declareDimensions(
  'tests/unit/services/skills/skill-statusline-renderer-compact.test.ts',
  ['render'],
  [
    {
      dim: 'behavior',
      reason: 'mode-token and gate classification live in the contract sibling file'
    },
    { dim: 'integration', reason: 'Pure formatting layer — no fs, no subprocess, no real clock.' },
    { dim: 'a11y', reason: 'output hygiene lives in the contract sibling file' }
  ]
);

describe('Scenario: render — compact precedence (exact strings)', () => {
  it('when invoked, should queued unicode renders Peaks ◐ [░░░░░░░░] queued · 87% → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'queued', filledCells: 0, triggerRatio: 0.87 });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ◐ [░░░░░░░░] queued · 87% → peaks-loop'
    );
  });

  it('when invoked, should preparing unicode renders Peaks ◑ [██░░░░░░] preparing · 87% → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'preparing', filledCells: 2, triggerRatio: 0.87 });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ◑ [██░░░░░░] preparing · 87% → peaks-loop'
    );
  });

  it('when invoked, should compacting unicode renders Peaks ◒ [████░░░░] compacting · 87% → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'compacting', filledCells: 4, triggerRatio: 0.87 });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ◒ [████░░░░] compacting · 87% → peaks-loop'
    );
  });

  it('when invoked, should verifying unicode renders Peaks ◓ [██████░░] verifying → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'verifying', filledCells: 6 });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ◓ [██████░░] verifying → peaks-loop'
    );
  });

  it('when invoked, should completed unicode renders Peaks ✓ [████████] compacted · 87% → 42% → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'completed',
      filledCells: 8,
      triggerRatio: 0.87,
      afterRatio: 0.42
    });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ✓ [████████] compacted · 87% → 42% → peaks-loop'
    );
  });

  it('when invoked, should failed unicode renders Peaks ✕ [████░░░░] compact failed · compacting → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'failed',
      filledCells: 4,
      failedAt: 'compacting'
    });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ✕ [████░░░░] compact failed · compacting → peaks-loop'
    );
  });

  it('when invoked, should stalled unicode renders Peaks ◒ [████░░░░] stalled → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'stalled', filledCells: 4 });
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ◒ [████░░░░] stalled → peaks-loop'
    );
  });

  it('when invoked, should armed renders NO bar and does NOT hide the active skill (slice 2026-09-12-compact-band-policy)', () => {
    // given: a trigger that is registered but has not fired (0.84, below
    //        the ≥95% in-band line)
    const model = compactActiveModel({
      kind: 'armed',
      filledCells: 0,
      triggerRatio: 0.84,
      redLine: false
    });
    // when:  the line renders
    const out = renderStatusLine(model, { capability: 'unicode' }).replace(/\x1b\[[0-9;]*m/g, '');
    // then:  the skill is STILL visible (armed is a resting state, not a
    //        compact in flight — hiding the skill for the whole band
    //        would be a regression) and no bar is drawn, because a bar
    //        is a progress claim this state cannot make.
    expect(out).toContain('peaks-code');
    expect(out).toContain('armed');
    expect(out).toContain('fires at 95%');
    expect(out).not.toContain('█'); // █
    expect(out).not.toContain('░'); // ░
    expect(out).not.toMatch(/stalled/i);
  });

  it('when invoked, should invalid unicode surfaces a single-line diagnostic', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'invalid',
      filledCells: 0,
      detail: 'compact-lifecycle: triggerRatio out of range'
    });
    const out = renderStatusLine(model, { capability: 'unicode' });
    // The marquee highlight splits the diagnostic phrase across an
    // SGR reset boundary when the band sweeps mid-word; assert on the
    // visible text after stripping ANSI so the band sweep never breaks
    // the contract. The 'no "?"' check still runs on raw `out` so the
    // ANSI-strip can never accidentally mask a stray question mark.
    const visible = out.replace(/\x1b\[[0-9;]*m/g, '');
    expect(visible).toContain('Peaks');
    expect(visible).toContain('compact-lifecycle: triggerRatio out of range');
    expect(visible).toContain('→ peaks-loop');
    expect(out).not.toContain('?');
  });
});

describe('Scenario: render — compact precedence falls through to C1 when compact.kind=none', () => {
  it('when invoked, should none preserves the normal C1 active line', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'none', filledCells: 0 });
    // Marquee at t=0 paints the leading 2 cells with the highlight SGR
    // (center clamps at 0; halfBand=1).
    expect(withPinnedClock(0, () => renderStatusLine(model, { capability: 'unicode' }))).toBe(
      '\x1b[1;38;2;90;101;216m\x1b[1;38;2;224;224;224mPe\x1b[0maks\x1b[0m \x1b[1;38;2;90;101;216m●\x1b[0m \x1b[1;38;2;90;101;216mpeaks-code\x1b[0m\x1b[1;38;2;90;101;216m → \x1b[0mpeaks-loop'
    );
  });

  it('when invoked, should none preserves the normal C1 idle line', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model: StatusLineModel = {
      state: 'idle',
      projectRoot: ROOT,
      presence: null,
      ageMs: null,
      compact: { kind: 'none', filledCells: 0 },
      // Same derivation as the helpers above: synthetic ROOT with no session
      // on disk -> producer's `null` branch. `idle` never carries a 24h overlay.
      activeLeaf: null,
      sessionId: null,
      twentyFourHourState: null
    };
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe(
      'Peaks ○ empty → peaks-loop'
    );
  });
});

describe('Scenario: render — compact precedence ASCII fallback', () => {
  it('when invoked, should compacting ascii renders with #/- bar and ASCII separators', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'compacting', filledCells: 4, triggerRatio: 0.87 });
    expect(renderStatusLine(model, { capability: 'ascii' })).toBe(
      'Peaks + [####----] compacting . 87% -> peaks-loop'
    );
  });

  it('when invoked, should completed ascii renders with full # bar and before->after ratio', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'completed',
      filledCells: 8,
      triggerRatio: 0.87,
      afterRatio: 0.42
    });
    expect(renderStatusLine(model, { capability: 'ascii' })).toBe(
      'Peaks * [########] compacted . 87% -> 42% -> peaks-loop'
    );
  });

  it('when invoked, should failed ascii renders with x glyph and failedAt label', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'failed',
      filledCells: 4,
      failedAt: 'compacting'
    });
    expect(renderStatusLine(model, { capability: 'ascii' })).toBe(
      'Peaks x [####----] compact failed . compacting -> peaks-loop'
    );
  });
});

describe('Scenario: render — compact precedence ANSI/stripped equivalence', () => {
  it('when invoked, should compacting ansi-unicode: stripping yields identical unicode text', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'compacting', filledCells: 4, triggerRatio: 0.87 });
    const out = renderStatusLine(model, { capability: 'ansi-unicode' });
    const stripped = out.replace(/\x1b\[[0-9;]*m/g, '');
    expect(stripped).toBe('Peaks ◒ [████░░░░] compacting · 87% → peaks-loop');
  });
});
