// src/services/scan/hook-convention-text-scan.ts
//
// Character-level scanning over a hook file's source: string/comments are
// masked first, then declarations and their bodies are located by bracket
// depth. Indices always address the original source.

/** The keyword whose body a `return` expression starts after. */
const RETURN_KEYWORD = 'return';

export function skipQuoted(text: string, start: number): number {
  const quote = text[start] ?? '';
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return text.length;
}

function isQuote(ch: string): boolean {
  return ch === '"' || ch === "'" || ch === '`';
}

function skipComment(text: string, i: number, limit: number): number {
  if (text[i + 1] === '/') {
    const newline = text.indexOf('\n', i);
    return newline === -1 || newline >= limit ? limit : newline + 1;
  }
  if (text[i + 1] === '*') {
    const end = text.indexOf('*/', i);
    return end === -1 ? limit : Math.min(end + 2, limit);
  }
  return i;
}

/**
 * If `i` begins a string literal or a comment, return the index just past it;
 * otherwise return `i` unchanged. Every scanner below uses this so braces and
 * `return` keywords inside strings/comments are never counted as code.
 */
export function skipNonCode(text: string, i: number, limit: number): number {
  const ch = text[i] ?? '';
  if (isQuote(ch)) return Math.min(skipQuoted(text, i), limit);
  if (ch !== '/') return i;
  return skipComment(text, i, limit);
}

/**
 * Blank out every string literal and comment, preserving length and line
 * breaks so all indices still address the original source. Declaration
 * discovery runs on the masked text, so a commented-out hook is not a hook.
 */
export function maskNonCode(text: string): string {
  const chars = text.split('');
  let i = 0;
  while (i < text.length) {
    const next = skipNonCode(text, i, text.length);
    if (next !== i) {
      for (let j = i; j < next; j += 1) {
        if (chars[j] !== '\n') chars[j] = ' ';
      }
      i = next;
      continue;
    }
    i += 1;
  }
  return chars.join('');
}

export function skipSpace(text: string, from: number, limit: number): number {
  let i = from;
  while (i < limit && /\s/.test(text[i] ?? '')) i += 1;
  return i;
}

export function matchParen(text: string, open: number, limit: number): number {
  let depth = 0;
  let i = open;
  while (i < limit) {
    const nonCode = skipNonCode(text, i, limit);
    if (nonCode !== i) {
      i = nonCode;
      continue;
    }
    const ch = text[i] ?? '';
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** Index of the `{` opening a block body after a parameter list, or -1. */
export function findBlockBody(text: string, from: number, limit: number): number {
  let i = skipSpace(text, from, limit);
  if (text[i] === ':') {
    // Return-type annotation: advance to the first `{`, `=>`, `;` or newline.
    let j = i + 1;
    while (j < limit && !'{=>;\n'.includes(text[j] ?? '')) j += 1;
    i = skipSpace(text, j, limit);
  }
  if (text.startsWith('=>', i)) i = skipSpace(text, i + 2, limit);
  return text[i] === '{' ? i : -1;
}

export function isOpening(ch: string): boolean {
  return ch === '{' || ch === '[' || ch === '(';
}

export function isClosing(ch: string): boolean {
  return ch === '}' || ch === ']' || ch === ')';
}

function isExpressionTerminator(ch: string): boolean {
  return ch === ';' || ch === '\n';
}

export function isReturnAt(text: string, i: number): boolean {
  if (!text.startsWith(RETURN_KEYWORD, i)) return false;
  const before = text[i - 1] ?? ' ';
  const after = text[i + RETURN_KEYWORD.length] ?? ' ';
  return !/[\w$]/.test(before) && !/[\w$]/.test(after);
}

type ExpressionStep = { readonly i: number; readonly depth: number; readonly done: boolean };

/** One character of `readExpression`'s depth-0 scan. */
function expressionStep(text: string, i: number, depth: number, limit: number): ExpressionStep {
  const nonCode = skipNonCode(text, i, limit);
  if (nonCode !== i) return { i: nonCode, depth, done: false };
  const ch = text[i] ?? '';
  if (isOpening(ch)) return { i: i + 1, depth: depth + 1, done: false };
  if (isClosing(ch)) {
    if (depth === 0) return { i, depth, done: true };
    return { i: i + 1, depth: depth - 1, done: false };
  }
  if (depth === 0 && isExpressionTerminator(ch)) return { i, depth, done: true };
  return { i: i + 1, depth, done: false };
}

/** Reads a JS expression from `from`, stopping at a depth-0 `;` or newline. */
export function readExpression(
  text: string,
  from: number,
  limit: number
): { text: string; next: number } {
  let depth = 0;
  let i = from;
  while (i < limit) {
    const step = expressionStep(text, i, depth, limit);
    if (step.done) break;
    i = step.i;
    depth = step.depth;
  }
  return { text: text.slice(from, i), next: i };
}

type BlockStep = {
  readonly i: number;
  readonly depth: number;
  readonly returned: boolean;
  readonly done: boolean;
};

/** One character of `scanBlockBody`'s depth scan. */
function blockStep(text: string, i: number, depth: number, limit: number): BlockStep {
  const nonCode = skipNonCode(text, i, limit);
  if (nonCode !== i) return { i: nonCode, depth, returned: false, done: false };
  const ch = text[i] ?? '';
  if (isOpening(ch)) return { i: i + 1, depth: depth + 1, returned: false, done: false };
  if (isClosing(ch)) {
    const nextDepth = depth - 1;
    return { i: i + 1, depth: nextDepth, returned: false, done: nextDepth === 0 && ch === '}' };
  }
  if (depth === 1 && isReturnAt(text, i)) return { i, depth, returned: true, done: false };
  return { i: i + 1, depth, returned: false, done: false };
}

/**
 * Raw text of every `return` written directly in the block opened by
 * `openBrace`. Returns nested inside an `if` / `switch` / `for` / callback
 * body sit at a deeper brace depth and are deliberately not collected: the
 * hook's own return is the one that describes its shape.
 */
export function scanBlockBody(text: string, openBrace: number): string[] {
  const returns: string[] = [];
  const limit = text.length;
  let depth = 0;
  let i = openBrace;
  while (i < limit) {
    const step = blockStep(text, i, depth, limit);
    if (step.done) break;
    if (step.returned) {
      const expression = readExpression(text, i + RETURN_KEYWORD.length, limit);
      returns.push(expression.text);
      i = expression.next;
      continue;
    }
    i = step.i;
    depth = step.depth;
  }
  return returns;
}
