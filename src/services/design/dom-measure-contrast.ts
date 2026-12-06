/**
 * Colour parsing and WCAG contrast for the measured DOM facts. Every value is
 * computed from the computed style the browser reported; a value the parser does
 * not understand returns null, which the summarizer records as unmeasurable
 * rather than guessing a colour.
 */
/* eslint-disable no-magic-numbers -- sRGB gamma coefficients and WCAG thresholds are declared standards, not arithmetic. */
import type { Rgb } from './dom-measure-model.js';

export const WCAG_NORMAL = 4.5;
export const WCAG_LARGE = 3;
const LARGE_TEXT_PX = 24;
const LARGE_BOLD_PX = 18.66;
const BOLD_WEIGHT = 700;

const BYTE_MAX = 255;
const HEX_RADIX = 16;
const SHORT_HEX_LENGTH = 3;
const LONG_HEX_LENGTH = 6;
const HEX_WITH_ALPHA_LENGTH = 8;
const RGB_CHANNELS = 3;

const GAMMA_THRESHOLD = 0.03928;
const GAMMA_DIVISOR = 12.92;
const GAMMA_OFFSET = 0.055;
const GAMMA_SCALE = 1.055;
const GAMMA = 2.4;
const LUMINANCE_RED = 0.2126;
const LUMINANCE_GREEN = 0.7152;
const LUMINANCE_BLUE = 0.0722;
const CONTRAST_OFFSET = 0.05;

const RGB_FUNCTION = /^rgba?\(([^)]+)\)$/i;
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function clampAlpha(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function hexChannels(hex: string): Rgb | null {
  const digits =
    hex.length === SHORT_HEX_LENGTH || hex.length === SHORT_HEX_LENGTH + 1
      ? [...hex].map((digit) => `${digit}${digit}`).join('')
      : hex;
  if (digits.length !== LONG_HEX_LENGTH && digits.length !== HEX_WITH_ALPHA_LENGTH) {
    return null;
  }
  const r = Number.parseInt(digits.slice(0, 2), HEX_RADIX);
  const g = Number.parseInt(digits.slice(2, 4), HEX_RADIX);
  const b = Number.parseInt(digits.slice(4, 6), HEX_RADIX);
  const a =
    digits.length === HEX_WITH_ALPHA_LENGTH
      ? Number.parseInt(digits.slice(6, 8), HEX_RADIX) / BYTE_MAX
      : 1;
  return [r, g, b, a].some((value) => !Number.isFinite(value))
    ? null
    : { r, g, b, a: clampAlpha(a) };
}

/** Parse the `rgb()`/`rgba()`/hex forms a computed style can hand back. */
export function parseCssColor(value: string): Rgb | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const call = RGB_FUNCTION.exec(trimmed);
  if (call !== null) {
    const inner = call[1];
    if (inner === undefined) return null;
    const parts = inner.split(/[, /]+/).filter(Boolean);
    if (parts.length < RGB_CHANNELS) return null;
    const [r = Number.NaN, g = Number.NaN, b = Number.NaN, a = 1] = parts.map(Number);
    if (![r, g, b].every((channel) => Number.isFinite(channel))) return null;
    const alpha = Number.isFinite(a) ? a : 1;
    return { r, g, b, a: clampAlpha(alpha) };
  }
  const hex = HEX_COLOR.exec(trimmed);
  if (hex === null) return null;
  const digits = hex[1];
  return digits === undefined ? null : hexChannels(digits);
}

function channelLuminance(channel: number): number {
  const value = channel / BYTE_MAX;
  return value <= GAMMA_THRESHOLD
    ? value / GAMMA_DIVISOR
    : ((value + GAMMA_OFFSET) / GAMMA_SCALE) ** GAMMA;
}

export function relativeLuminance(color: Rgb): number {
  return (
    LUMINANCE_RED * channelLuminance(color.r) +
    LUMINANCE_GREEN * channelLuminance(color.g) +
    LUMINANCE_BLUE * channelLuminance(color.b)
  );
}

/** WCAG 2.x contrast ratio; null when either colour cannot be read. */
export function contrastRatio(foreground: Rgb, background: Rgb): number | null {
  if (foreground.a === 0) return null;
  const fg = relativeLuminance(foreground);
  const bg = relativeLuminance(background);
  const lighter = Math.max(fg, bg);
  const darker = Math.min(fg, bg);
  return (lighter + CONTRAST_OFFSET) / (darker + CONTRAST_OFFSET);
}

/** AA normal text is 4.5; large text (>=24px, or >=18.66px bold) is 3.0. */
export function requiredContrastRatio(fontSizePx: number, fontWeight: number): number {
  const large =
    fontSizePx >= LARGE_TEXT_PX || (fontSizePx >= LARGE_BOLD_PX && fontWeight >= BOLD_WEIGHT);
  return large ? WCAG_LARGE : WCAG_NORMAL;
}
