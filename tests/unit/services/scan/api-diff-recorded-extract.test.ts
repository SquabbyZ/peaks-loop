// tests/unit/services/scan/api-diff-recorded-extract.test.ts
//
// Line-based extraction helpers for recorded interfaces: comment stripping
// across string/escape/comment edges, brace balance outside strings, type
// skeleton collapsing, absorbed-member detection, inline-object detection and
// truncation boundaries.
//
// Dimensions: behavior (helper results), render (skeleton/truncated strings).
// Omitted: integration (pure string helpers, no fs/env/clock) and a11y (no
// human-facing surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  absorbedExtraMember,
  braceBalance,
  hasInlineObject,
  stripComments,
  truncate,
  typeSkeleton
} from '../../../../src/services/scan/api-diff-recorded-extract.js';

declareDimensions(
  'tests/unit/services/scan/api-diff-recorded-extract.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory string helpers; no fs, env, subprocess or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'returns strings and booleans only; no user-facing message or exit code'
    }
  ]
);

describe('(behavior) stripComments removes comments while preserving literals', () => {
  it('when comments sit beside strings and escapes, should strip comments and keep literal markers', () => {
    // given: line/block comments around double, single and template strings containing comment markers
    // when: stripComments processes the source
    // then: comments vanish, literals survive and code after the closed block comment remains
    const source = [
      'const a = "http://x/*y*/"; // tail',
      "const b = 'it\\'s // fine';",
      'const c = `line1',
      '/* not a comment */`; /* block',
      '   comment */ const d = 1; /* unclosed'
    ].join('\n');
    const stripped = stripComments(source);
    expect(stripped).toContain('"http://x/*y*/"');
    expect(stripped).toContain("'it\\'s // fine'");
    expect(stripped).toContain('`line1');
    expect(stripped).toContain('/* not a comment */`');
    expect(stripped).not.toContain('// tail');
    expect(stripped).not.toContain('block');
    expect(stripped).not.toContain('comment */ const');
    expect(stripped.endsWith('const d = 1; ')).toBe(true);
  });

  it('when a comment is at EOF or a string ends on an escape, should preserve code and the trailing backslash', () => {
    // given: an EOF line comment, an unclosed block comment, a trailing backslash, an escaped quote and a lone slash
    // when: stripComments processes each source
    // then: comments vanish, the backslash is kept and a single slash survives
    expect(stripComments('a // tail')).toBe('a ');
    expect(stripComments('x /* unclosed')).toBe('x ');
    expect(stripComments('"abc\\')).toBe('"abc\\');
    expect(stripComments('"a\\"b" c')).toBe('"a\\"b" c');
    expect(stripComments('a / b')).toBe('a / b');
    expect(stripComments('')).toBe('');
  });

  it('when a block comment contains a lone star and newlines, should skip to the terminator', () => {
    // given: a block comment with an internal bare star and a newline before closing
    // when: stripComments processes it
    // then: the whole comment including newlines is removed and surrounding code remains
    expect(stripComments('x /* one *\n two */ y')).toBe('x  y');
  });
});

describe('(behavior) braceBalance counts only braces outside string literals', () => {
  it('when braces appear in plain text or inside each quote style, should count only the plain ones', () => {
    // given: balanced/unbalanced braces and braces inside double, single and template literals
    // when: braceBalance measures each text
    // then: string-wrapped braces are ignored and plain braces change the delta
    expect(braceBalance('{ a }')).toBe(0);
    expect(braceBalance('{{{')).toBe(3);
    expect(braceBalance('}}}')).toBe(-3);
    expect(braceBalance(`"{ }" '{ }' \`{ }\``)).toBe(0);
    expect(braceBalance('"a\\"{"')).toBe(0);
    expect(braceBalance('`{` \n `}`')).toBe(0);
    expect(braceBalance('')).toBe(0);
  });

  it('when an escape or unclosed string occurs, should keep ignoring braces until the literal ends', () => {
    // given: an escaped quote followed by a brace, a trailing backslash and an unclosed string
    // when: braceBalance measures each text
    // then: all braces stay inside the string and the delta remains zero
    expect(braceBalance('"\\"{"')).toBe(0);
    expect(braceBalance('"abc\\')).toBe(0);
    expect(braceBalance('"abc{')).toBe(0);
  });
});

