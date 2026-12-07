/**
 * ANSI-aware primitives for the status line: visible-width measurement, token
 * splitting, and the marquee highlight band.
 *
 * The marquee scan band is a single-pass light band that sweeps left ↔ right
 * across the line on a 0.4 s round trip. Cells OUTSIDE the band keep their
 * original SGR; only cells INSIDE the band are temporarily re-painted to the
 * highlight color. The ASCII tier skips it — there are no SGR codes to inject.
 */

import { HIGHLIGHT_SGR_OPEN, type StatusLineCapability } from './statusline-palette.js';

const MARQUEE_PERIOD_MS = 400;
const MARQUEE_BAND_WIDTH = 2;
const HALF_PHASE = 0.5;

/**
 * Visible-character width of an ANSI-bearing string. Skips every `\x1b[...m`
 * escape so the count reflects what the terminal paints, not the byte length on
 * the wire.
 */
export function visibleCharWidth(s: string): number {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\x1b' && s[i + 1] === '[') {
      const m = s.indexOf('m', i + 2);
      if (m !== -1) {
        i = m;
        continue;
      }
    }
    w++;
  }
  return w;
}

export interface AnsiToken {
  readonly kind: 'text' | 'esc';
  readonly value: string;
}

/**
 * Split an ANSI string into a flat token stream. Escape sequences are grouped as
 * `\x1b[...m` (single token, kind='esc'); everything else is grouped as a single
 * 'text' run.
 */
export function tokenizeAnsi(s: string): readonly AnsiToken[] {
  const out: AnsiToken[] = [];
  let i = 0;
  let buf = '';
  const flush = (): void => {
    if (buf.length > 0) {
      out.push({ kind: 'text', value: buf });
      buf = '';
    }
  };
  while (i < s.length) {
    if (s[i] === '\x1b' && s[i + 1] === '[') {
      const m = s.indexOf('m', i + 2);
      if (m !== -1) {
        flush();
        out.push({ kind: 'esc', value: s.slice(i, m + 1) });
        i = m + 1;
        continue;
      }
    }
    buf += s[i];
    i++;
  }
  flush();
  return out;
}

interface BandCursor {
  visibleIdx: number;
  inside: boolean;
}

/**
 * Append one text token's characters, opening the highlight on entry to the band
 * and closing it on exit. Mutates `cursor` so the band state carries across
 * tokens.
 */
interface BandRange {
  readonly start: number;
  readonly end: number;
}

function appendTextToken(parts: string[], text: string, cursor: BandCursor, band: BandRange): void {
  for (let k = 0; k < text.length; k++) {
    const cellPos = cursor.visibleIdx + k;
    const inBand = cellPos >= band.start && cellPos <= band.end;
    if (inBand && !cursor.inside) {
      parts.push(HIGHLIGHT_SGR_OPEN);
      cursor.inside = true;
    } else if (!inBand && cursor.inside) {
      parts.push('\x1b[0m');
      cursor.inside = false;
    }
    parts.push(text.charAt(k));
  }
  cursor.visibleIdx += text.length;
}

/**
 * Apply the marquee highlight band to an ANSI-bearing string. Pure.
 * - `bandStart` / `bandEnd` are visible-cell indices (0-based).
 * - Cells in [bandStart, bandEnd] receive the highlight prefix; cells after the
 *   band receive the closing reset so the rest keeps its original SGR.
 * - Empty strings and zero-width bands return the input unchanged.
 */
export function applyMarqueeHighlight(s: string, bandStart: number, bandEnd: number): string {
  if (s.length === 0) return s;
  if (bandEnd < 0 || bandStart > bandEnd) return s;
  const tokens = tokenizeAnsi(s);
  const parts: string[] = [];
  const cursor: BandCursor = { visibleIdx: 0, inside: false };
  const band: BandRange = { start: bandStart, end: bandEnd };
  for (const tok of tokens) {
    if (tok.kind === 'esc') {
      parts.push(tok.value);
      continue;
    }
    appendTextToken(parts, tok.value, cursor, band);
  }
  if (cursor.inside) parts.push('\x1b[0m');
  return parts.join('');
}

/**
 * Compute the marquee band for a string at time `nowMs` and re-emit the string
 * with the band applied. ASCII tier is a pass-through.
 */
export function applyMarquee(s: string, nowMs: number, capability: StatusLineCapability): string {
  if (capability === 'ascii') return s;
  const width = visibleCharWidth(s);
  if (width === 0) return s;
  const phase = (nowMs % MARQUEE_PERIOD_MS) / MARQUEE_PERIOD_MS;
  const sweep = phase < HALF_PHASE ? phase * 2 : (1 - phase) * 2;
  const center = Math.round(sweep * (width - 1));
  const halfBand = Math.floor(MARQUEE_BAND_WIDTH / 2);
  const bandStart = Math.max(0, center - halfBand);
  const bandEnd = Math.min(width - 1, center + halfBand);
  return applyMarqueeHighlight(s, bandStart, bandEnd);
}
