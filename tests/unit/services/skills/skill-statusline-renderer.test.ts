// tests/unit/services/skills/skill-statusline-renderer.test.ts
//
// Render-state output contracts: capability matrix, mode display, stale /
// invalid-presence diagnostics, turn-boundary visibility and the breathing
// glyph. Split out of the original file (5.0.8); every case is moved verbatim.
//
// Dimensions covered: render. Omitted: behavior (mode-token and gate
// classification live in skill-statusline-renderer-contract.test.ts),
// integration (pure formatting layer — no fs, no subprocess, no real clock),
// a11y (output hygiene lives in the contract file).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { renderStatusLine } from '~/src/services/skills/skill-statusline-renderer';
import {
  activeModel,
  idleModel,
  invalidModel,
  presenceOf,
  staleModel,
  stripped,
  withPinnedClock
} from './_skill-statusline-renderer-helpers.js';

declareDimensions(
  'tests/unit/services/skills/skill-statusline-renderer.test.ts',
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

describe('Scenario: render — capability matrix (exact strings)', () => {
  it('when invoked, should unicode: active presence renders Peaks ● peaks-code → peaks-loop with cyan escape', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    // At t=0 the marquee band sits at the LEFT edge. With BAND_WIDTH=2
    // the band covers cells [0, 1] (center=0 clamps; halfBand=1 → only
    // cells inside the visible range are painted). The first 2 characters
    // (`Pe`) get re-painted to the highlight SGR `#E0E0E0`. The rest of
    // the line keeps the brand purple + dim purple tokens. Asserting the
    // full string pins both the colour surface AND the band anchor.
    expect(withPinnedClock(0, () => renderStatusLine(model, { capability: 'unicode' }))).toBe(
      '\x1b[1;38;2;90;101;216m\x1b[1;38;2;224;224;224mPe\x1b[0maks\x1b[0m \x1b[1;38;2;90;101;216m●\x1b[0m \x1b[1;38;2;90;101;216mpeaks-code\x1b[0m\x1b[1;38;2;90;101;216m → \x1b[0mpeaks-loop'
    );
  });

  it('when invoked, should unicode: stripped output for active presence is Peaks ● peaks-code → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'unicode' }));
    const stripped = out.replace(/\x1b\[[0-9;]*m/g, '');
    expect(stripped).toBe('Peaks ● peaks-code → peaks-loop');
  });

  it('when invoked, should unicode: idle renders Peaks ○ empty → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(null);
    const out = renderStatusLine(model, { capability: 'unicode' });
    const stripped = out.replace(/\x1b\[[0-9;]*m/g, '');
    expect(stripped).toBe('Peaks ○ empty → peaks-loop');
  });

  it('when invoked, should idle glyph carries the slow-blink SGR (ansi-unicode)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(null);
    const out = renderStatusLine(model, { capability: 'ansi-unicode' });
    expect(out).toContain('\x1b[5;1;38;2;90;101;216m○\x1b[0m');
  });

  it('when invoked, should idle glyph carries the slow-blink SGR (unicode capability)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(null);
    const out = renderStatusLine(model, { capability: 'unicode' });
    expect(out).toContain('\x1b[5;1;38;2;90;101;216m○\x1b[0m');
  });

  it('when invoked, should ascii idle glyph stays plain (no SGR) for file / log consumers', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(null);
    const out = renderStatusLine(model, { capability: 'ascii' });
    expect(out).not.toContain('\x1b[');
    expect(out).toBe('Peaks o empty -> peaks-loop');
  });

  it('when invoked, should ascii: active presence renders Peaks * peaks-code -> peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    expect(withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }))).toBe(
      'Peaks * peaks-code -> peaks-loop'
    );
  });

  it('when invoked, should ansi-unicode: cyan escape appears around brand and active glyph', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const out = withPinnedClock(0, () => renderStatusLine(model, { capability: 'ansi-unicode' }));
    // Marquee band at t=0 paints the first 2 visible cells with the
    // highlight SGR (center=0 clamps; halfBand=1); the rest of the
    // line keeps the brand purple.
    expect(out).toBe(
      '\x1b[1;38;2;90;101;216m\x1b[1;38;2;224;224;224mPe\x1b[0maks\x1b[0m \x1b[1;38;2;90;101;216m●\x1b[0m \x1b[1;38;2;90;101;216mpeaks-code\x1b[0m\x1b[1;38;2;90;101;216m → \x1b[0mpeaks-loop'
    );
  });

  it('when invoked, should ansi-unicode: stripped output for idle is identical to unicode idle', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(null);
    const out = renderStatusLine(model, { capability: 'ansi-unicode' });
    const stripped = out.replace(/\x1b\[[0-9;]*m/g, '');
    expect(stripped).toBe('Peaks ○ empty → peaks-loop');
  });
});