describe('(render) typeSkeleton collapses bracketed and quoted terms', () => {
  it('when a type text has brackets, strings and braces, should keep only depth-zero unquoted characters', () => {
    // given: generic/object/paren/array terms, quoted terms with separators and an escaped quote
    // when: typeSkeleton computes each skeleton
    // then: bracketed and quoted regions are removed while depth-zero separators stay
    expect(typeSkeleton('Array<{ a: string }>')).toBe('Array');
    expect(typeSkeleton('(a: string) => void')).toBe(' = void');
    expect(typeSkeleton('string; name: string')).toBe('string; name: string');
    expect(typeSkeleton(`"a;b" | 'c:d' | \`e;f\``)).toBe(' |  | ');
    expect(typeSkeleton('"a\\"b;c" tail')).toBe(' tail');
  });

  it('when closing brackets appear at depth zero or brackets nest, should clamp depth and drop inner text', () => {
    // given: stray closing brackets, nested mixed brackets and an unclosed opener
    // when: typeSkeleton computes each skeleton
    // then: depth never goes negative and unclosed bracket content is dropped
    expect(typeSkeleton(')>]}x')).toBe('x');
    expect(typeSkeleton('a<(b)>c')).toBe('ac');
    expect(typeSkeleton('a<(b)c')).toBe('a');
    expect(typeSkeleton('')).toBe('');
  });
});

describe('(behavior) absorbedExtraMember and hasInlineObject judge member lines', () => {
  it('when a type text has a top-level separator or member colon, should be absorbed', () => {
    // given: types with a semicolon, a top-level colon and optional member spellings
    // when: absorbedExtraMember runs
    // then: all are flagged as containing an extra member
    expect(absorbedExtraMember('string; name: string')).toBe(true);
    expect(absorbedExtraMember('name: string')).toBe(true);
    expect(absorbedExtraMember('foo?: string')).toBe(true);
    expect(absorbedExtraMember('$id: number')).toBe(true);
  });

  it('when a type text hides colons or semicolons inside brackets or strings, should not be absorbed', () => {
    // given: function, generic, record and quoted-colon types
    // when: absorbedExtraMember runs
    // then: none are flagged
    expect(absorbedExtraMember('string')).toBe(false);
    expect(absorbedExtraMember('(a: string) => void')).toBe(false);
    expect(absorbedExtraMember('Array<{ a: string }>')).toBe(false);
    expect(absorbedExtraMember('Record<string, string>')).toBe(false);
    expect(absorbedExtraMember('"a:b"')).toBe(false);
  });

  it('when an object opener appears outside a string literal, should report an inline object', () => {
    // given: generic object, plain opener, string-wrapped openers, escaped opener and plain text
    // when: hasInlineObject runs
    // then: only the openers outside strings return true
    expect(hasInlineObject('Array<{ a: string }>')).toBe(true);
    expect(hasInlineObject('{')).toBe(true);
    expect(hasInlineObject('"abc" + { x: 1 }')).toBe(true);
    expect(hasInlineObject('string')).toBe(false);
    expect(hasInlineObject('')).toBe(false);
    expect(hasInlineObject(`"{"`)).toBe(false);
    expect(hasInlineObject(`'{'`)).toBe(false);
    expect(hasInlineObject('`{`')).toBe(false);
    expect(hasInlineObject('"\\{"')).toBe(false);
    expect(hasInlineObject('"abc{')).toBe(false);
    expect(hasInlineObject('"abc\\')).toBe(false);
  });
});

describe('(render) truncate clips only past the maximum length', () => {
  it('when text is within or beyond the max, should return it whole or clipped with an ellipsis', () => {
    // given: empty, short, exact-length and over-length strings with default and explicit maxima
    // when: truncate runs
    // then: within-max text is untouched and longer text is cut at max plus an ellipsis
    expect(truncate('')).toBe('');
    expect(truncate('short')).toBe('short');
    expect(truncate('x'.repeat(40))).toBe('x'.repeat(40));
    expect(truncate('x'.repeat(41))).toBe(`${'x'.repeat(40)}…`);
    expect(truncate('abcde', 5)).toBe('abcde');
    expect(truncate('abcdef', 5)).toBe('abcde…');
    expect(truncate('abc', 0)).toBe('…');
  });
});
