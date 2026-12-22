// tests/unit/services/design/surface-measure.test.ts
//
// Radius and shadow measurement for the S7 audit: length parsing, radius tiers
// from CSS declarations and Tailwind classes, shadow blur extraction and the
// per-source memo.
//
// Dimensions: behavior, render. Omitted: integration — pure in-memory source
// analysis with no filesystem or network boundary; a11y — these helpers emit no
// user-facing text, exit code or message.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { AuditSource } from '../../../../src/services/design/audit/audit-finding.js';
import {
  measureRadius,
  measureShadows,
  parseLength,
  radiusUtility,
  radiusValue,
  shadowBlur
} from '../../../../src/services/design/audit/surface-measure.js';

declareDimensions(
  'tests/unit/services/design/surface-measure.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory source analysis with no filesystem or network boundary'
    },
    { dim: 'a11y', reason: 'these helpers emit no user-facing text, exit code or message' }
  ]
);

describe('(behavior) length parsing and radius values', () => {
  it('when a length is readable, should convert px, rem and bare numbers', () => {
    // given: px, rem, uppercase rem, negative, bare decimal and zero strings
    // when: parseLength parses each one
    // then: px stays numeric and a rem value is multiplied by 16
    expect(parseLength('8px')).toBe(8);
    expect(parseLength(' 0.5rem ')).toBe(8);
    expect(parseLength('2REM')).toBe(32);
    expect(parseLength('-4px')).toBe(-4);
    expect(parseLength('.5')).toBe(0.5);
    expect(parseLength('0')).toBe(0);
  });

  it('when a length is unreadable or overflows, should return null', () => {
    // given: a percentage, an unknown unit, text and a huge digit string
    // when: parseLength parses each one
    // then: none of them produces a finite px length
    expect(parseLength('')).toBeNull();
    expect(parseLength('50%')).toBeNull();
    expect(parseLength('4em')).toBeNull();
    expect(parseLength('abc')).toBeNull();
    expect(parseLength('9'.repeat(400))).toBeNull();
  });

  it('when a radius value uses a function, should mark it unreadable', () => {
    // given: radius values built from var, calc, clamp, min, max and env
    // when: radiusValue parses each one
    // then: each keeps the raw value as its tier and carries no px
    const rawValues = [
      'var(--radius)',
      'calc(2px + 1rem)',
      'clamp(1px, 2px, 3px)',
      'min(4px)',
      'max(4px)',
      'env(safe-area-inset-top)'
    ];
    for (const raw of rawValues) {
      expect(radiusValue(` ${raw} `)).toEqual({ tier: raw, px: null, unreadable: true });
    }
  });

  it('when a radius is a length or a keyword, should derive its tier and px', () => {
    // given: a rem value, a fractional px value, a percentage and a keyword
    // when: radiusValue parses each one
    // then: readable lengths get a numeric tier and keywords stay as written
    expect(radiusValue('0.5rem')).toEqual({ tier: '8', px: 8, unreadable: false });
    expect(radiusValue('4.567px')).toEqual({ tier: '4.57', px: 4.567, unreadable: false });
    expect(radiusValue('50%')).toEqual({ tier: '50%', px: null, unreadable: false });
    expect(radiusValue('full')).toEqual({ tier: 'full', px: null, unreadable: false });
  });

  it('when a rounded utility is parsed, should map sides, none and arbitrary values', () => {
    // given: rounded utilities with no suffix, none, brackets, sides and a keyword
    // when: radiusUtility parses each body
    // then: only rounded-none and non-radius utilities yield null
    expect(radiusUtility('rounded')).toEqual({ tier: 'rounded', px: null });
    expect(radiusUtility('rounded-none')).toBeNull();
    expect(radiusUtility('rounded-[6px]')).toEqual({ tier: '6', px: 6 });
    expect(radiusUtility('rounded-[2rem]')).toEqual({ tier: '32', px: 32 });
    expect(radiusUtility('rounded-[50%]')).toEqual({ tier: '[50%]', px: null });
    expect(radiusUtility('rounded-t')).toEqual({ tier: 'rounded', px: null });
    expect(radiusUtility('rounded-bl')).toEqual({ tier: 'rounded', px: null });
    expect(radiusUtility('rounded-lg')).toEqual({ tier: 'rounded-lg', px: null });
    expect(radiusUtility('p-4')).toBeNull();
  });
});

