// tests/unit/services/loop/spec-yaml-scalars.test.ts
//
// 4-dimension unit test for the scalar and inline-object half of the minimal
// spec YAML parser.
//
// Dimensions covered:
//   - behavior:    scalar parsing, inline object detection/parsing, separator scanning
//   - render:      returned object and separator-list shapes
//   - integration: OMITTED — pure string functions; no fs, env, process or clock
//   - a11y:        OMITTED — no human-facing message, error or exit-code surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  hasInlineObjectShape,
  leadingSpaces,
  parseInlineObject,
  parseScalar,
  parseValueOrInlineObject,
  scanTopLevelSeparators,
  splitTopLevel
} from '../../../../src/services/loop/spec-yaml-scalars.js';

declareDimensions(
  'tests/unit/services/loop/spec-yaml-scalars.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string functions; they touch no fs, env, process or clock boundary.'
    },
    {
      dim: 'a11y',
      reason: 'the module returns values only and owns no message, error or exit-code text.'
    }
  ]
);

describe('behavior — hasInlineObjectShape', () => {
  it('when the value has a top-level comma and colon, should report an inline-object shape', () => {
    // given: strings with top-level separators and a comma-only string
    // when: hasInlineObjectShape inspects each
    // then: only the comma-plus-colon strings are accepted
    expect(hasInlineObjectShape('a: 1, b: 2')).toBe(true);
    expect(hasInlineObjectShape('a: 1, b')).toBe(true);
    expect(hasInlineObjectShape('a, b')).toBe(false);
    expect(hasInlineObjectShape('a: 1')).toBe(false);
  });

  it('when the value is not a string or is blank or wrapped, should return false', () => {
    // given: non-string values, blank strings and bracket-wrapped strings
    // when: hasInlineObjectShape inspects each
    // then: every input returns false
    expect(hasInlineObjectShape(null as unknown as string)).toBe(false);
    expect(hasInlineObjectShape(42 as unknown as string)).toBe(false);
    expect(hasInlineObjectShape('')).toBe(false);
    expect(hasInlineObjectShape('   ')).toBe(false);
    expect(hasInlineObjectShape('[a: 1, b: 2]')).toBe(false);
    expect(hasInlineObjectShape('{a: 1, b: 2}')).toBe(false);
  });

  it('when separators sit inside quotes or brackets, should keep the scanner depth-aware', () => {
    // given: strings whose comma is inside quotes and whose colon is inside quotes
    // when: hasInlineObjectShape inspects each
    // then: quoted separators do not look like a top-level key-value pair
    expect(hasInlineObjectShape('"a,b", c')).toBe(false);
    expect(hasInlineObjectShape('"a:b", c')).toBe(false);
    expect(hasInlineObjectShape("'a,b', c")).toBe(false);
    expect(hasInlineObjectShape('x, [a:b]')).toBe(true);
  });
});

describe('behavior — parseValueOrInlineObject', () => {
  it('when a non-string value is passed, should return it unchanged', () => {
    // given: a number, null and an object cast as strings
    // when: parseValueOrInlineObject receives each
    // then: each value passes through by identity
    const obj = { a: 1 };
    expect(parseValueOrInlineObject(7 as unknown as string)).toBe(7);
    expect(parseValueOrInlineObject(null as unknown as string)).toBeNull();
    expect(parseValueOrInlineObject(obj as unknown as string)).toBe(obj);
  });

  it('when the value is blank or bracket-wrapped, should fall back to scalar parsing', () => {
    // given: an empty string, an array-like string and an object-like string
    // when: parseValueOrInlineObject parses each
    // then: blanks become empty strings and bracket forms stay as raw strings
    expect(parseValueOrInlineObject('')).toBe('');
    expect(parseValueOrInlineObject('   ')).toBe('');
    expect(parseValueOrInlineObject('[1, 2]')).toBe('[1, 2]');
    expect(parseValueOrInlineObject('{a: 1}')).toBe('{a: 1}');
  });

  it('when there is no top-level comma, should parse a scalar', () => {
    // given: scalar scalars with boolean, numeric and text values
    // when: parseValueOrInlineObject parses each
    // then: each becomes its typed scalar value
    expect(parseValueOrInlineObject('true')).toBe(true);
    expect(parseValueOrInlineObject('42')).toBe(42);
    expect(parseValueOrInlineObject('hello')).toBe('hello');
  });

  it('when the first comma part contains a colon, should parse an inline object', () => {
    // given: an inline object string with mixed scalar values
    // when: parseValueOrInlineObject parses it
    // then: it returns the keyed object
    expect(parseValueOrInlineObject('a: 1, b: two, c: true')).toEqual({
      a: 1,
      b: 'two',
      c: true
    });
  });

  it('when a comma is present but the first part has no colon, should parse the whole value as scalar', () => {
    // given: a comma-separated string with no colon before the first comma
    // when: parseValueOrInlineObject parses each
    // then: the whole trimmed text is returned as a raw string
    expect(parseValueOrInlineObject('one, two')).toBe('one, two');
    expect(parseValueOrInlineObject('a, b: c')).toBe('a, b: c');
  });
});