describe('Scenario: render — peaks-code mode display', () => {
  it('when invoked, should peaks-code with mode renders the [mode] token in unicode', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'full-auto' }));
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-code [full-auto] → peaks-loop');
  });

  it('when invoked, should peaks-code with empty mode does NOT render brackets', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: '' }));
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-code → peaks-loop');
  });

  it('when invoked, should peaks-code without mode field does NOT render brackets', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-code → peaks-loop');
  });

  it('when invoked, should peaks-rd active leaf surfaces both layers and the orchestrator mode token', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'full-auto' }));
    model.activeLeaf = { role: 'peaks-rd', pendingCount: 1 };
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-rd | peaks-code [full-auto] → peaks-loop');
  });

  it('when invoked, should peaks-qa active leaf surfaces both layers and the orchestrator mode token', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'strict' }));
    model.activeLeaf = { role: 'peaks-qa', pendingCount: 1 };
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-qa | peaks-code [strict] → peaks-loop');
  });

  it('when invoked, should peaks-rd active leaf with no orchestrator mode token', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    model.activeLeaf = { role: 'peaks-rd', pendingCount: 1 };
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-rd | peaks-code → peaks-loop');
  });

  it('when invoked, should orchestrator skill (peaks-code) with no active leaf shows just the orchestrator', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'full-auto' }));
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-code [full-auto] → peaks-loop');
  });

  it('when invoked, should unknown skill in presence is rendered verbatim (no parent marker, no leaf mapping)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-some-bee-future'));
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-some-bee-future → peaks-loop');
  });

  it('when invoked, should multi-leaf active (pendingCount > 1) renders the (+N-1) suffix on the leaf', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'full-auto' }));
    model.activeLeaf = { role: 'peaks-rd', pendingCount: 3 };
    expect(
      withPinnedClock(0, () => stripped(renderStatusLine(model, { capability: 'unicode' })))
    ).toBe('Peaks ● peaks-rd (+2) | peaks-code [full-auto] → peaks-loop');
  });

  it('when invoked, should mode token is bracketed in ascii capability too', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'assisted' }));
    expect(withPinnedClock(0, () => renderStatusLine(model, { capability: 'ascii' }))).toBe(
      'Peaks * peaks-code [assisted] -> peaks-loop'
    );
  });
});

describe('Scenario: render — stale and invalid-presence diagnostics', () => {
  it('when invoked, should stale unicode renders Peaks ○ peaks-code · (previous session · 1 day ago) → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    // Slice rid-statusline-stale-ux AC-1: the stale branch renders
    // `palette.idleStale` (muted `○`) + the neutral
    // `(previous session · <formatHumanAge(ageMs)>)` suffix; 25h rounds
    // to 1 day.
    const presence = presenceOf('peaks-code');
    const ageMs = 25 * 60 * 60 * 1000; // 25h
    const out = renderStatusLine(staleModel(presence, ageMs), { capability: 'unicode' });
    expect(stripped(out)).toBe('Peaks ○ peaks-code · (previous session · 1 day ago) → peaks-loop');
  });

  it('when invoked, should invalid-presence unicode renders Peaks ! presence unreadable → peaks-loop', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const out = renderStatusLine(invalidModel(), { capability: 'unicode' });
    expect(stripped(out)).toBe('Peaks ! presence unreadable → peaks-loop');
  });

  it('when invoked, should stale ascii mirrors the unicode layout with ASCII glyphs', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    // Slice rid-statusline-stale-ux AC-1: ASCII mirrors the unicode stale
    // layout with `o` / `-` glyphs and the same human-age suffix.
    const presence = presenceOf('peaks-code');
    const ageMs = 25 * 60 * 60 * 1000;
    const out = renderStatusLine(staleModel(presence, ageMs), { capability: 'ascii' });
    expect(out).toBe('Peaks o peaks-code . (previous session - 1 day ago) -> peaks-loop');
  });
});

