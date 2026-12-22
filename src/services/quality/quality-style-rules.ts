/**
 * The style rules: property classification, hardcoded-value detection and the
 * plain-language finding shape.
 *
 * The rules are deterministic and value-shape based; they never call a model.
 * A value is compliant only when it holds no literal. A token reference does
 * not excuse a literal beside it: `calc(var(--space-4) + 8px)` still fails. A
 * token definition file is exempt from the scan (the token has to be written
 * somewhere).
 */

import type { QualityFinding } from './quality-types.js';
import { colorLiteralHit } from './quality-style-colors.js';

export const STYLE_TOKEN_RULES_VERSION = 'style-rules/1';

export type StyleCategory =
  'color' | 'spacing' | 'font-size' | 'radius' | 'shadow' | 'z-index' | 'duration' | 'other';

export type HardcodedHit = {
  readonly category: StyleCategory;
  readonly suggestion: string;
};

const COLOR_PROPS = new Set([
  'color',
  'background',
  'background-color',
  'background-image',
  'border-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-image',
  'outline-color',
  'text-decoration-color',
  'text-emphasis-color',
  'fill',
  'stroke',
  'stop-color',
  'flood-color',
  'lighting-color',
  'caret-color',
  'column-rule-color',
  'list-style-image',
  'mask',
  'mask-image'
]);
const BORDER_SHORTHAND = new Set([
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'outline'
]);
const SPACING_PROPS = new Set([
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'gap',
  'row-gap',
  'column-gap',
  'top',
  'right',
  'bottom',
  'left',
  'inset',
  'inset-block',
  'inset-inline',
  'border-width',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'letter-spacing',
  'word-spacing'
]);
const RADIUS_PROPS = new Set([
  'border-radius',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius'
]);
const SHADOW_PROPS = new Set(['box-shadow', 'text-shadow']);
const DURATION_PROPS = new Set([
  'transition',
  'transition-duration',
  'animation',
  'animation-duration'
]);
const FONT_SIZE_PROPS = new Set(['font-size']);
const Z_INDEX_PROPS = new Set(['z-index']);

const LENGTH_LITERAL = /-?\d*\.?\d+(?:(?:px|rem|em|vh|vw|vmin|vmax|ch|ex|pt|pc|cm|mm|in)\b|%)/gi;
const TIME_LITERAL = /-?\d*\.?\d+(?:ms|s)\b/gi;
const URL_FUNCTION = /url\([^)]*\)/gi;
const ALLOWED_KEYWORD = /^(?:0|auto|none|inherit|initial|unset|revert|transparent|currentcolor)$/i;

function hasNonZeroMatch(value: string, pattern: RegExp): boolean {
  const matches = value.match(pattern) ?? [];
  return matches.some((match) => Number.parseFloat(match) !== 0);
}

function onlyAllowedKeywords(value: string): boolean {
  const tokens = value
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  return tokens.length > 0 && tokens.every((token) => ALLOWED_KEYWORD.test(token));
}

function categoryFor(property: string): StyleCategory {
  if (property === 'font') return 'font-size';
  if (COLOR_PROPS.has(property) || BORDER_SHORTHAND.has(property)) return 'color';
  if (SPACING_PROPS.has(property)) return 'spacing';
  if (FONT_SIZE_PROPS.has(property)) return 'font-size';
  if (RADIUS_PROPS.has(property)) return 'radius';
  if (SHADOW_PROPS.has(property)) return 'shadow';
  if (Z_INDEX_PROPS.has(property)) return 'z-index';
  if (DURATION_PROPS.has(property)) return 'duration';
  return 'other';
}

function colorHit(value: string): boolean {
  return colorLiteralHit(value);
}

function borderHit(value: string): boolean {
  return colorHit(value) || hasNonZeroMatch(value, LENGTH_LITERAL);
}

function fontHit(value: string): boolean {
  if (hasNonZeroMatch(value, LENGTH_LITERAL)) return true;
  return fontLineHeightHit(value);
}

/** The `font` shorthand puts an optional line-height after the first slash. */
function fontLineHeightHit(value: string): boolean {
  const slash = value.indexOf('/');
  if (slash === -1) return false;
  const after = value.slice(slash + 1).trimStart();
  return /^\d*\.?\d+(?:[a-z%]+)?/i.test(after);
}