describe('(behavior) shadow blur extraction', () => {
  it('when a shadow has readable lengths, should return the maximum third-length blur', () => {
    // given: px, underscore-separated, inset, colour-terminated and layered shadows
    // when: shadowBlur reads each one
    // then: the blur is the third length, maxed across comma layers
    expect(shadowBlur('0 2px 4px rgba(0, 0, 0, 0.2)')).toBe(4);
    expect(shadowBlur('0_4px_12px_rgba(0,0,0,0.3)')).toBe(12);
    expect(shadowBlur('inset 0 1px 2px 4px')).toBe(2);
    expect(shadowBlur('0 0 3px #000')).toBe(3);
    expect(shadowBlur('0 0')).toBe(0);
    expect(shadowBlur('0 0 0 1px red, 0 4px 8px red')).toBe(8);
  });

  it('when a shadow is runtime-only or has no readable lengths, should return null', () => {
    // given: var shadows, a calc first length, an empty value and a bare colour
    // when: shadowBlur reads each one
    // then: every unreadable shadow yields null rather than 0
    expect(shadowBlur('var(--shadow)')).toBeNull();
    expect(shadowBlur('0 0 4px var(--shadow)')).toBeNull();
    expect(shadowBlur('calc(2px) 4px 6px')).toBeNull();
    expect(shadowBlur('')).toBeNull();
    expect(shadowBlur('rgba(0,0,0,0.4)')).toBeNull();
  });
});

describe('(behavior) measuring radius samples from sources', () => {
  it('when a stylesheet declares border-radius values, should emit one sample per value', () => {
    // given: a CSS file with multi-value, rem, var and percentage radii
    // when: measureRadius scans it
    // then: each value becomes a sample on its declaration line with its tier
    const css: AuditSource = {
      file: 'theme.css',
      source: [
        '.card {',
        '  border-radius: 4px 8px;',
        '  border-radius: 0.5rem;',
        '  border-radius: var(--radius);',
        '  border-radius: 50%;',
        '}'
      ].join('\n')
    };
    expect(measureRadius([css])).toEqual([
      { file: 'theme.css', line: 2, raw: '4px', tier: '4', px: 4, unreadable: false },
      { file: 'theme.css', line: 2, raw: '8px', tier: '8', px: 8, unreadable: false },
      { file: 'theme.css', line: 3, raw: '0.5rem', tier: '8', px: 8, unreadable: false },
      {
        file: 'theme.css',
        line: 4,
        raw: 'var(--radius)',
        tier: 'var(--radius)',
        px: null,
        unreadable: true
      },
      { file: 'theme.css', line: 5, raw: '50%', tier: '50%', px: null, unreadable: false }
    ]);
  });

  it('when a component uses inline radius and rounded classes, should read both contexts', () => {
    // given: a TSX component with an unrelated config object, an inline radius and classes
    // when: measureRadius scans it
    // then: only the style object and class contexts contribute samples
    const tsx: AuditSource = {
      file: 'card.tsx',
      source: [
        "const cfg = { borderRadius: '99px' };",
        'export function Card() {',
        '  return <div className="rounded-lg rounded-none rounded-[6px] rounded-t md:rounded-xl" style={{ borderRadius: \'12px\' }} />;',
        '}'
      ].join('\n')
    };
    const samples = measureRadius([tsx]);
    expect(
      samples.map(({ line, raw, tier, px, unreadable }) => [line, raw, tier, px, unreadable])
    ).toEqual([
      [3, '12px', '12', 12, false],
      [3, 'rounded-lg', 'rounded-lg', null, false],
      [3, 'rounded-[6px]', '6', 6, false],
      [3, 'rounded-t', 'rounded', null, false],
      [3, 'md:rounded-xl', 'rounded-xl', null, false]
    ]);
    expect(samples.some((entry) => entry.raw === '99px')).toBe(false);
  });

  it('when the same source object is measured twice, should reuse the memo and isolate clones', () => {
    // given: one source object and a distinct object with the same body
    // when: measureRadius runs for the original twice and for the clone
    // then: the memo returns the same sample object while the clone recomputes
    const source: AuditSource = { file: 'a.css', source: '.a { border-radius: 4px; }' };
    const first = measureRadius([source]);
    const second = measureRadius([source]);
    const clone = measureRadius([{ ...source }]);
    expect(second[0]).toBe(first[0]);
    expect(clone[0]).not.toBe(first[0]);
    expect(clone).toEqual(first);
  });
});

