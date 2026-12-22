// tests/unit/services/scan/hook-convention-text-scan.test.ts
//
// Character-level scanner used by the hook convention detector: quoted-string
// and comment skipping, masking, paren matching, block-body discovery,
// expression reading and direct-return collection.
//
// Dimensions covered: behavior.
// Omitted: render — returns indices and raw text, no rendered output;
// integration — pure string scanner with no fs, subprocess, network or env;
// a11y — no human-facing messages or UI surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  findBlockBody,
  isClosing,
  isOpening,
  isReturnAt,
  maskNonCode,
  matchParen,
  readExpression,
  scanBlockBody,
  skipNonCode,
  skipQuoted,
  skipSpace
} from '../../../../src/services/scan/hook-convention-text-scan.js';

declareDimensions(
  'tests/unit/services/scan/hook-convention-text-scan.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'returns indices and raw source text, no rendered output' },
    {
      dim: 'integration',
      reason: 'pure string scanner with no fs, subprocess, network or env boundary'
    },
    { dim: 'a11y', reason: 'no human-facing messages or UI surface' }
  ]
);

describe('behavior — quoted, comment and whitespace skipping', () => {
  it('when a quoted string is closed or unterminated, should return past the closing quote or the end', () => {
    // given: closed, escaped, unterminated and out-of-range quoted inputs
    // when: skipQuoted is called on each
    // then: closed strings return past the closing quote and unterminated or out-of-range strings return the end
    expect(skipQuoted('"ab"x', 0)).toBe(4);
    expect(skipQuoted("'ab'x", 0)).toBe(4);
    expect(skipQuoted('`ab`x', 0)).toBe(4);
    expect(skipQuoted('"a\\"b"x', 0)).toBe(6);
    expect(skipQuoted('"abc', 0)).toBe(4);
    expect(skipQuoted('', 0)).toBe(0);
    expect(skipQuoted('ab', 5)).toBe(2);
  });

  it('when characters begin strings or comments, should skip them clipped to the limit', () => {
    // given: string, line-comment, block-comment, plain, slash and out-of-range inputs
    // when: skipNonCode is called on each
    // then: only non-code spans advance the index and every span respects the limit
    expect(skipNonCode('"hi"x', 0, 10)).toBe(4);
    expect(skipNonCode("'x'", 0, 10)).toBe(3);
    expect(skipNonCode('`x`', 0, 10)).toBe(3);
    expect(skipNonCode('"abcdef', 0, 3)).toBe(3);
    expect(skipNonCode('abc', 0, 10)).toBe(0);
    expect(skipNonCode('a/b', 1, 10)).toBe(1);
    expect(skipNonCode('//xy\nq', 0, 10)).toBe(5);
    expect(skipNonCode('//xy\nq', 0, 4)).toBe(4);
    expect(skipNonCode('/*a*/b', 0, 10)).toBe(5);
    expect(skipNonCode('/*abc', 0, 5)).toBe(5);
    expect(skipNonCode('/*abc*/', 0, 4)).toBe(4);
    expect(skipNonCode('a', 5, 10)).toBe(5);
  });

  it('when a comment spans a newline, should mask non-code while preserving length and line breaks', () => {
    // given: source with a line comment, a multi-line block comment and a string literal
    // when: maskNonCode blanks strings and comments
    // then: only non-code characters become spaces and every newline and code character is preserved
    const source = "const s = 'hi'; // line comment\n/* block\nstill block */ return s;";
    const masked = maskNonCode(source);
    const sourceLines = source.split('\n');
    const maskedLines = masked.split('\n');
    expect(masked).toHaveLength(source.length);
    expect(maskedLines.map((line) => line.length)).toEqual(sourceLines.map((line) => line.length));
    expect(maskedLines[0]).toContain('const s =');
    expect(maskedLines[0]).toContain(';');
    expect(maskedLines[0]).not.toContain('hi');
    expect(maskedLines[0]).not.toContain('//');
    expect(maskedLines[1]).not.toContain('block');
    expect(maskedLines[2]).toContain('return s;');
    expect(maskedLines[2]).not.toContain('still block');
  });

  it('when text has no non-code or ends in unterminated non-code, should return unchanged code or trailing spaces', () => {
    // given: plain code, an unterminated block comment and an unterminated quote
    // when: maskNonCode masks each input
    // then: plain code is unchanged and unterminated spans blank to the end
    expect(maskNonCode('abc')).toBe('abc');
    expect(maskNonCode('a/*x')).toBe('a   ');
    expect(maskNonCode('a"xy')).toBe('a   ');
  });

  it('when skipping whitespace, should stop at the first non-whitespace or the limit', () => {
    // given: runs of whitespace, an all-whitespace string and positions at or beyond the text end
    // when: skipSpace advances from each start
    // then: it returns the first non-space index, the limit, or the text end
    expect(skipSpace(' \t\na', 0, 10)).toBe(3);
    expect(skipSpace('   ', 0, 2)).toBe(2);
    expect(skipSpace('ab', 2, 5)).toBe(2);
    expect(skipSpace('ab', 0, 5)).toBe(0);
  });
});

