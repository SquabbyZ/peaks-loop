/**
 * Line-based lexical helpers for the recorded-interface extractor. Split out of
 * `api-diff-recorded.ts` to keep that module under the raw-line cap; the
 * extractor is the only caller.
 */

const QUOTES = new Set(['"', "'", '`']);

function skipLineComment(source: string, start: number): number {
  let i = start;
  while (i < source.length && source[i] !== '\n') i += 1;
  return i;
}

function skipBlockComment(source: string, start: number): number {
  let i = start + 2;
  while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
  return i + 2;
}

function commentEnd(
  source: string,
  ch: string,
  next: string | undefined,
  i: number
): number | null {
  if (ch !== '/') return null;
  if (next === '/') return skipLineComment(source, i);
  if (next === '*') return skipBlockComment(source, i);
  return null;
}

/** Removes `//` and block comments while preserving string literals. Regex literals are NOT modelled (documented limit). */
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  let inString: string | null = null;
  while (i < source.length) {
    const ch = source[i];
    if (ch === undefined) break;
    const next = source[i + 1];
    if (inString !== null) {
      if (ch === '\\') {
        out += ch + (next ?? '');
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      out += ch;
      i += 1;
      continue;
    }
    if (QUOTES.has(ch)) {
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }
    const end = commentEnd(source, ch, next, i);
    if (end !== null) {
      i = end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Brace balance, counting neither braces inside string literals nor escapes.
 * Without the string-literal awareness a member like `tpl: '{';` pushed the
 * depth to 2, hid every later member, and swallowed every later interface in
 * the file. Multi-line template literals are tracked across lines.
 *
 * LIMIT: a regex literal containing a brace is still mis-counted; recorded
 * `*-api.types.ts` interfaces do not contain regex literals in practice.
 */
export function braceBalance(text: string): number {
  let delta = 0;
  let inString: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === undefined) continue;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (QUOTES.has(ch)) {
      inString = ch;
      continue;
    }
    if (ch === '{') delta += 1;
    else if (ch === '}') delta -= 1;
  }
  return delta;
}

function isQuoteChar(ch: string): boolean {
  return ch === '"' || ch === "'" || ch === '`';
}

function isOpenBracket(ch: string): boolean {
  return '<([{'.includes(ch);
}

function isCloseBracket(ch: string): boolean {
  return '>)]}'.includes(ch);
}

/**
 * Top-level skeleton of a type text: string literals blanked, bracketed
 * sub-terms collapsed, bracket depth tracked. What remains sits at depth 0 —
 * where a stray member separator can only have come from a SECOND member the
 * line-based reader swallowed into the type.
 */
export function typeSkeleton(typeText: string): string {
  let out = '';
  let inString: string | null = null;
  let depth = 0;
  for (let i = 0; i < typeText.length; i += 1) {
    const ch = typeText[i];
    if (ch === undefined) continue;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (isQuoteChar(ch)) {
      inString = ch;
      continue;
    }
    if (isOpenBracket(ch)) {
      depth += 1;
      continue;
    }
    if (isCloseBracket(ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

/**
 * True when a captured member type absorbed a second member.
 *
 * `MEMBER` anchors its type capture to `$`, so `id: string; name: string;` on
 * one line was classified cleanly with type `string; name: string` — the member
 * `name` vanished, the type was garbage, and nothing was reported. A member
 * line counts only if it is FULLY consumed: no top-level `;`, and no second
 * `identifier:` at depth 0. A function type like `(a: string) => void` keeps its
 * colon inside parentheses, so it is not flagged.
 */
export function absorbedExtraMember(typeText: string): boolean {
  const skeleton = typeSkeleton(typeText);
  if (skeleton.includes(';')) return true;
  return /[A-Za-z_$][\w$]*\s*\??\s*:/.test(skeleton);
}

/** True when a type text contains an object literal opener OUTSIDE a string literal (`Array<{ a: string }>` counts; `'{'` does not). */
export function hasInlineObject(typeText: string): boolean {
  let inString: string | null = null;
  for (let i = 0; i < typeText.length; i += 1) {
    const ch = typeText[i];
    if (ch === undefined) continue;
    if (inString !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '{') return true;
  }
  return false;
}

export function truncate(text: string, max = 40): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
