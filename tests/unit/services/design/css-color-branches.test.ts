// tests/unit/services/design/css-color-branches.test.ts
//
// Branch coverage for the CSS colour literal converter: hex shapes, rgb/hsl
// branches, oklch/oklab maths, gamma threshold and refused notations.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { toRenderableColor } from '../../../../src/services/design/css-color.js';

declareDimensions(
  'tests/unit/services/design/css-color-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string conversion over in-memory values; no fs, process or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'no user-facing text or exit code; null is the honest gap the caller records'
    }
  ]
);

describe('Scenario: render — hex and rgb/rgba inputs', () => {
  it('when a hex literal has 3, 6 or 8 digits, should render lowercase six-digit hex', () => {
    // given: trimmed shorthand, full, uppercase and alpha hex literals
    // when: each is converted
    // then: only the first six lowercase digits remain
    expect(toRenderableColor('#ABC')).toBe('#aabbcc');
    expect(toRenderableColor('  #0F62FE  ')).toBe('#0f62fe');
    expect(toRenderableColor('#0f62feff')).toBe('#0f62fe');
  });

  it('when a hex literal has an unsupported length or digit, should return null', () => {
    // given: a 4-digit hex, a 5-digit hex and non-hex digits
    // when: each is converted
    // then: every one is refused rather than guessed
    expect(toRenderableColor('#1234')).toBeNull();
    expect(toRenderableColor('#12345')).toBeNull();
    expect(toRenderableColor('#gggggg')).toBeNull();
    expect(toRenderableColor('#1234567')).toBeNull();
  });

  it('when rgb or rgba channels carry spaces, slashes or alpha, should read the first three', () => {
    // given: comma, whitespace/slash and rgba forms
    // when: each is converted
    // then: the first three channels become hex
    expect(toRenderableColor('rgb(15, 98, 254)')).toBe('#0f62fe');
    expect(toRenderableColor('rgb(15 98 254 / 50%)')).toBe('#0f62fe');
    expect(toRenderableColor('rgba(1,2,3,0.5)')).toBe('#010203');
    expect(toRenderableColor('rgb( 15 , 98 , 254 )')).toBe('#0f62fe');
  });

  it('when rgb channels are out of range or fractional, should clamp and round', () => {
    // given: a channel above 255, below 0 and a fractional channel
    // when: it is converted
    // then: values clamp to 0..255 and round to the nearest byte
    expect(toRenderableColor('rgb(300, -5, 127.4)')).toBe('#ff007f');
  });

  it('when rgb has fewer than three channels or a non-number, should return null', () => {
    // given: two-channel rgb and a non-numeric channel
    // when: each is converted
    // then: both are refused
    expect(toRenderableColor('rgb(0, 0)')).toBeNull();
    expect(toRenderableColor('rgb(1, x, 3)')).toBeNull();
    expect(toRenderableColor('rgba(1, 2)')).toBeNull();
  });
});

describe('Scenario: behavior — hsl/hsla branches', () => {
  it('when hsl names the primary and secondary anchors, should map each hue correctly', () => {
    // given: hue 0, 60, 120, 180, 240 and 300 at full saturation and half lightness
    // when: each is converted
    // then: each produces the standard sRGB primary or secondary hex
    expect(toRenderableColor('hsl(0, 100%, 50%)')).toBe('#ff0000');
    expect(toRenderableColor('hsl(60, 100%, 50%)')).toBe('#ffff00');
    expect(toRenderableColor('hsl(120, 100%, 50%)')).toBe('#00ff00');
    expect(toRenderableColor('hsl(180, 100%, 50%)')).toBe('#00ffff');
    expect(toRenderableColor('hsl(240, 100%, 50%)')).toBe('#0000ff');
    expect(toRenderableColor('hsl(300, 100%, 50%)')).toBe('#ff00ff');
  });

  it('when hue is degrees-suffixed or outside 0..360, should wrap it and accept deg', () => {
    // given: 360, negative -120, 480deg and uppercase HSLA
    // when: each is converted
    // then: the hue wraps modulo 360 and the deg suffix is accepted
    expect(toRenderableColor('hsl(360, 100%, 50%)')).toBe('#ff0000');
    expect(toRenderableColor('hsl(-120, 100%, 50%)')).toBe('#0000ff');
    expect(toRenderableColor('hsl(480deg, 100%, 50%)')).toBe('#00ff00');
    expect(toRenderableColor('HSLA(120, 100%, 50%, 0.5)')).toBe('#00ff00');
  });

  it('when saturation is zero or lightness is not half, should handle both lightness sides', () => {
    // given: grey saturation zero, light 75%, dark 25% and a mid tone
    // when: each is converted
    // then: greys collapse and the q formula takes each lightness branch
    expect(toRenderableColor('hsl(0, 0%, 50%)')).toBe('#808080');
    expect(toRenderableColor('hsl(0, 100%, 75%)')).toBe('#ff8080');
    expect(toRenderableColor('hsl(120, 100%, 25%)')).toBe('#008000');
    expect(toRenderableColor('hsl(200, 50%, 40%)')).toBe('#337799');
    expect(toRenderableColor('hsl(359, 10%, 10%)')).toBe('#1c1717');
  });

  it('when hsl has too few parts or an unparseable channel, should return null', () => {
    // given: short hsl, non-numeric hue, unitless saturation and bad lightness
    // when: each is converted
    // then: all are refused
    expect(toRenderableColor('hsl(0, 100%)')).toBeNull();
    expect(toRenderableColor('hsl(foo, 100%, 50%)')).toBeNull();
    expect(toRenderableColor('hsl(0, 10, 50%)')).toBeNull();
    expect(toRenderableColor('hsl(0, 100%, x)')).toBeNull();
  });
});