describe('behavior — bracket matching and block-body discovery', () => {
  it('when parentheses are balanced or unbalanced, should find the matching close or return -1', () => {
    // given: nested, string-containing, comment-containing, unbalanced and truncated inputs
    // when: matchParen is called from the opening paren
    // then: balanced input resolves to its close index and unmatched input resolves to -1
    expect(matchParen('(a(b)c)', 0, 9)).toBe(6);
    expect(matchParen('(")")x', 0, 7)).toBe(4);
    expect(matchParen('(/*)*/)x', 0, 10)).toBe(6);
    expect(matchParen('(abc', 0, 4)).toBe(-1);
    expect(matchParen(')a', 0, 2)).toBe(-1);
    expect(matchParen('(a)', 0, 2)).toBe(-1);
    expect(matchParen('(', 0, 10)).toBe(-1);
  });

  it('when a block body follows parameters, annotations or arrows, should locate the opening brace', () => {
    // given: direct spacing, colon return types, arrows and suffixless inputs
    // when: findBlockBody is called at each start
    // then: only inputs that reach a brace return its index and the rest return -1
    expect(findBlockBody('  {x}', 0, 10)).toBe(2);
    expect(findBlockBody(': User { x }', 0, 20)).toBe(7);
    expect(findBlockBody(': User => { x }', 0, 20)).toBe(10);
    expect(findBlockBody(': User;', 0, 8)).toBe(-1);
    expect(findBlockBody(': User\n{ x }', 0, 20)).toBe(7);
    expect(findBlockBody(' => {', 0, 10)).toBe(4);
    expect(findBlockBody('=> x', 0, 10)).toBe(-1);
    expect(findBlockBody('=>', 0, 2)).toBe(-1);
    expect(findBlockBody('abc', 0, 3)).toBe(-1);
    expect(findBlockBody(': U', 0, 10)).toBe(-1);
    expect(findBlockBody(': User', 0, 6)).toBe(-1);
  });

  it('when a character is a bracket, should classify opening and closing brackets correctly', () => {
    // given: all six bracket characters and a plain letter
    // when: isOpening and isClosing classify each character
    // then: openings and closings are recognized and other characters are rejected
    for (const ch of ['{', '[', '(']) expect(isOpening(ch)).toBe(true);
    for (const ch of ['}', ']', ')', 'a']) expect(isOpening(ch)).toBe(false);
    for (const ch of ['}', ']', ')']) expect(isClosing(ch)).toBe(true);
    for (const ch of ['{', '[', '(', 'a']) expect(isClosing(ch)).toBe(false);
  });

  it('when checking the return keyword, should accept standalone uses and reject word-adjacent uses', () => {
    // given: standalone return tokens plus word-adjacent and truncated variants
    // when: isReturnAt is called at each position
    // then: only the standalone keyword is recognized
    expect(isReturnAt('return 1', 0)).toBe(true);
    expect(isReturnAt('x return;', 2)).toBe(true);
    expect(isReturnAt('return', 0)).toBe(true);
    expect(isReturnAt('returnValue', 0)).toBe(false);
    expect(isReturnAt('myreturn', 2)).toBe(false);
    expect(isReturnAt('$return', 1)).toBe(false);
    expect(isReturnAt('return_', 0)).toBe(false);
    expect(isReturnAt('return', 7)).toBe(false);
  });
});

