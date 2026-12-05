/**
 * The SQL scanner for `peaks db check`: comment stripping, statement splitting,
 * balanced-paren matching, and the small identifier/expression helpers the
 * parser builds on.
 *
 * It is deliberately not a general SQL parser. It reads the DDL a migration tree
 * is made of, and refuses input it cannot read rather than guessing.
 */

export class SqlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqlParseError';
  }
}

const IDENTIFIER_PATTERN = /^(?:\[([^\]]+)\]|"((?:[^"]|"")*)"|`([^`]+)`|([A-Za-z_][A-Za-z0-9_$]*))/;

/** The length of the `CHECK` keyword, used to advance past one. */
const CHECK_KEYWORD_LENGTH = 5;

const QUOTE_CHARS = new Set(["'", '"', '`']);

function skipLineComment(text: string, index: number): number {
  const newline = text.indexOf('\n', index);
  return newline === -1 ? text.length : newline + 1;
}

function skipBlockComment(text: string, index: number): number {
  const end = text.indexOf('*/', index + 2);
  if (end === -1) throw new SqlParseError('unterminated block comment');
  return end + 2;
}

function skipBracket(text: string, index: number): number {
  const end = text.indexOf(']', index + 1);
  if (end === -1) throw new SqlParseError('unterminated quoted identifier');
  return end + 1;
}

function skipQuoted(text: string, index: number): number {
  const quote = text[index] ?? '';
  let i = index + 1;
  while (i < text.length) {
    if (text[i] === quote) {
      if (text[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  throw new SqlParseError('unterminated string literal');
}

/**
 * Skip a string, a quoted identifier, or a comment starting at `index`.
 * Returns `index` unchanged when no such span starts there.
 */
export function skipNonCode(text: string, index: number): number {
  const ch = text[index];
  if (ch === '-' && text[index + 1] === '-') return skipLineComment(text, index);
  if (ch === '/' && text[index + 1] === '*') return skipBlockComment(text, index);
  if (ch === '[') return skipBracket(text, index);
  if (ch !== undefined && QUOTE_CHARS.has(ch)) return skipQuoted(text, index);
  return index;
}

function startsNonCode(text: string, index: number): boolean {
  return skipNonCode(text, index) !== index;
}

function blankLineComment(out: string[], text: string, index: number): number {
  let j = index;
  while (j < text.length && text[j] !== '\n') {
    out[j] = ' ';
    j += 1;
  }
  return j;
}

function blankBlockComment(out: string[], text: string, index: number): number {
  const end = skipBlockComment(text, index);
  for (let j = index; j < end; j += 1) {
    if (out[j] !== '\n') out[j] = ' ';
  }
  return end;
}

/**
 * Remove comment spans, keeping string literals and quoted identifiers intact.
 *
 * The result has exactly the same length as the input: every comment character
 * becomes a space (newlines survive). Offsets therefore line up with the raw
 * text, which is how a column definition is read structurally while its inline
 * comment stays available to the nullable-reason rule.
 */
export function stripComments(text: string): string {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    if (text[i] === '-' && text[i + 1] === '-') {
      i = blankLineComment(out, text, i);
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '*') {
      i = blankBlockComment(out, text, i);
      continue;
    }
    if (startsNonCode(text, i)) {
      i = skipNonCode(text, i);
      continue;
    }
    i += 1;
  }
  return out.join('');
}

/** Split a script into statements on top-level `;`, keeping comments in each span. */
export function splitSqlStatements(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (startsNonCode(text, i)) {
      i = skipNonCode(text, i);
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  out.push(text.slice(start));
  return out.filter((statement) => stripComments(statement).trim().length > 0);
}

/** Split a parenthesised body on top-level separators, keeping each span raw. */
export function splitTopLevel(body: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (startsNonCode(body, i)) {
      i = skipNonCode(body, i);
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === separator && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
    i += 1;
  }
  parts.push(body.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** The index of the `)` that closes the `(` at `openIndex`. */
export function findMatchingParen(text: string, openIndex: number): number {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (startsNonCode(text, i)) {
      i = skipNonCode(text, i);
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new SqlParseError('unbalanced parentheses');
}

export function unquoteIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return trimmed;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (first === '[' && last === ']') return trimmed.slice(1, -1);
  if ((first === '"' || first === '`') && last === first) {
    return trimmed
      .slice(1, -1)
      .split(first + first)
      .join(first);
  }
  return trimmed;
}

export type TakenIdentifier = {
  name: string;
  rest: string;
  leading: number;
  length: number;
};

/** Read a leading identifier, reporting the offsets a raw text span needs. */
export function takeIdentifier(text: string): TakenIdentifier | null {
  const trimmedStart = text.trimStart();
  const leading = text.length - trimmedStart.length;
  const match = IDENTIFIER_PATTERN.exec(trimmedStart);
  if (match === null) return null;
  const quoted = match[1] ?? match[2] ?? match[3];
  const name = quoted ?? match[4] ?? '';
  return {
    name: unquoteIdentifier(name),
    rest: trimmedStart.slice(match[0].length).trimStart(),
    leading,
    length: match[0].length
  };
}

function isCheckKeywordAt(text: string, at: number): boolean {
  const before = at === 0 ? '' : (text[at - 1] ?? '');
  const after = text[at + CHECK_KEYWORD_LENGTH] ?? '';
  if (before !== '' && /\w/.test(before)) return false;
  return after === '' || !/\w/.test(after);
}

/** Every `CHECK (...)` expression's body, in order. */
export function extractCheckExpressions(text: string): string[] {
  const out: string[] = [];
  const upper = text.toUpperCase();
  let i = 0;
  while (i < text.length) {
    const at = upper.indexOf('CHECK', i);
    if (at === -1) break;
    if (!isCheckKeywordAt(text, at)) {
      i = at + CHECK_KEYWORD_LENGTH;
      continue;
    }
    const open = text.indexOf('(', at + CHECK_KEYWORD_LENGTH);
    if (open === -1) break;
    const close = findMatchingParen(text, open);
    out.push(text.slice(open + 1, close).trim());
    i = close + 1;
  }
  return out;
}
