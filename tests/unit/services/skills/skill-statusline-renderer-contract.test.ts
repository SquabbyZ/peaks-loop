// tests/unit/services/skills/skill-statusline-renderer-contract.test.ts
//
// Behaviour and a11y contracts: attention-gate classification, capability
// defaults/boundaries, output hygiene, resolveStatusLineCapability and the CLI
// JSON envelope. Split out of skill-statusline-renderer.test.ts (5.0.8); every
// case is moved verbatim.
//
// Dimensions covered: render, behavior, a11y. Omitted: integration (pure
// formatting layer — no fs, no subprocess, no real clock).

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import type { StatusLineModel } from '~/src/services/skills/skill-statusline-service';
import {
  renderStatusLine,
  resolveStatusLineCapability,
  type StatusLineCapability,
  type StatusLineRenderOptions
} from '~/src/services/skills/skill-statusline-renderer';
import {
  activeModel,
  compactActiveModel,
  idleModel,
  invalidModel,
  presenceOf,
  staleModel,
  stripped,
  withPinnedClock
} from './_skill-statusline-renderer-helpers.js';

declareDimensions(
  'tests/unit/services/skills/skill-statusline-renderer-contract.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'Pure formatting layer — no fs, no subprocess, no real clock.'
    }
  ]
);

describe('Scenario: behavior — attention-gate classification', () => {
  it('when invoked, should routine gate (startup) does NOT surface gate label but mode token still appears for peaks-code', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const presence = presenceOf('peaks-code', { mode: 'assisted', gate: 'startup' });
    const out = withPinnedClock(0, () =>
      renderStatusLine(activeModel(presence), { capability: 'unicode' })
    );
    // Routine gate stays hidden.
    expect(out).not.toContain('startup');
    expect(out).not.toContain('gate:');
    // Mode IS shown because peaks-code owns the mode taxonomy.
    expect(out).toContain('[assisted]');
  });

  it('when invoked, should attention-gate classification surfaces warning glyph with the human-readable gate label', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const presence = presenceOf('peaks-code', { gate: 'qa-validation' });
    expect(stripped(renderStatusLine(activeModel(presence), { capability: 'unicode' }))).toBe(
      'Peaks ! peaks-code · QA → peaks-loop'
    );
  });

  it('when invoked, should ascii capability also surfaces attention gate with ASCII glyphs', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const presence = presenceOf('peaks-code', { gate: 'qa-validation' });
    expect(renderStatusLine(activeModel(presence), { capability: 'ascii' })).toBe(
      'Peaks ! peaks-code . QA -> peaks-loop'
    );
  });
});

describe('Scenario: behavior — defaults and capability boundaries', () => {
  it('when invoked, should default capability is unicode (cyan escape is emitted even without options)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const out = withPinnedClock(0, () => renderStatusLine(model));
    // Same marquee-anchored expected string as the explicit unicode
    // capability test — the default tier matches `unicode`.
    expect(out).toBe(
      '\x1b[1;38;2;90;101;216m\x1b[1;38;2;224;224;224mPe\x1b[0maks\x1b[0m \x1b[1;38;2;90;101;216m●\x1b[0m \x1b[1;38;2;90;101;216mpeaks-code\x1b[0m\x1b[1;38;2;90;101;216m → \x1b[0mpeaks-loop'
    );
  });

  it('when invoked, should covers every capability literal at runtime', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const allCaps: StatusLineCapability[] = ['ansi-unicode', 'unicode', 'ascii'];
    for (const cap of allCaps) {
      const model = activeModel(presenceOf('peaks-code'));
      const out = renderStatusLine(model, { capability: cap });
      expect(typeof out).toBe('string');
      expect(out.length).toBeGreaterThan(0);
    }
  });

  it('when invoked, should idle without projectRoot renders without the → suffix', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = idleModel(null);
    expect(stripped(renderStatusLine(model, { capability: 'unicode' }))).toBe('Peaks ○ empty');
    expect(renderStatusLine(model, { capability: 'ascii' })).toBe('Peaks o empty');
  });

  it('when invoked, should options object is structurally accepted for every capability', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const opts: StatusLineRenderOptions = { capability: 'unicode' };
    const optsAscii: StatusLineRenderOptions = { capability: 'ascii' };
    const optsAnsi: StatusLineRenderOptions = { capability: 'ansi-unicode' };
    expect(opts.capability).toBe('unicode');
    expect(optsAscii.capability).toBe('ascii');
    expect(optsAnsi.capability).toBe('ansi-unicode');
  });
});