describe('behavior — expression and block-body scanning', () => {
  it('when reading an expression, should stop at depth-zero terminators and skip non-code', () => {
    // given: expressions with semicolons, newlines, nested brackets, strings, comments and no terminator
    // when: readExpression scans from the start
    // then: each scan stops at the first depth-zero terminator or at the limit
    expect(readExpression('a + b; c', 0, 10)).toEqual({ text: 'a + b', next: 5 });
    expect(readExpression('a\nb', 0, 10)).toEqual({ text: 'a', next: 1 });
    expect(readExpression('abc', 0, 3)).toEqual({ text: 'abc', next: 3 });
    expect(readExpression('abc', 0, 10)).toEqual({ text: 'abc', next: 10 });
    expect(readExpression('{a;b}; c', 0, 20)).toEqual({ text: '{a;b}', next: 5 });
    expect(readExpression('abc)rest', 0, 20)).toEqual({ text: 'abc', next: 3 });
    expect(readExpression('"a;b" ; c', 0, 20)).toEqual({ text: '"a;b" ', next: 6 });
    expect(readExpression('a/*;*/b;c', 0, 20)).toEqual({ text: 'a/*;*/b', next: 7 });
    expect(readExpression('[a; b];c', 0, 20)).toEqual({ text: '[a; b]', next: 6 });
    expect(readExpression('(a; b);c', 0, 20)).toEqual({ text: '(a; b)', next: 6 });
    expect(readExpression('a //x\nb;c', 0, 20)).toEqual({ text: 'a //x\nb', next: 7 });
  });

  it('when a block has direct return expressions, should collect them and stop at the close', () => {
    // given: blocks with one return, an empty body and an unclosed block with a return
    // when: scanBlockBody scans from the opening brace
    // then: each direct raw return expression is returned and the block closes cleanly
    expect(scanBlockBody('{ return 1; }', 0)).toEqual([' 1']);
    expect(scanBlockBody('{}', 0)).toEqual([]);
    expect(scanBlockBody('{ return 42', 0)).toEqual([' 42']);
    expect(scanBlockBody('{ if (x) {', 0)).toEqual([]);
  });

  it('when a block contains strings and comments with braces or return words, should ignore them', () => {
    // given: a block whose string, block comment and line comment contain decoys
    // when: scanBlockBody scans the block
    // then: only the real direct return expression is collected
    const text = '{ const s = "} return 9"; /* return 8 } */ // return 7\n return ok; }';
    expect(scanBlockBody(text, 0)).toEqual([' ok']);
  });

  it('when returns sit inside nested blocks, should ignore them and keep only direct returns', () => {
    // given: a block with returns inside nested if and callback bodies plus one direct return
    // when: scanBlockBody scans the block
    // then: only the return at the hook's own brace depth is collected
    const text = '{ if (x) { return 2; } items.map(() => { return 3; }); return x; }';
    expect(scanBlockBody(text, 0)).toEqual([' x']);
  });

  it('when a non-brace closer appears at depth one, should not treat the block as closed', () => {
    // given: a block containing a stray closing square bracket at its top depth
    // when: scanBlockBody scans the block
    // then: the closer drops depth without closing the block and no return is collected at depth zero
    expect(scanBlockBody('{ ] return 1; }', 0)).toEqual([]);
  });

  it('when a return expression spans nested braces with a newline, should read until depth zero', () => {
    // given: a return expression containing a newline inside a nested object literal
    // when: scanBlockBody reads the return expression
    // then: the whole object literal is captured and the expression ends at the semicolon
    expect(scanBlockBody('{ return { a:\n1 }; }', 0)).toEqual([' { a:\n1 }']);
  });
});
