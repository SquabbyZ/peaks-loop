// tests/unit/services/design/audit/spacing-measure.test.ts
//
// Branch coverage for spacing measurement: every parseSpacingValue outcome
// (keywords, variables, functions, px/rem/unitless, overflow, bad units), class
// utility samples (variants, importance, auto, arbitrary values, overflow),
// inline-style and CSS/SCSS declaration regions, multi-value splitting, source
// order and per-source memoization.
//
// Dimensions covered:
//   - behavior: measurement tuples for each input shape
//   - render:   exact sample records (file, line, property, raw, px, step, variable, reason)
//
// Omitted:
//   - integration: pure over in-memory AuditSource values; no filesystem/network
//   - a11y: findings are structured records with no human-facing message surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import type { AuditSource } from '../../../../../src/services/design/audit/audit-finding.js';
import {
  measureSpacing,
  parseSpacingValue
} from '../../../../../src/services/design/audit/spacing-measure.js';

declareDimensions(
  'tests/unit/services/design/audit/spacing-measure.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the measurement helpers are pure over in-memory sources' },
    { dim: 'a11y', reason: 'samples are structured records with no user-facing message' }
  ]
);

function tuple(sample: {
  raw: string;
  property: string;
  px: number | null;
  step: number | null;
  variable: string | null;
  reason: string | null;
}): [string, string, number | null, number | null, string | null, string | null] {
  return [sample.raw, sample.property, sample.px, sample.step, sample.variable, sample.reason];
}

describe('Scenario: behavior — parseSpacingValue keywords and functions', () => {
  it('when the text is empty or a deliberate keyword, should return null', () => {
    // given: empty, whitespace and every spacing keyword in mixed case
    // when: parseSpacingValue runs on each
    // then: every deliberate keyword is ignored with null
    const inputs = [
      '',
      '   ',
      'auto',
      'AUTO',
      'inherit',
      'initial',
      'unset',
      'revert',
      'revert-layer',
      'none',
      'normal',
      ' Normal '
    ];
    for (const input of inputs) {
      expect(parseSpacingValue(input), JSON.stringify(input)).toBeNull();
    }
  });

  it('when the value is a var or CSS function, should record the variable or function reason', () => {
    // given: var() calls with spacing and every recognised function form plus a word without a call
    // when: parseSpacingValue runs on each
    // then: var records the variable name, each function records its reason and the word is unrecognised
    expect(parseSpacingValue('var(--space-4)')).toEqual({
      px: null,
      variable: '--space-4',
      reason: 'variable --space-4'
    });
    expect(parseSpacingValue('  var(  --gap-x-2 )')).toEqual({
      px: null,
      variable: '--gap-x-2',
      reason: 'variable --gap-x-2'
    });
    for (const [name, input] of [
      ['calc', 'calc(1px + 2px)'],
      ['clamp', 'clamp(1px, 2px, 3px)'],
      ['min', 'min(1px, 2rem)'],
      ['max', 'max(1px, 10%)'],
      ['color-mix', 'color-mix(in srgb, red, blue)'],
      ['env', 'env(safe-area-inset-top)']
    ] as const) {
      expect(parseSpacingValue(input), name).toEqual({
        px: null,
        variable: null,
        reason: `${name}()`
      });
    }
    expect(parseSpacingValue('minimum')).toEqual({
      px: null,
      variable: null,
      reason: 'unrecognised unit'
    });
  });

  it('when the value is an absolute number, should convert rem and report unparseable inputs', () => {
    // given: px, unitless, rem, uppercase unit, malformed and overflowing numbers
    // when: parseSpacingValue runs on each
    // then: valid numbers resolve to px and malformed or infinite values carry reasons
    expect(parseSpacingValue('12px')).toEqual({ px: 12, variable: null, reason: null });
    expect(parseSpacingValue('-4')).toEqual({ px: -4, variable: null, reason: null });
    expect(parseSpacingValue('.5rem')).toEqual({ px: 8, variable: null, reason: null });
    expect(parseSpacingValue('2REM')).toEqual({ px: 32, variable: null, reason: null });
    expect(parseSpacingValue('1.25px')).toEqual({ px: 1.25, variable: null, reason: null });
    expect(parseSpacingValue('0')).toEqual({ px: 0, variable: null, reason: null });
    expect(parseSpacingValue('  8PX  ')).toEqual({ px: 8, variable: null, reason: null });
    for (const bad of ['12em', 'abc', '12 px', 'px', '1.2.3px']) {
      expect(parseSpacingValue(bad), bad).toEqual({
        px: null,
        variable: null,
        reason: 'unrecognised unit'
      });
    }
    expect(parseSpacingValue('9'.repeat(400))).toEqual({
      px: null,
      variable: null,
      reason: 'unparseable number'
    });
  });
});