describe('Scenario: behavior — oklch and oklab inputs', () => {
  it('when oklch or oklab use plain or percent lightness, should convert the anchors', () => {
    // given: oklch with plain and percent lightness and oklab with plain and percent
    // when: each is converted
    // then: white, black and red anchors render as hex
    expect(toRenderableColor('oklch(1 0 0)')).toBe('#ffffff');
    expect(toRenderableColor('oklch(0 0 0)')).toBe('#000000');
    expect(toRenderableColor('oklch(100% 0 0)')).toBe('#ffffff');
    expect(toRenderableColor('oklch(0.62796 0.25768 29.23deg)')).toBe('#ff0000');
    expect(toRenderableColor('oklab(0.62796 0.22486 0.12585)')).toBe('#ff0000');
    expect(toRenderableColor('oklab(62.796% 0.22486 0.12585)')).toBe('#ff0000');
  });

  it('when oklch or oklab are out of gamut, should clamp channels to a valid hex', () => {
    // given: an extreme oklch chroma that pushes sRGB channels out of gamut
    // when: it is converted
    // then: the result is still a six-digit lowercase hex
    const rendered = toRenderableColor('oklch(0.5 0.4 200)');
    expect(rendered).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('when oklch has too few or non-numeric parts, should return null', () => {
    // given: short oklch and each invalid channel position
    // when: each is converted
    // then: all are refused
    expect(toRenderableColor('oklch(0.5 0.1)')).toBeNull();
    expect(toRenderableColor('oklch(0.5 x 10)')).toBeNull();
    expect(toRenderableColor('oklch(0.5 0.1 x)')).toBeNull();
    expect(toRenderableColor('oklch(zz 0.1 10)')).toBeNull();
  });

  it('when oklab has too few or non-numeric parts, should return null', () => {
    // given: short oklab and each invalid channel position
    // when: each is converted
    // then: all are refused
    expect(toRenderableColor('oklab(0.5 0.1)')).toBeNull();
    expect(toRenderableColor('oklab(0.5 x 0.1)')).toBeNull();
    expect(toRenderableColor('oklab(0.5 0.1 x)')).toBeNull();
    expect(toRenderableColor('oklab(zz 0 0)')).toBeNull();
  });
});

describe('Scenario: behavior — unsupported notations stay null', () => {
  it('when the value is not a colour function or a known name, should return null', () => {
    // given: unknown function, nested function, var reference, name and bare triplet
    // when: each is converted
    // then: none is guessed into a colour
    expect(toRenderableColor('lab(1 2 3)')).toBeNull();
    expect(toRenderableColor('color-mix(in oklch, red 50%, blue)')).toBeNull();
    expect(toRenderableColor('var(--primary)')).toBeNull();
    expect(toRenderableColor('rebeccapurple')).toBeNull();
    expect(toRenderableColor('222.2 47.4% 11.2%')).toBeNull();
    expect(toRenderableColor('')).toBeNull();
  });
});
