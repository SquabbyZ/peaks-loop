// tests/unit/services/design/dom-measure-contrast.test.ts
//
// Branch coverage for CSS colour parsing and WCAG contrast: transparent and
// rgb/rgba forms (comma, whitespace/slash, missing channels, non-numeric alpha,
// clamped alpha), hex shorthand/full/alpha shapes, gamma threshold, luminance,
// contrast ratio with transparent foreground, and large-text thresholds.
//
// Dimensions covered: behavior, render.
// Omitted:
//   integration — pure string/number computation over in-memory values.
//   a11y        — no user-facing text or exit code; null is the honest gap.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  WCAG_LARGE,
  WCAG_NORMAL,
  contrastRatio,
  parseCssColor,
  relativeLuminance,
  requiredContrastRatio
} from '../../../../src/services/design/dom-measure-contrast.js';

declareDimensions(
  'tests/unit/services/design/dom-measure-contrast.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string and number computation over in-memory values with no boundary'
    },
    {
      dim: 'a11y',
      reason: 'no user-facing text or exit code; null records an unmeasurable value'
    }
  ]
);

describe('behavior — parseCssColor accepted forms', () => {
  it('when the value is transparent, should return a zero-alpha black colour', () => {
    // given: the transparent keyword in mixed case with surrounding spaces
    // when: each is parsed
    // then: both become black with zero alpha
    expect(parseCssColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseCssColor('  TRANSPARENT  ')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it('when an rgb or rgba call is given, should parse channels and alpha', () => {
    // given: comma, slash and uppercase rgb/rgba forms
    // when: each is parsed
    // then: channels and alpha are read with alpha defaulting to one
    expect(parseCssColor('rgb(255, 0, 128)')).toEqual({ r: 255, g: 0, b: 128, a: 1 });
    expect(parseCssColor('RGBA(10 20 30 / 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor('rgb(10 20 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
  });

  it('when rgb alpha is out of range or not a number, should clamp or fall back to one', () => {
    // given: alpha above one, below zero, a percentage string and a word
    // when: each rgba value is parsed
    // then: numeric alpha clamps to 0..1 and non-numeric alpha becomes one
    expect(parseCssColor('rgba(1, 2, 3, 5)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseCssColor('rgba(1, 2, 3, -2)')).toEqual({ r: 1, g: 2, b: 3, a: 0 });
    expect(parseCssColor('rgb(1 2 3 / 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseCssColor('rgba(1, 2, 3, nope)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
  });

  it('when a hex colour has 3, 4, 6 or 8 digits, should expand and parse it', () => {
    // given: shorthand, shorthand-with-alpha, full and full-with-alpha hex values
    // when: each is parsed
    // then: shorthand repeats each digit and alpha divides the byte by 255
    expect(parseCssColor('#abc')).toEqual({ r: 170, g: 187, b: 204, a: 1 });
    expect(parseCssColor('#abcd')).toEqual({ r: 170, g: 187, b: 204, a: 0xdd / 255 });
    expect(parseCssColor(' #0F62FE ')).toEqual({ r: 15, g: 98, b: 254, a: 1 });
    expect(parseCssColor('#0F62FE80')).toEqual({ r: 15, g: 98, b: 254, a: 0x80 / 255 });
  });
});

describe('behavior — parseCssColor refused forms', () => {
  it('when rgb has fewer than three channels or non-numeric channels, should return null', () => {
    // given: an rgb call with two channels, with word channels and with a trailing separator
    // when: each is parsed
    // then: every malformed call is refused rather than guessed
    expect(parseCssColor('rgb(1, 2)')).toBeNull();
    expect(parseCssColor('rgb(a, b, c)')).toBeNull();
    expect(parseCssColor('rgb(1, 2,)')).toBeNull();
  });

  it('when the notation is not transparent, rgb or hex, should return null', () => {
    // given: named colours, hsl, a 5-digit hex and an empty string
    // when: each is parsed
    // then: unsupported notations all return null
    expect(parseCssColor('red')).toBeNull();
    expect(parseCssColor('hsl(0, 100%, 50%)')).toBeNull();
    expect(parseCssColor('#12345')).toBeNull();
    expect(parseCssColor('')).toBeNull();
  });
});

describe('behavior — luminance and contrast math', () => {
  it('when channels are below and above the gamma threshold, should apply both branches', () => {
    // given: black (all channels below threshold) and white (all channels above)
    // when: relative luminance is computed
    // then: black is zero and white is one
    expect(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 10);
  });

  it('when black and white are compared, should produce the maximum 21:1 ratio', () => {
    // given: black foreground on white background and the reverse
    // when: contrast ratios are computed
    // then: both directions produce the same 21:1 ratio
    const black = { r: 0, g: 0, b: 0, a: 1 };
    const white = { r: 255, g: 255, b: 255, a: 1 };

    expect(contrastRatio(black, white)).toBeCloseTo(21, 10);
    expect(contrastRatio(white, black)).toBeCloseTo(21, 10);
  });

  it('when the foreground is fully transparent, should return null', () => {
    // given: a transparent foreground and an opaque white background
    // when: the contrast ratio is computed
    // then: the unmeasurable pair is reported as null
    const result = contrastRatio({ r: 0, g: 0, b: 0, a: 0 }, { r: 255, g: 255, b: 255, a: 1 });

    expect(result).toBeNull();
  });

  it('when the foreground is partially transparent, should still compute from its channels', () => {
    // given: a half-transparent black foreground on white
    // when: the contrast ratio is computed
    // then: alpha is kept but not composited, so the ratio stays 21:1
    const ratio = contrastRatio({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 });

    expect(ratio).toBeCloseTo(21, 10);
  });

  it('when foreground and background are identical, should produce a 1:1 ratio', () => {
    // given: the same mid-grey colour for foreground and background
    // when: the contrast ratio is computed
    // then: the ratio is exactly one
    const grey = { r: 128, g: 128, b: 128, a: 1 };

    expect(contrastRatio(grey, grey)).toBe(1);
  });
});

describe('behavior — required contrast thresholds', () => {
  it('when text is 24px or larger, should require the large-text ratio', () => {
    // given: a 24px regular weight and a 30px light weight font
    // when: the required contrast ratio is queried
    // then: both require 3.0, the exported WCAG large threshold
    expect(requiredContrastRatio(24, 400)).toBe(WCAG_LARGE);
    expect(requiredContrastRatio(30, 300)).toBe(WCAG_LARGE);
    expect(WCAG_LARGE).toBe(3);
  });

  it('when bold text is at least 18.66px, should require the large-text ratio', () => {
    // given: the exact 18.66px/700 boundary and a larger bold size
    // when: the required contrast ratio is queried
    // then: both qualify as large text
    expect(requiredContrastRatio(18.66, 700)).toBe(WCAG_LARGE);
    expect(requiredContrastRatio(20, 700)).toBe(WCAG_LARGE);
  });

  it('when text is below the large threshold in size or weight, should require 4.5', () => {
    // given: bold-at-18.65px, bold-at-18.66px-with-699-weight and plain 16px
    // when: the required contrast ratio is queried
    // then: each falls back to the normal-text ratio
    expect(requiredContrastRatio(18.65, 700)).toBe(WCAG_NORMAL);
    expect(requiredContrastRatio(18.66, 699)).toBe(WCAG_NORMAL);
    expect(requiredContrastRatio(16, 400)).toBe(WCAG_NORMAL);
    expect(WCAG_NORMAL).toBe(4.5);
  });
});

describe('render — parsed colour shapes', () => {
  it('when a colour parses, should expose exactly r, g, b and a keys', () => {
    // given: a full hex colour and an rgb colour
    // when: each is parsed
    // then: the returned object has only the four numeric channel keys
    const hex = parseCssColor('#112233');
    const rgb = parseCssColor('rgb(17, 34, 51)');

    expect(Object.keys(hex ?? {}).sort()).toEqual(['a', 'b', 'g', 'r']);
    expect(Object.keys(rgb ?? {}).sort()).toEqual(['a', 'b', 'g', 'r']);
    expect(hex).toEqual(rgb);
  });
});
