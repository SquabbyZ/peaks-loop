// src/services/scan/hook-convention-return.ts
//
// Classifies the text of a hook's own return expression: object (with the
// sorted top-level key set), tuple, or unclassifiable.

import type { HookReturnShape } from './scan-types.js';
import { isClosing, isOpening, matchParen, skipNonCode } from './hook-convention-text-scan.js';

const IDENTIFIER_RE = /[A-Za-z_$][\w$]*/y;

export type ClassifiedReturn = { shape: HookReturnShape; signature: string | null };

function stripOuterParens(text: string): string {
  let current = text.trim();
  while (current.startsWith('(') && current.endsWith(')')) {
    if (matchParen(current, 0, current.length) !== current.length - 1) break;
    current = current.slice(1, -1).trim();
  }
  return current;
}

function readIdentifierAt(text: string, at: number): string | null {
  IDENTIFIER_RE.lastIndex = at;
  const key = IDENTIFIER_RE.exec(text);
  return key === null ? null : key[0];
}

function isKeyPosition(previous: string): boolean {
  return previous === '{' || previous === ',';
}

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

type ObjectStep = {
  readonly i: number;
  readonly depth: number;
  readonly previous: string;
  readonly key: string | null;
};

/** One character of `objectSignature`'s depth-1 key scan. */
function objectStep(text: string, i: number, depth: number, previous: string): ObjectStep {
  const nonCode = skipNonCode(text, i, text.length);
  if (nonCode !== i) return { i: nonCode, depth, previous: '"', key: null };
  const ch = text[i] ?? '';
  if (isOpening(ch)) return { i: i + 1, depth: depth + 1, previous: ch, key: null };
  if (isClosing(ch)) return { i: i + 1, depth: depth - 1, previous: ch, key: null };
  if (depth === 1 && isKeyPosition(previous)) {
    const key = readIdentifierAt(text, i);
    if (key !== null) return { i: i + key.length, depth, previous: key, key };
  }
  return {
    i: i + 1,
    depth,
    previous: isWhitespace(ch) ? previous : ch,
    key: null
  };
}

/** Sorted top-level key list of an object-literal expression, or null. */
function objectSignature(text: string): string | null {
  const keys: string[] = [];
  const limit = text.length;
  let depth = 0;
  let previous = '';
  let i = 0;
  while (i < limit) {
    const step = objectStep(text, i, depth, previous);
    if (step.key !== null) keys.push(step.key);
    i = step.i;
    depth = step.depth;
    previous = step.previous;
  }
  if (keys.length === 0) return null;
  return `{ ${[...new Set(keys)].sort().join(', ')} }`;
}

export function classifyReturn(expression: string): ClassifiedReturn {
  const text = stripOuterParens(expression);
  if (text.startsWith('{')) return { shape: 'object', signature: objectSignature(text) };
  if (text.startsWith('[')) return { shape: 'tuple', signature: null };
  return { shape: 'other', signature: null };
}

export function describeShape(shape: HookReturnShape, signature: string | null): string {
  if (shape === 'object') {
    return signature === null ? 'an object whose keys could not be read' : `an object ${signature}`;
  }
  if (shape === 'tuple') return 'a tuple';
  return 'no classifiable return expression';
}
