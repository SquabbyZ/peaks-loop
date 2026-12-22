// tests/unit/services/quality/quality-style-rules-branches.test.ts
//
// Property classification, hardcoded-value detection, numeric React-style
// hits and the plain-language finding shape for the style rules.
//
// Dimensions covered: render, behavior, a11y.
// Omitted: integration — deterministic value-shape rules with no filesystem,
// process or network boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  STYLE_TOKEN_RULES_VERSION,
  hardcodedValue,
  hasImportant,
  numericValueHit,
  styleFinding
} from '../../../../src/services/quality/quality-style-rules.js';

declareDimensions(
  'tests/unit/services/quality/quality-style-rules-branches.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'pure deterministic value-shape rules with no external IO' }]
);

describe('Scenario: behavior — hardcoded values across every property category', () => {
  it('when a value is empty or only allowed keywords, should return null', () => {
    // given: whitespace-only values and combinations of allowed CSS keywords
    // when: hardcodedValue inspects each declaration
    // then: every empty or keyword-only value is compliant
    expect(hardcodedValue('color', '')).toBeNull();
    expect(hardcodedValue('margin', '   ')).toBeNull();
    expect(hardcodedValue('margin', '0 auto')).toBeNull();
    expect(hardcodedValue('color', 'transparent CURRENTCOLOR')).toBeNull();
    expect(hardcodedValue('box-shadow', 'none')).toBeNull();
  });

  it('when a custom property is declared, should return the custom-property suggestion', () => {
    // given: a custom property declaration with a literal value
    // when: hardcodedValue inspects it
    // then: it is flagged as other with the token-file suggestion
    const hit = hardcodedValue('--brand', '#fff');
    expect(hit).toEqual({
      category: 'other',
      suggestion:
        'Define custom properties in the token file, reference a token, or add a style-allowlist entry with an owner and an expiry.'
    });
  });

  it('when spacing, font-size and radius declarations hold literals, should flag each category', () => {
    // given: literal spacing, font-size and radius values and their token-only pairs
    // when: hardcodedValue runs on each
    // then: only literal values hit, with the category-specific token hint
    expect(hardcodedValue('margin', '8px')?.category).toBe('spacing');
    expect(hardcodedValue('margin', 'calc(var(--space-4) + 8px)')?.category).toBe('spacing');
    expect(hardcodedValue('margin', 'var(--space-4)')).toBeNull();
    expect(hardcodedValue('margin', '0px')).toBeNull();
    expect(hardcodedValue('letter-spacing', '0.5em')?.category).toBe('spacing');
    expect(hardcodedValue('font-size', '1.25rem')?.category).toBe('font-size');
    expect(hardcodedValue('border-radius', '4px')?.category).toBe('radius');
    expect(hardcodedValue('border-radius', '50%')?.category).toBe('radius');
  });

  it('when shadow and border shorthand declarations hold literals, should flag color/shadow', () => {
    // given: box-shadow, color-only shadow and border shorthand declarations
    // when: hardcodedValue runs on each
    // then: shadow hits name the shadow category and border hits name color
    expect(hardcodedValue('box-shadow', '0 2px 4px #000')?.category).toBe('shadow');
    expect(hardcodedValue('box-shadow', 'red 0 0 0')?.category).toBe('shadow');
    expect(hardcodedValue('text-shadow', '0 0 4px rgba(0, 0, 0, 0.2)')?.category).toBe('shadow');
    expect(hardcodedValue('border', '1px solid #000')?.category).toBe('color');
    expect(hardcodedValue('outline', '2px solid transparent')?.category).toBe('color');
    expect(hardcodedValue('border', 'var(--border)')).toBeNull();
  });

  it('when z-index values are numeric literals, should flag only non-zero integers', () => {
    // given: positive, negative, fractional and zero-spelled z-index values
    // when: hardcodedValue runs on each
    // then: only non-zero integer values hit the z-index category
    expect(hardcodedValue('z-index', '10')).toEqual({
      category: 'z-index',
      suggestion:
        'Use a z-index token, e.g. var(--z-modal); or add a style-allowlist entry with an owner and an expiry.'
    });
    expect(hardcodedValue('z-index', '-1')?.category).toBe('z-index');
    expect(hardcodedValue('z-index', '1.5')).toBeNull();
    expect(hardcodedValue('z-index', '00')).toBeNull();
    expect(hardcodedValue('z-index', '0')).toBeNull();
  });

  it('when duration declarations hold time literals, should flag only non-zero times', () => {
    // given: transition/animation values with non-zero and zero durations
    // when: hardcodedValue runs on each
    // then: non-zero ms/s literals hit the duration category and zeros pass
    expect(hardcodedValue('transition', 'opacity 200ms ease')?.category).toBe('duration');
    expect(hardcodedValue('animation', 'spin 1s linear')?.category).toBe('duration');
    expect(hardcodedValue('animation-duration', '0ms')).toBeNull();
    expect(hardcodedValue('transition-duration', '0s')).toBeNull();
  });

  it('when color properties hold literals or URLs, should scrub URLs before judging', () => {
    // given: hex, named, function colors, token references and URL strings
    // when: hardcodedValue runs on each
    // then: real literals hit while url() contents and token refs do not
    expect(hardcodedValue('color', '#fff')?.category).toBe('color');
    expect(hardcodedValue('background', 'red')?.category).toBe('color');
    expect(hardcodedValue('color', 'rgb(255 0 0)')?.category).toBe('color');
    expect(hardcodedValue('background-image', 'url(red.png)')).toBeNull();
    expect(hardcodedValue('background-image', 'url(x) #fff')?.category).toBe('color');
    expect(hardcodedValue('color', 'var(--color-text)')).toBeNull();
  });

  it('when the font shorthand uses a slash, should classify size and line-height literals', () => {
    // given: font shorthands with size literals, numeric line-height and non-numeric suffixes
    // when: hardcodedValue runs on each
    // then: size or numeric line-height hits font-size; word-only shorthands pass
    expect(hardcodedValue('font', '16px/1.4 sans-serif')).toEqual({
      category: 'font-size',
      suggestion:
        'Use a font-size token, e.g. var(--font-size-md); or add a style-allowlist entry with an owner and an expiry.'
    });
    expect(hardcodedValue('font', 'inherit/1.5')?.category).toBe('font-size');
    expect(hardcodedValue('font', 'bold/italic')).toBeNull();
    expect(hardcodedValue('font', 'bold')).toBeNull();
    expect(hardcodedValue('font', 'bold/')).toBeNull();
  });

  it('when a property falls in no category, should treat it as other and stay compliant', () => {
    // given: an opacity declaration and an unknown custom-looking property
    // when: hardcodedValue runs on each
    // then: the other category never produces a hardcoded hit
    expect(hardcodedValue('opacity', '0.5')).toBeNull();
    expect(hardcodedValue('filter', 'blur(4px)')).toBeNull();
  });
});