describe('Scenario: behavior — class utility spacing samples', () => {
  it('when a className carries utilities, variants and arbitrary values, should keep spacing samples only', () => {
    // given: one line with prefixed, variant, important, negative, auto, arbitrary and overflowing utilities
    // when: measureSpacing runs
    // then: spacing tokens are measured in order while non-spacing and auto tokens are skipped
    const source: AuditSource = {
      file: 'pages/card.tsx',
      source: [
        'export function Card() {',
        '  return <div className="p-4 md:px-2.5 !-mt-3 gap-2.5 text-lg p-auto -m-auto m-[12rem] p-[var(--gap)] p-[calc(1px)] p-[auto] p-[1.5px] p-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999" />;',
        '}'
      ].join('\n')
    };
    const samples = measureSpacing([source]);
    expect(samples.map((sample) => sample.file)).toEqual(Array(8).fill('pages/card.tsx'));
    expect(samples.map((sample) => sample.line)).toEqual(Array(8).fill(2));
    expect(samples.map(tuple)).toEqual([
      ['p-4', 'padding', null, 4, null, null],
      ['md:px-2.5', 'padding-inline', null, 2.5, null, null],
      ['!-mt-3', 'margin-top', null, -3, null, null],
      ['gap-2.5', 'gap', null, 2.5, null, null],
      ['m-[12rem]', 'margin', 192, null, null, null],
      ['p-[var(--gap)]', 'padding', null, null, '--gap', 'variable --gap'],
      ['p-[calc(1px)]', 'padding', null, null, null, 'calc()'],
      ['p-[1.5px]', 'padding', 1.5, null, null, null]
    ]);
  });

  it('when utilities sit inside braced and helper class contexts, should measure each span', () => {
    // given: a braced className literal, a cn helper with two arguments and a class with an arbitrary step
    // when: measureSpacing runs
    // then: every spacing utility is captured with its own line
    const source: AuditSource = {
      file: 'pages/list.tsx',
      source: ['const a = <div className={"py-1"} />;', "const b = cn('pl-2', 'space-y-2');"].join(
        '\n'
      )
    };
    const samples = measureSpacing([source]);
    expect(samples.map((sample) => [sample.line, ...tuple(sample)])).toEqual([
      [1, 'py-1', 'padding-block', null, 1, null, null],
      [2, 'pl-2', 'padding-left', null, 2, null, null],
      [2, 'space-y-2', 'space-y', null, 2, null, null]
    ]);
  });
});

describe('Scenario: behavior — declaration spacing in markup and stylesheets', () => {
  it('when inline styles declare spacing, should split multi-values and ignore plain config objects', () => {
    // given: an inline style object with spacing properties plus an unrelated config object
    // when: measureSpacing runs on the TSX source
    // then: only the inline style declarations become samples, with multi-value splitting
    const source: AuditSource = {
      file: 'pages/card.tsx',
      source: [
        'export const Card = () => (',
        "  <div style={{ padding: '12px', margin: 'auto 8px', gap: 'var(--g)', paddingTop: 'calc(1px)', marginInline: '1rem' }} />",
        ');',
        "const config = { padding: '99px' };"
      ].join('\n')
    };
    const samples = measureSpacing([source]);
    expect(samples.map((sample) => [sample.line, ...tuple(sample)])).toEqual([
      [2, '12px', 'padding', 12, null, null, null],
      [2, '8px', 'margin', 8, null, null, null],
      [2, 'var(--g)', 'gap', null, null, '--g', 'variable --g'],
      [2, 'calc(1px)', 'paddingTop', null, null, null, 'calc()'],
      [2, '1rem', 'marginInline', 16, null, null, null]
    ]);
  });

  it('when a CSS or SCSS file declares spacing, should read declarations and skip custom properties and keywords', () => {
    // given: a CSS stylesheet with spacing declarations, a custom property and a keyword plus an SCSS file
    // when: measureSpacing runs on both sources
    // then: the CSS samples are measured in order and the SCSS rem is converted
    const css: AuditSource = {
      file: 'styles/page.css',
      source: [
        '.card {',
        '  --padding: 13px;',
        '  padding: 20px 12px;',
        '  padding-inline-start: 4px;',
        '  margin-top: var(--space-2);',
        '  row-gap: 2rem;',
        '  gap: env(safe-area-inset-top);',
        '  padding: auto;',
        '  padding: .5px;',
        '}'
      ].join('\n')
    };
    const scss: AuditSource = {
      file: 'styles/extra.scss',
      source: ['.x {', '  padding: 1rem;', '}'].join('\n')
    };
    expect(measureSpacing([css]).map((sample) => [sample.line, ...tuple(sample)])).toEqual([
      [3, '20px', 'padding', 20, null, null, null],
      [3, '12px', 'padding', 12, null, null, null],
      [4, '4px', 'padding-inline-start', 4, null, null, null],
      [5, 'var(--space-2)', 'margin-top', null, null, '--space-2', 'variable --space-2'],
      [6, '2rem', 'row-gap', 32, null, null, null],
      [7, 'env(safe-area-inset-top)', 'gap', null, null, null, 'env()'],
      [9, '.5px', 'padding', 0.5, null, null, null]
    ]);
    expect(measureSpacing([scss]).map((sample) => [sample.line, ...tuple(sample)])).toEqual([
      [2, '1rem', 'padding', 16, null, null, null]
    ]);
  });
});

describe('Scenario: behavior — source ordering and memoization', () => {
  it('when multiple sources are measured, should flatten samples in source order and memoize by object', () => {
    // given: two sources and then a mutated source object plus a fresh object with a new body
    // when: measureSpacing runs repeatedly
    // then: samples concatenate in source order and only a new source object recomputes
    const first: AuditSource = {
      file: 'pages/a.tsx',
      source: `const A = () => <div className="p-4" style={{ margin: '2px' }} />;`
    };
    const second: AuditSource = {
      file: 'styles/b.scss',
      source: ['.x {', '  padding: 1rem;', '}'].join('\n')
    };
    expect(measureSpacing([first, second]).map((sample) => [sample.file, sample.raw])).toEqual([
      ['pages/a.tsx', 'p-4'],
      ['pages/a.tsx', '2px'],
      ['styles/b.scss', '1rem']
    ]);
    expect(measureSpacing([])).toEqual([]);
    first.source = `const B = () => <div className="p-8" />;`;
    expect(measureSpacing([first]).map((sample) => sample.raw)).toEqual(['p-4', '2px']);
    const fresh: AuditSource = { file: first.file, source: first.source };
    expect(measureSpacing([fresh]).map((sample) => tuple(sample))).toEqual([
      ['p-8', 'padding', null, 8, null, null]
    ]);
  });
});
