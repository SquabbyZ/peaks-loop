// tests/unit/services/distribution/json-layout.test.ts
//
// Behaviour coverage for the dependency-free JSON layout renderer: primitive
// literals, object expansion, prettier-style array collapse/break rules, the
// print-width measurement with indentation/prefix/suffix, custom options and a
// JSON.parse round-trip.
//
// Dimensions covered: behavior, integration, render, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_JSON_LAYOUT,
  renderJsonDocument
} from '../../../../src/services/distribution/json-layout.js';

declareDimensions('tests/unit/services/distribution/json-layout.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

describe('Scenario: behavior — literals, containers and array fit rules', () => {
  it('when rendering primitive values, should emit JSON literals with a newline', () => {
    // given: string, number, boolean, null and undefined values
    // when: each is rendered
    // then: literals are emitted and undefined becomes null
    expect(renderJsonDocument('hi')).toBe('"hi"\n');
    expect(renderJsonDocument(42)).toBe('42\n');
    expect(renderJsonDocument(true)).toBe('true\n');
    expect(renderJsonDocument(null)).toBe('null\n');
    expect(renderJsonDocument(undefined)).toBe('null\n');
    expect(renderJsonDocument({ a: undefined })).toBe('{\n  "a": null\n}\n');
  });

  it('when rendering empty containers, should keep them inline', () => {
    // given: an empty object, an empty array and nested empty containers
    // when: each is rendered
    // then: objects and arrays with no members stay inline
    expect(renderJsonDocument({})).toBe('{}\n');
    expect(renderJsonDocument([])).toBe('[]\n');
    expect(renderJsonDocument({ a: {}, b: [] })).toBe('{\n  "a": {},\n  "b": []\n}\n');
  });

  it('when arrays fit without objects, should collapse them onto one line', () => {
    // given: a two-word array under an 80-column width
    // when: the document is rendered
    // then: the array is printed inline
    expect(renderJsonDocument({ list: ['a', 'b'] }, { printWidth: 80, tabWidth: 2 })).toBe(
      '{\n  "list": ["a", "b"]\n}\n'
    );
  });

  it('when a plain array exceeds the print width, should expand one per line', () => {
    // given: two primitives that exceed a 10-column width
    // when: the array is rendered
    // then: each element is on its own indented line
    expect(renderJsonDocument(['aaaaaa', 'bbbbbb'], { printWidth: 10, tabWidth: 2 })).toBe(
      '[\n  "aaaaaa",\n  "bbbbbb"\n]\n'
    );
  });

  it('when an array holds an object or forced-break arrays, should stay expanded', () => {
    // given: arrays with a single object, two object records, two nested arrays and a bare empty object
    // when: each is rendered with a wide print width
    // then: breakable arrays expand while the empty-object array stays flat
    expect(renderJsonDocument([{ a: 1 }], { printWidth: 100, tabWidth: 2 })).toBe(
      '[\n  {\n    "a": 1\n  }\n]\n'
    );
    expect(
      renderJsonDocument(
        [
          { a: 1, b: 2 },
          { c: 3, d: 4 }
        ],
        { printWidth: 100, tabWidth: 2 }
      )
    ).toBe('[\n  {\n    "a": 1,\n    "b": 2\n  },\n  {\n    "c": 3,\n    "d": 4\n  }\n]\n');
    expect(
      renderJsonDocument(
        [
          [1, 2],
          [3, 4]
        ],
        { printWidth: 100, tabWidth: 2 }
      )
    ).toBe('[\n  [1, 2],\n  [3, 4]\n]\n');
    expect(renderJsonDocument([[1], [2]], { printWidth: 100, tabWidth: 2 })).toBe('[[1], [2]]\n');
    expect(renderJsonDocument([{}], { printWidth: 100, tabWidth: 2 })).toBe('[{}]\n');
  });

  it('when a nested array forces a break below a plain outer array, should expand the outer', () => {
    // given: an outer one-element array holding a nested forced-break array
    // when: the document is rendered with a wide width
    // then: both the outer and nested arrays expand
    expect(
      renderJsonDocument(
        [
          [
            [1, 2],
            [3, 4]
          ]
        ],
        { printWidth: 100, tabWidth: 2 }
      )
    ).toBe('[\n  [\n    [1, 2],\n    [3, 4]\n  ]\n]\n');
  });

  it('when arrays mix objects and primitives, should expand and keep members ordered', () => {
    // given: arrays mixing objects with keys in different positions and types
    // when: each is rendered with a wide width
    // then: each member keeps its position and objects expand in place
    expect(renderJsonDocument([{ a: 1, b: 2 }, 5], { printWidth: 100, tabWidth: 2 })).toBe(
      '[\n  {\n    "a": 1,\n    "b": 2\n  },\n  5\n]\n'
    );
    expect(renderJsonDocument([5, { a: 1, b: 2 }], { printWidth: 100, tabWidth: 2 })).toBe(
      '[\n  5,\n  {\n    "a": 1,\n    "b": 2\n  }\n]\n'
    );
    expect(renderJsonDocument([[1, 2], { a: 1 }], { printWidth: 100, tabWidth: 2 })).toBe(
      '[\n  [1, 2],\n  {\n    "a": 1\n  }\n]\n'
    );
  });
});

describe('Scenario: render — exact indentation, widths and defaults', () => {
  it('when objects hold nested values, should expand every object with two-space steps', () => {
    // given: an object with a primitive, a nested object and a short array
    // when: rendered with the default-style two-space options
    // then: the exact prettier-like shape is produced
    expect(
      renderJsonDocument({ a: 1, b: { c: true }, d: [1, 2] }, { printWidth: 80, tabWidth: 2 })
    ).toBe('{\n  "a": 1,\n  "b": {\n    "c": true\n  },\n  "d": [1, 2]\n}\n');
  });

  it('when custom printWidth and tabWidth are provided, should honor both', () => {
    // given: a four-space tab request and a width where the trailing comma decides the break
    // when: both documents are rendered
    // then: the first array is inline and the second breaks because its suffix counts
    expect(renderJsonDocument({ x: [1, 2] }, { printWidth: 20, tabWidth: 4 })).toBe(
      '{\n    "x": [1, 2]\n}\n'
    );
    expect(renderJsonDocument({ a: [1, 2], b: 0 }, { printWidth: 13, tabWidth: 2 })).toBe(
      '{\n  "a": [\n    1,\n    2\n  ],\n  "b": 0\n}\n'
    );
  });

  it('when options are omitted, should use the default 80-wide two-space layout', () => {
    // given: the exported defaults and a small document
    // when: rendered with omitted options and with the explicit defaults
    // then: both renders match and the defaults are prettier's values
    expect(DEFAULT_JSON_LAYOUT).toEqual({ printWidth: 80, tabWidth: 2 });
    const value = { list: ['a', 'b'] };
    expect(renderJsonDocument(value)).toBe(
      renderJsonDocument(value, { printWidth: 80, tabWidth: 2 })
    );
  });
});

describe('Scenario: integration — rendered output round-trips through JSON.parse', () => {
  it('when a mixed document is rendered and parsed back, should preserve the value and fixed point', () => {
    // given: a document with metadata, primitive arrays and nested records
    // when: it is rendered at width 40, parsed and rendered again
    // then: the parsed value equals the source and the second render is identical
    const value = {
      metadata: { name: 'demo', version: '1.0.0' },
      list: [1, 'two', true, null],
      records: [{ a: 1, b: { c: [] } }, {}]
    };
    const text = renderJsonDocument(value, { printWidth: 40, tabWidth: 2 });
    const parsed: unknown = JSON.parse(text);
    expect(parsed).toEqual(value);
    expect(renderJsonDocument(parsed, { printWidth: 40, tabWidth: 2 })).toBe(text);
  });
});

describe('Scenario: a11y — deep indentation makes structure readable', () => {
  it('when objects nest deeply, should indent each level by two spaces', () => {
    // given: a three-level nested object
    // when: it is rendered
    // then: every level is indented further and closers return to their parent column
    const text = renderJsonDocument(
      { outer: { inner: { leaf: 'x' } } },
      { printWidth: 80, tabWidth: 2 }
    );
    expect(text).toBe('{\n  "outer": {\n    "inner": {\n      "leaf": "x"\n    }\n  }\n}\n');
  });
});