describe('Scenario: behavior — numeric React values and !important', () => {
  it('when numericValueHit sees size-shaped properties, should flag each category', () => {
    // given: spacing, font-size and radius properties plus border shorthands
    // when: numericValueHit runs on each property
    // then: size-shaped properties hit with their category hints
    expect(numericValueHit('margin')?.category).toBe('spacing');
    expect(numericValueHit('font-size')?.category).toBe('font-size');
    expect(numericValueHit('font')?.category).toBe('font-size');
    expect(numericValueHit('border-radius')?.category).toBe('radius');
    expect(numericValueHit('border')).toEqual({
      category: 'spacing',
      suggestion:
        'Use a spacing token, e.g. var(--space-4); or add a style-allowlist entry with an owner and an expiry.'
    });
    expect(numericValueHit('outline')?.category).toBe('spacing');
  });

  it('when numericValueHit sees a non-size property, should return null', () => {
    // given: color and opacity properties, which are not size-shaped
    // when: numericValueHit runs on each
    // then: neither property produces a numeric hit
    expect(numericValueHit('color')).toBeNull();
    expect(numericValueHit('opacity')).toBeNull();
  });

  it('when a value carries !important in any case, should detect it', () => {
    // given: values with and without !important
    // when: hasImportant runs on each
    // then: only the important-marked values return true
    expect(hasImportant('10px !important')).toBe(true);
    expect(hasImportant('10px !IMPORTANT')).toBe(true);
    expect(hasImportant('10px')).toBe(false);
  });
});

