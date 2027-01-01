/**
 * Type-text normalization for `api-diff-openapi.ts`: a depth-0 splitter and the
 * `normalizeType` rewriting pass. Re-exported by the parent so the public
 * import path is unchanged.
 */

const STRING_QUOTES = new Set(['"', "'", '`']);
const OPEN_BRACKETS = new Set(['<', '(', '[', '{']);
const CLOSE_BRACKETS = new Set(['>', ')', ']', '}']);

function trackBracketDepth(ch: string, depth: number): number {
  if (OPEN_BRACKETS.has(ch)) return depth + 1;
  if (CLOSE_BRACKETS.has(ch)) return Math.max(0, depth - 1);
  return depth;
}

/** Splits on a separator that sits at bracket depth 0, leaving `("a" | "b")[]` and `Record<string, number>` intact. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inString: string | null = null;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === undefined) continue;
    if (inString !== null) {
      if (ch === '\\') {
        current += ch + (text[i + 1] ?? '');
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      current += ch;
      continue;
    }
    if (STRING_QUOTES.has(ch)) {
      inString = ch;
      current += ch;
      continue;
    }
    depth = trackBracketDepth(ch, depth);
    if (depth === 0 && text.startsWith(separator, i)) {
      parts.push(current);
      current = '';
      i += separator.length - 1;
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/**
 * Normalizes type text so `Array<string>`, `string[]`, `string | null` and
 * `string|null` compare equal. Quote style is unified because it is a rendering
 * artifact, and duplicate union members are collapsed.
 */
const NORMALIZE_MAX_PASSES = 3;

export function normalizeType(text: string): string {
  let out = text
    .trim()
    .replace(/[;,]\s*$/, '')
    .replace(/\s+/g, ' ');
  out = out.replace(/'([^'\\]*)'/g, '"$1"');
  out = out.replace(/\s*\|\s*/g, ' | ').replace(/\s*&\s*/g, ' & ');
  const union = splitTopLevel(out, ' | ');
  if (union.length > 1) out = [...new Set(union)].join(' | ');
  out = out.replace(/\s*\[\s*\]/g, '[]');
  for (let pass = 0; pass < NORMALIZE_MAX_PASSES; pass += 1) {
    out = out.replace(/Array<([^<>]*)>/g, (_all, inner: string) =>
      /[|&]/.test(inner) ? `(${inner})[]` : `${inner}[]`
    );
  }
  out = out.replace(/\s*<\s*/g, '<').replace(/\s*>\s*/g, '>');
  return out.trim();
}