describe('behavior — parseInlineObject', () => {
  it('when keys have surrounding whitespace, should trim keys and values', () => {
    // given: an inline object body with padded keys and values
    // when: parseInlineObject parses it
    // then: keys and scalar values are trimmed
    expect(parseInlineObject(' a : 1 , b : 2 ')).toEqual({ a: 1, b: 2 });
  });

  it('when a key has no colon and no previous key exists, should skip the orphan part', () => {
    // given: an inline object body beginning with an orphan part
    // when: parseInlineObject parses it
    // then: the orphan is dropped and the keyed part remains
    expect(parseInlineObject('orphan, a: 1')).toEqual({ a: 1 });
  });

  it('when a colonless continuation follows a string value, should join with a comma', () => {
    // given: a key with a string value followed by a continuation part
    // when: parseInlineObject parses it
    // then: the continuation appends to the previous string value
    expect(parseInlineObject('a: hello, world')).toEqual({ a: 'hello, world' });
  });

  it('when a colonless continuation follows a number value, should concatenate as text', () => {
    // given: a key with a numeric value followed by another colonless part
    // when: parseInlineObject parses it
    // then: the number becomes the concatenated string
    expect(parseInlineObject('n: 12, 34')).toEqual({ n: '1234' });
  });

  it('when a colonless continuation follows a boolean or null value, should leave the value unchanged', () => {
    // given: boolean and null values followed by colonless continuations
    // when: parseInlineObject parses each
    // then: the previous non-string, non-number values stay unchanged
    expect(parseInlineObject('flag: true, tail')).toEqual({ flag: true });
    expect(parseInlineObject('nil: null, tail')).toEqual({ nil: null });
  });

  it('when an empty key or empty value is present, should keep the resulting key', () => {
    // given: an inline object with a missing value and an empty key
    // when: parseInlineObject parses each
    // then: empty strings are preserved as either value or key
    expect(parseInlineObject('a:, b: 2')).toEqual({ a: '', b: 2 });
    expect(parseInlineObject(': val, b: 2')).toEqual({ '': 'val', b: 2 });
  });

  it('when empty segments or duplicate commas appear, should ignore them', () => {
    // given: inline object bodies with leading, doubled and trailing commas
    // when: parseInlineObject parses each
    // then: empty segments are filtered and keys are retained
    expect(parseInlineObject('a: 1,, b: 2')).toEqual({ a: 1, b: 2 });
    expect(parseInlineObject(',a: 1,')).toEqual({ a: 1 });
    expect(parseInlineObject('')).toEqual({});
    expect(parseInlineObject('   ')).toEqual({});
  });

  it('when a value contains a colon, should split only at the first colon', () => {
    // given: an inline object whose value is a URL-like string
    // when: parseInlineObject parses it
    // then: the key is the text before the first colon and the rest is the value
    expect(parseInlineObject('url: http://example.test:80/x, ok: true')).toEqual({
      url: 'http://example.test:80/x',
      ok: true
    });
  });
});

describe('behavior — scanTopLevelSeparators and splitTopLevel', () => {
  it('when separators sit at top level, should split and skip empty segments', () => {
    // given: simple, doubled, leading and trailing separator strings
    // when: the scanner splits on comma
    // then: only non-empty segments are returned
    expect(scanTopLevelSeparators('', ',')).toEqual([]);
    expect(scanTopLevelSeparators('abc', ',')).toEqual(['abc']);
    expect(scanTopLevelSeparators('a,b,c', ',')).toEqual(['a', 'b', 'c']);
    expect(scanTopLevelSeparators('a,,b', ',')).toEqual(['a', 'b']);
    expect(scanTopLevelSeparators(',a,', ',')).toEqual(['a']);
  });

  it('when separators sit inside double or single quotes, should preserve them', () => {
    // given: quoted strings with embedded commas and mixed quote characters
    // when: the scanner splits on comma
    // then: commas inside quotes do not split and quotes stay in the part
    expect(scanTopLevelSeparators('a,"b,c",d', ',')).toEqual(['a', '"b,c"', 'd']);
    expect(scanTopLevelSeparators("a,'b,c',d", ',')).toEqual(['a', "'b,c'", 'd']);
    expect(scanTopLevelSeparators('"a,\'b\',c",d', ',')).toEqual(['"a,\'b\',c"', 'd']);
  });

  it('when a quote is never closed, should keep the rest of the string in one part', () => {
    // given: a string with an unterminated double quote
    // when: the scanner splits on comma
    // then: the trailing comma is ignored because it is inside the quote
    expect(scanTopLevelSeparators('a,"b,c', ',')).toEqual(['a', '"b,c']);
  });

  it('when brackets nest separators, should drop bracket characters and not split inside depth', () => {
    // given: bracket-containing strings with commas and colons inside
    // when: the scanner splits on comma and on colon
    // then: only depth-zero separators split the value
    expect(scanTopLevelSeparators('a,[b,c],d', ',')).toEqual(['a', 'b,c', 'd']);
    expect(scanTopLevelSeparators('a,{b:c},d', ',')).toEqual(['a', 'b:c', 'd']);
    expect(scanTopLevelSeparators('a,b:c', ':')).toEqual(['a,b', 'c']);
  });

  it('when splitTopLevel is called, should delegate to the same scanner', () => {
    // given: a string containing nested brackets and commas
    // when: splitTopLevel splits on comma
    // then: the result matches scanTopLevelSeparators
    expect(splitTopLevel('a,[b,c],d', ',')).toEqual(['a', 'b,c', 'd']);
  });
});