describe('Scenario: render — styleFinding returns the documented finding shape', () => {
  it('when styleFinding is given a hardcoded-value input, should map every field', () => {
    // given: a complete STYLE_HARDCODED_VALUE input
    // when: styleFinding builds the finding
    // then: fixed metadata, nullable fields and plain language are copied through
    const finding = styleFinding({
      ruleId: 'STYLE_HARDCODED_VALUE',
      file: 'src/Button.css',
      line: 7,
      column: 3,
      property: 'margin',
      value: '8px',
      selector: '.btn',
      message: 'hardcoded margin',
      suggestion: 'Use a spacing token.'
    });
    expect(STYLE_TOKEN_RULES_VERSION).toBe('style-rules/1');
    expect(finding).toEqual({
      checkId: 'style',
      ruleId: 'STYLE_HARDCODED_VALUE',
      severity: 'error',
      route: null,
      sourceFile: 'src/Button.css',
      line: 7,
      column: 3,
      ticketId: null,
      ticketStatus: '.btn',
      hitValue: '8px',
      suggestion: 'Use a spacing token.',
      message: 'hardcoded margin',
      plainLanguage: {
        what: 'margin 用了写死的值 8px。',
        why: '以后改主题或间距时要改很多地方，容易不一致。',
        how: '改成设计 token（例如 var(--...)），或把这个例外写进允许清单并填负责人和过期时间。'
      }
    });
  });
});

describe('Scenario: a11y — plain-language branches for missing optional fields', () => {
  it('when STYLE_IMPORTANT lacks a selector, should name the file in plain language', () => {
    // given: an important finding with no selector, and one with a selector
    // when: styleFinding runs on each
    // then: the selector is preferred and the file is the fallback subject
    const noSelector = styleFinding({
      ruleId: 'STYLE_IMPORTANT',
      file: 'src/a.css',
      line: 1,
      column: 1,
      property: 'color',
      value: 'red !important',
      selector: null,
      message: 'important',
      suggestion: null
    });
    const withSelector = styleFinding({
      ruleId: 'STYLE_IMPORTANT',
      file: 'src/a.css',
      line: 1,
      column: 1,
      property: 'color',
      value: 'red !important',
      selector: '.card',
      message: 'important',
      suggestion: null
    });
    expect(noSelector.ticketStatus).toBeNull();
    expect(noSelector.plainLanguage.what).toBe('src/a.css 用了 !important。');
    expect(withSelector.plainLanguage.what).toBe('.card 用了 !important。');
    expect(noSelector.plainLanguage.how).toContain('允许清单');
  });

  it('when STYLE_ALLOWLIST_INVALID is reported, should embed the message in plain language', () => {
    // given: an allowlist-invalid input with a message
    // when: styleFinding runs
    // then: the plain-language what line names the message and the how line explains the fields
    const finding = styleFinding({
      ruleId: 'STYLE_ALLOWLIST_INVALID',
      file: '.peaks/quality/style-allowlist.json',
      line: 4,
      column: 1,
      property: null,
      value: null,
      selector: null,
      message: 'missing owner',
      suggestion: null
    });
    expect(finding.plainLanguage).toEqual({
      what: '允许清单条目无效：missing owner',
      why: '无效的例外不能放行，而且会让规则失效。',
      how: '补全文件、负责人、原因、批准时间和过期时间（不超过 7 天），或删除该条目。'
    });
  });

  it('when a hardcoded-value finding lacks property and value, should fall back to generic labels', () => {
    // given: a STYLE_HARDCODED_VALUE input with null property and value
    // when: styleFinding runs
    // then: the plain-language sentence falls back to 样式 and the message
    const finding = styleFinding({
      ruleId: 'STYLE_HARDCODED_VALUE',
      file: 'src/b.css',
      line: 2,
      column: 1,
      property: null,
      value: null,
      selector: null,
      message: 'literal value',
      suggestion: null
    });
    expect(finding.plainLanguage.what).toBe('样式 用了写死的值 literal value。');
    expect(finding.hitValue).toBeNull();
  });
});