describe('Scenario: a11y — output hygiene and forbidden glyphs', () => {
  it('when invoked, should unicode output is single-line', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code'));
    const out = renderStatusLine(model, { capability: 'unicode' });
    expect(out).not.toMatch(/\n/);
  });

  it('when invoked, should output never contains the legacy mountain glyphs', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const capabilities: StatusLineCapability[] = ['unicode', 'ascii', 'ansi-unicode'];
    const models: StatusLineModel[] = [
      activeModel(presenceOf('peaks-code')),
      activeModel(presenceOf('peaks-code', { mode: 'assisted', gate: 'startup' })),
      activeModel(presenceOf('peaks-code', { gate: 'qa-validation' })),
      idleModel(),
      staleModel(presenceOf('peaks-code'), 25 * 60 * 60 * 1000),
      invalidModel()
    ];
    for (const cap of capabilities) {
      for (const model of models) {
        const out = renderStatusLine(model, { capability: cap });
        expect(out).not.toContain('⛰');
        expect(out).not.toContain('🏔');
      }
    }
  });

  it('when invoked, should output never contains a CLI verb (peaks <verb>) or mode/gate colon labels', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'assisted', gate: 'startup' }));
    const out = renderStatusLine(model, { capability: 'unicode' });
    expect(out).not.toMatch(/\bpeaks\s+[a-z][a-z0-9-]*\b/);
    expect(out).not.toContain('mode:');
    expect(out).not.toContain('gate:');
  });

  it('when invoked, should rendered string never balloons beyond the small model surface', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = activeModel(presenceOf('peaks-code', { mode: 'assisted', gate: 'startup' }));
    const out = renderStatusLine(model, { capability: 'unicode' });
    // 200 byte ceiling: the marquee highlight SGR + brand purple
    // every glyph roughly doubles the byte length of the stripped
    // text. The visible line itself stays under ~50 characters.
    expect(out.length).toBeLessThanOrEqual(200);
  });
});

describe('Scenario: resolveStatusLineCapability — pure deterministic resolution', () => {
  const emptyEnv: NodeJS.ProcessEnv = {};

  it('when invoked, should isTTY=true selects ansi-unicode', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    expect(resolveStatusLineCapability({ env: emptyEnv, isTTY: true })).toBe('ansi-unicode');
  });

  it('when invoked, should isTTY=false falls back to unicode (still ANSI-colored but identical glyphs)', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    expect(resolveStatusLineCapability({ env: emptyEnv, isTTY: false })).toBe('unicode');
  });

  it('when invoked, should PEAKS_STATUSLINE_ASCII=1 downgrades to ascii', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = resolveStatusLineCapability({
      env: { PEAKS_STATUSLINE_ASCII: '1' },
      isTTY: true
    });
    expect(result).toBe('ascii');
  });

  it('when invoked, should PEAKS_STATUSLINE_ASCII=1 also overrides isTTY=true', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = resolveStatusLineCapability({
      env: { PEAKS_STATUSLINE_ASCII: 'yes' },
      isTTY: true
    });
    expect(result).toBe('ascii');
  });

  it('when invoked, should forced=ascii overrides PEAKS_STATUSLINE_ASCII and isTTY', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = resolveStatusLineCapability({
      env: { PEAKS_STATUSLINE_ASCII: '1' },
      isTTY: true,
      forced: 'ascii'
    });
    expect(result).toBe('ascii');
  });

  it('when invoked, should forced=ansi-unicode overrides PEAKS_STATUSLINE_ASCII', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const result = resolveStatusLineCapability({
      env: { PEAKS_STATUSLINE_ASCII: '1' },
      isTTY: false,
      forced: 'ansi-unicode'
    });
    expect(result).toBe('ansi-unicode');
  });

  it('when invoked, should resolution is deterministic — same inputs always yield the same capability', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const a = resolveStatusLineCapability({ env: emptyEnv, isTTY: true });
    const b = resolveStatusLineCapability({ env: emptyEnv, isTTY: true });
    expect(a).toBe(b);
  });
});

describe('Scenario: CLI capability matrix — JSON envelope preserves the rendered string verbatim', () => {
  it('when invoked, should unicode json output contains the rendered text including cyan escape', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({ kind: 'compacting', filledCells: 4, triggerRatio: 0.87 });
    const text = renderStatusLine(model, { capability: 'unicode' });
    const envelope = { ok: true, command: 'statusline.render', data: { text } };
    const json = JSON.stringify(envelope, null, 2);
    const parsed = JSON.parse(json) as { ok: boolean; command: string; data: { text: string } };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe('statusline.render');
    expect(stripped(parsed.data.text)).toBe('Peaks ◒ [████░░░░] compacting · 87% → peaks-loop');
    expect(parsed.data.text).toContain('\x1b[1;38;2;90;101;216m');
  });

  it('when invoked, should ascii capability produces an ANSI-free envelope payload', () => {
    // given: the test setup
    // when:  the function under test is invoked
    // then:  the result matches the expectation
    const model = compactActiveModel({
      kind: 'completed',
      filledCells: 8,
      triggerRatio: 0.87,
      afterRatio: 0.42
    });
    const text = renderStatusLine(model, { capability: 'ascii' });
    expect(text).not.toContain('\x1b[');
    const envelope = { ok: true, command: 'statusline.render', data: { text } };
    const parsed = JSON.parse(JSON.stringify(envelope)) as { data: { text: string } };
    expect(parsed.data.text).toBe('Peaks * [########] compacted . 87% -> 42% -> peaks-loop');
  });
});