describe('behavior — leadingSpaces', () => {
  it('when a line starts with spaces or tabs, should count only leading spaces', () => {
    // given: lines with zero, some, mixed and tab-leading whitespace
    // when: leadingSpaces measures each
    // then: only the initial run of spaces is counted
    expect(leadingSpaces('   x')).toBe(3);
    expect(leadingSpaces('x')).toBe(0);
    expect(leadingSpaces('\tx')).toBe(0);
    expect(leadingSpaces('  \tx')).toBe(2);
    expect(leadingSpaces('')).toBe(0);
  });
});

describe('behavior — parseScalar', () => {
  it('when literals are exact lowercase, should return typed primitives', () => {
    // given: empty, boolean and null literal spellings plus uppercase variants
    // when: parseScalar parses each
    // then: exact lowercase literals map to typed values and others stay strings
    expect(parseScalar('')).toBe('');
    expect(parseScalar('true')).toBe(true);
    expect(parseScalar('false')).toBe(false);
    expect(parseScalar('null')).toBeNull();
    expect(parseScalar('~')).toBeNull();
    expect(parseScalar('TRUE')).toBe('TRUE');
    expect(parseScalar('Null')).toBe('Null');
  });

  it('when a value is wrapped in matching quotes, should unquote it before number parsing', () => {
    // given: double- and single-quoted strings including quoted digits
    // when: parseScalar parses each
    // then: quotes are stripped and quoted digits remain strings
    expect(parseScalar('"hello"')).toBe('hello');
    expect(parseScalar("'hello'")).toBe('hello');
    expect(parseScalar('""')).toBe('');
    expect(parseScalar("''")).toBe('');
    expect(parseScalar('"123"')).toBe('123');
    expect(parseScalar("'-7'")).toBe('-7');
  });

  it('when quotes are mismatched or only one character long, should return the raw text', () => {
    // given: mismatched quote pairs and single quote characters
    // when: parseScalar parses each
    // then: none are treated as wrapped strings
    expect(parseScalar('"a\'')).toBe('"a\'');
    expect(parseScalar('\'a"')).toBe('\'a"');
    expect(parseScalar('"')).toBe('"');
    expect(parseScalar("'")).toBe("'");
  });

  it('when a value is an integer or decimal, should parse it as a number', () => {
    // given: positive, negative, zero, leading-zero and decimal strings
    // when: parseScalar parses each
    // then: each becomes a number with the expected value
    expect(parseScalar('42')).toBe(42);
    expect(parseScalar('-7')).toBe(-7);
    expect(parseScalar('0')).toBe(0);
    expect(parseScalar('007')).toBe(7);
    expect(parseScalar('3.14')).toBe(3.14);
    expect(parseScalar('-0.5')).toBe(-0.5);
  });

  it('when a value looks numeric but does not match integer or decimal forms, should stay raw', () => {
    // given: malformed numeric spellings and plain words
    // when: parseScalar parses each
    // then: every value is returned as its original string
    for (const raw of ['1.2.3', '1e3', '+1', '1.', '.5', 'abc']) {
      expect(parseScalar(raw)).toBe(raw);
    }
  });
});

describe('render — returned shapes', () => {
  it('when an inline object is parsed, should return a plain keyed record', () => {
    // given: an inline object string with three keys
    // when: parseValueOrInlineObject parses it
    // then: the result has exactly the expected own keys
    const out = parseValueOrInlineObject('name: peaks, count: 3, on: false');
    expect(out).toEqual({ name: 'peaks', count: 3, on: false });
    expect(Object.keys(out as Record<string, unknown>)).toEqual(['name', 'count', 'on']);
  });

  it('when the scanner returns parts, should always return an array of strings', () => {
    // given: two scanner calls with and without separators
    // when: the scanner runs
    // then: both results are arrays of strings in input order
    const parts = splitTopLevel('a:1,b:2', ',');
    expect(Array.isArray(parts)).toBe(true);
    expect(parts).toEqual(['a:1', 'b:2']);
  });
});