function hintFor(category: StyleCategory): string {
  switch (category) {
    case 'color':
      return 'Use a color token, e.g. var(--color-...); or add a style-allowlist entry with an owner and an expiry.';
    case 'spacing':
      return 'Use a spacing token, e.g. var(--space-4); or add a style-allowlist entry with an owner and an expiry.';
    case 'font-size':
      return 'Use a font-size token, e.g. var(--font-size-md); or add a style-allowlist entry with an owner and an expiry.';
    case 'radius':
      return 'Use a radius token, e.g. var(--radius-md); or add a style-allowlist entry with an owner and an expiry.';
    case 'shadow':
      return 'Use a shadow token, e.g. var(--shadow-sm); or add a style-allowlist entry with an owner and an expiry.';
    case 'z-index':
      return 'Use a z-index token, e.g. var(--z-modal); or add a style-allowlist entry with an owner and an expiry.';
    case 'duration':
      return 'Use a motion-duration token, e.g. var(--duration-fast); or add a style-allowlist entry with an owner and an expiry.';
    default:
      return 'Use a design token, or add a style-allowlist entry with an owner and an expiry.';
  }
}

const CATEGORY_CHECKS: Record<StyleCategory, (value: string) => boolean> = {
  color: colorHit,
  spacing: (value) => hasNonZeroMatch(value, LENGTH_LITERAL),
  'font-size': (value) => hasNonZeroMatch(value, LENGTH_LITERAL),
  radius: (value) => hasNonZeroMatch(value, LENGTH_LITERAL),
  shadow: (value) => hasNonZeroMatch(value, LENGTH_LITERAL) || colorHit(value),
  'z-index': (value) => /^-?\d+$/.test(value.trim()) && Number(value) !== 0,
  duration: (value) => hasNonZeroMatch(value, TIME_LITERAL),
  other: () => false
};

function checkFor(property: string, category: StyleCategory): (value: string) => boolean {
  if (property === 'font') return fontHit;
  if (BORDER_SHORTHAND.has(property)) return borderHit;
  return CATEGORY_CHECKS[category];
}

/** The hardcoded-value hit for a declaration, or null when the value is compliant. */
export function hardcodedValue(property: string, value: string): HardcodedHit | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (property.startsWith('--')) {
    return {
      category: 'other',
      suggestion:
        'Define custom properties in the token file, reference a token, or add a style-allowlist entry with an owner and an expiry.'
    };
  }
  if (onlyAllowedKeywords(trimmed)) return null;
  const scrubbed = trimmed.replace(URL_FUNCTION, 'url()');
  const category = categoryFor(property);
  return checkFor(property, category)(scrubbed)
    ? { category, suggestion: hintFor(category) }
    : null;
}

/**
 * A numeric literal in a React style object is a pixel value. Only `0` is
 * compliant; the check is limited to size-shaped properties.
 */
export function numericValueHit(property: string): HardcodedHit | null {
  const category = categoryFor(property);
  if (category === 'spacing' || category === 'font-size' || category === 'radius') {
    return { category, suggestion: hintFor(category) };
  }
  if (BORDER_SHORTHAND.has(property)) {
    return { category: 'spacing', suggestion: hintFor('spacing') };
  }
  return null;
}

export function hasImportant(value: string): boolean {
  return /!important\b/i.test(value);
}

export type StyleFindingInput = {
  readonly ruleId: 'STYLE_HARDCODED_VALUE' | 'STYLE_IMPORTANT' | 'STYLE_ALLOWLIST_INVALID';
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly property: string | null;
  readonly value: string | null;
  readonly selector: string | null;
  readonly message: string;
  readonly suggestion: string | null;
};

function plainLanguageFor(input: StyleFindingInput): QualityFinding['plainLanguage'] {
  switch (input.ruleId) {
    case 'STYLE_IMPORTANT':
      return {
        what: `${input.selector ?? input.file} 用了 !important。`,
        why: '它会强行覆盖别的样式，后面的样式很难改。',
        how: '去掉 !important，或把它写进允许清单并填负责人和过期时间。'
      };
    case 'STYLE_ALLOWLIST_INVALID':
      return {
        what: `允许清单条目无效：${input.message}`,
        why: '无效的例外不能放行，而且会让规则失效。',
        how: '补全文件、负责人、原因、批准时间和过期时间（不超过 7 天），或删除该条目。'
      };
    default:
      return {
        what: `${input.property ?? '样式'} 用了写死的值 ${input.value ?? input.message}。`,
        why: '以后改主题或间距时要改很多地方，容易不一致。',
        how: '改成设计 token（例如 var(--...)），或把这个例外写进允许清单并填负责人和过期时间。'
      };
  }
}

export function styleFinding(input: StyleFindingInput): QualityFinding {
  return {
    checkId: 'style',
    ruleId: input.ruleId,
    severity: 'error',
    route: null,
    sourceFile: input.file,
    line: input.line,
    column: input.column,
    ticketId: null,
    ticketStatus: input.selector,
    hitValue: input.value,
    suggestion: input.suggestion,
    message: input.message,
    plainLanguage: plainLanguageFor(input)
  };
}