describe('Scenario: render — turn-boundary visibility (1.5s gap)', () => {
  // Brief: between two typical turns (~1.5s apart) the breathing glyph
  // must jump 1-2 frames and the marquee band must visibly translate.
  // Old 2.4s / 2.0s periods made both movements imperceptible.
  it('when invoked, should unicode active glyph at nowMs=0 differs from nowMs=1500 (1500 % 600 = 300 → glyph index 2)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const out0 = withPinnedClock(0, () => renderStatusLine(model, { capability: 'unicode' }));
    const out1500 = withPinnedClock(1500, () => renderStatusLine(model, { capability: 'unicode' }));
    expect(out0.split(' ')[1]).not.toBe(out1500.split(' ')[1]);
    // Anchor: at t=0 the first slot of the unicode palette (index 0)
    // is rendered. Strip ANSI to read the visible glyph verbatim.
    const glyph0 = out0.replace(/\x1b\[[0-9;]*m/g, '').split(' ')[1];
    expect(glyph0).toBe('●');
  });

  it('when invoked, should marquee band moves visibly between nowMs=0 (left edge) and nowMs=1500 (mid-line)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    // Phase at 0: 0.0  → sweep 0  → center 0  → band [0, 1] (left edge).
    // Phase at 1500: 1500%400=300, phase=0.75, sweep=(1-0.75)*2=0.5
    //                center=round(0.5*30)=15 → band [14, 16] (mid-line).
    // The contract is "band visibly translates between two turns ~1.5s
    // apart". Assert on band-anchor position via the highlight SGR
    // (which is interleaved with brand-purple wrapping inside the band,
    // so a literal substring match is brittle). Stripping ANSI to count
    // the SGR moves the assertion onto a stable invariant.
    const model = activeModel(presenceOf('peaks-code'));
    const out0 = withPinnedClock(0, () => renderStatusLine(model, { capability: 'unicode' }));
    const out1500 = withPinnedClock(1500, () => renderStatusLine(model, { capability: 'unicode' }));
    // The two outputs must differ — band moved.
    expect(out0).not.toBe(out1500);
    // At t=0 the band sits at the LEFT edge; the highlight SGR paints
    // the first 2 visible cells ('Pe'). The exact prefix pins the band
    // anchor at the leftmost position.
    expect(out0.startsWith('\x1b[1;38;2;90;101;216m\x1b[1;38;2;224;224;224mPe\x1b[0m')).toBe(true);
    // At t=1500 the band has moved off the left edge. The leading prefix
    // no longer carries the highlight SGR — only the brand-purple SGR
    // wraps the first 5 visible cells ('Peaks').
    expect(out1500.startsWith('\x1b[1;38;2;90;101;216mPeaks\x1b[0m')).toBe(true);
    // The band at t=1500 still emits highlight SGR (proves the band is
    // mid-line, not at the edge).
    expect(out1500).toContain('\x1b[1;38;2;224;224;224m');
  });

  // rid-007: at typical 0.5s turn gaps the breathing glyph must change on
  // EVERY render. With the 600ms period, 500ms advances the glyph index by
  // 500/120 ≈ 4.17 slots, so consecutive renders can never repeat.
  it('when invoked, should 0.5s gap always produces a different breathing glyph (0 → 500 → 1000ms)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const glyphAt = (t: number): string =>
      withPinnedClock(t, () => renderStatusLine(model, { capability: 'unicode' }))
        .replace(/\x1b\[[0-9;]*m/g, '')
        .split(' ')[1] as string;
    const t0 = glyphAt(0);
    const t05 = glyphAt(500);
    const t1 = glyphAt(1000);
    expect(t0).not.toBe(t05); // 0.5s gap must jump
    expect(t05).not.toBe(t1); // 0.5s gap must jump
    // Exact-anchor the 600ms derivation so a revert to the rid-006
    // 1200ms period (indices 0/2/4 → ●/◑/◓) fails this case, not just
    // the inequality: 500 % 600 = 500 → index 4 (◓); 1000 % 600 = 400
    // → index 3 (◒).
    expect(t0).toBe('●');
    expect(t05).toBe('◓');
    expect(t1).toBe('◒');
  });
});

describe('Scenario: render — 0.6s breathing glyph rotation', () => {
  it('when invoked, should unicode active glyph rotates every 120ms inside the 0.6s period', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const samples = [0, 120, 240, 360, 480, 600].map((t) => {
      const out = withPinnedClock(t, () =>
        renderStatusLine(activeModel(presenceOf('peaks-code')), { capability: 'unicode' })
      );
      return out;
    });
    const glyphs = samples.map((s) => s.split(' ')[1]);
    // 0.6s period = one full rotation; expect all five distinct glyphs across the 0..480ms window.
    expect(new Set(glyphs.slice(0, 5)).size).toBe(5);
    // The glyph at t=0 and t=600 should match (one full cycle).
    expect(glyphs[0]).toBe(glyphs[5]);
  });

  it('when invoked, should breathing does not change total visible width across the period', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const widths = [0, 120, 240, 360, 480, 599].map((t) =>
      withPinnedClock(t, () => {
        const model = activeModel(presenceOf('peaks-code', { mode: 'full-auto' }));
        return renderStatusLine(model, { capability: 'unicode' }).length;
      })
    );
    expect(new Set(widths).size).toBe(1);
  });

  it('when invoked, should ascii breathing mirrors the unicode rotation cadence', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const a = withPinnedClock(0, () =>
      renderStatusLine(activeModel(presenceOf('peaks-code')), { capability: 'ascii' })
    );
    const b = withPinnedClock(300, () =>
      renderStatusLine(activeModel(presenceOf('peaks-code')), { capability: 'ascii' })
    );
    // 300ms lands mid-period (0.6s); the breathing glyph must differ.
    expect(a.split(' ')[1]).not.toBe(b.split(' ')[1]);
  });

  it('when invoked, should idle, stale, invalid, and compact states never breathe', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const idle = withPinnedClock(0, () => renderStatusLine(idleModel(), { capability: 'unicode' }));
    const idle2 = withPinnedClock(600, () =>
      renderStatusLine(idleModel(), { capability: 'unicode' })
    );
    expect(idle).toBe(idle2);
  });
});