describe('(behavior) measuring shadow samples from sources', () => {
  it('when a stylesheet declares box-shadow values, should emit each with its blur', () => {
    // given: a CSS file with readable, inset, variable and colour-terminated shadows
    // when: measureShadows scans it
    // then: each declaration is reported on its line with its blur
    const css: AuditSource = {
      file: 'theme.css',
      source: [
        '.box {',
        '  box-shadow: 0 2px 4px black;',
        '  box-shadow: inset 0 1px;',
        '  box-shadow: var(--shadow);',
        '  box-shadow: 0 0 6px #000;',
        '}'
      ].join('\n')
    };
    const shadows = measureShadows([css]);
    expect(shadows).toEqual([
      { file: 'theme.css', line: 2, raw: '0 2px 4px black', blurPx: 4 },
      { file: 'theme.css', line: 3, raw: 'inset 0 1px', blurPx: 0 },
      { file: 'theme.css', line: 4, raw: 'var(--shadow)', blurPx: null },
      { file: 'theme.css', line: 5, raw: '0 0 6px #000', blurPx: 6 }
    ]);
    expect(measureShadows([css])[0]).toBe(shadows[0]);
  });

  it('when a component uses an inline and arbitrary shadow, should read both', () => {
    // given: a TSX component with an inline boxShadow and two arbitrary shadow classes
    // when: measureShadows scans it
    // then: layered inline blur is maxed and arbitrary classes are measured
    const tsx: AuditSource = {
      file: 'card.tsx',
      source: [
        'export function Card() {',
        '  return <div className="shadow-[0_4px_12px_rgba(0,0,0,0.3)] shadow-md shadow-[var(--s)]" style={{ boxShadow: \'0 0 0 1px red, 0 4px 8px red\' }} />;',
        '}'
      ].join('\n')
    };
    expect(measureShadows([tsx])).toEqual([
      { file: 'card.tsx', line: 2, raw: '0 0 0 1px red, 0 4px 8px red', blurPx: 8 },
      {
        file: 'card.tsx',
        line: 2,
        raw: 'shadow-[0_4px_12px_rgba(0,0,0,0.3)]',
        blurPx: 12
      },
      { file: 'card.tsx', line: 2, raw: 'shadow-[var(--s)]', blurPx: null }
    ]);
  });
});

describe('(render) sample shapes', () => {
  it('when radius and shadow samples are produced, should expose only documented keys', () => {
    // given: a source with one radius and one shadow
    // when: both measuring functions run
    // then: radius samples carry six fields and shadow samples carry four
    const source: AuditSource = {
      file: 'a.css',
      source: '.a { border-radius: 4px; box-shadow: 0 0 2px #000; }'
    };
    const [radius] = measureRadius([source]);
    const [shadow] = measureShadows([source]);
    expect(Object.keys(radius ?? {}).sort()).toEqual([
      'file',
      'line',
      'px',
      'raw',
      'tier',
      'unreadable'
    ]);
    expect(Object.keys(shadow ?? {}).sort()).toEqual(['blurPx', 'file', 'line', 'raw']);
  });
});
