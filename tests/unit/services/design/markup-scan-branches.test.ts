// tests/unit/services/design/markup-scan-branches.test.ts
//
// Branch coverage for the dependency-free markup scanner: attribute quoting,
// brace expressions, malformed tags, attribute lookup and rendered-text guard.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  lineStarts,
  type SourceSpan
} from '../../../../src/services/design/audit/audit-finding.js';
import {
  attributeOf,
  classSpanOf,
  hasAttributeOf,
  hasRenderedText,
  isMarkupFile,
  markupSources,
  scanElements
} from '../../../../src/services/design/audit/markup-scan.js';

declareDimensions(
  'tests/unit/services/design/markup-scan-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string scanner over in-memory views; no filesystem or process boundary'
    },
    {
      dim: 'a11y',
      reason: 'scanner returns structured elements; no user-facing text or exit code'
    }
  ]
);

function scan(view: string) {
  return scanElements(view, lineStarts(view));
}

describe('Scenario: behavior — file extension filtering', () => {
  it('when markup and non-markup extensions are checked, should accept only markup files', () => {
    // given: tsx, jsx, vue and svelte paths plus css, ts and a lookalike suffix
    // when: isMarkupFile is called on each
    // then: the four markup extensions are accepted case-insensitively
    expect(isMarkupFile('src/Page.tsx')).toBe(true);
    expect(isMarkupFile('src/Page.TSX')).toBe(true);
    expect(isMarkupFile('src/Page.jsx')).toBe(true);
    expect(isMarkupFile('src/Page.vue')).toBe(true);
    expect(isMarkupFile('src/Page.svelte')).toBe(true);
    expect(isMarkupFile('src/style.css')).toBe(false);
    expect(isMarkupFile('src/page.ts')).toBe(false);
    expect(isMarkupFile('src/page.tsx.bak')).toBe(false);
  });

  it('when a mixed source list is filtered, should keep only markup sources', () => {
    // given: three sources with different extensions
    // when: markupSources filters them
    // then: only the tsx and vue entries remain in order
    const sources = [
      { file: 'a.css', source: 'x' },
      { file: 'b.tsx', source: 'x' },
      { file: 'c.ts', source: 'x' },
      { file: 'd.vue', source: 'x' }
    ];
    expect(markupSources(sources).map((entry) => entry.file)).toEqual(['b.tsx', 'd.vue']);
  });
});

describe('Scenario: render — opening tags and attributes', () => {
  it('when a tag has quoted, braced, bare and empty attributes, should read them all', () => {
    // given: one opening tag with each attribute value shape and a self-closing tag
    // when: the view is scanned
    // then: attributes keep raw inner values and absolute starts
    const view =
      `<div id="a" data-x='b' disabled aria-label="" tab=index ` +
      `onClick={() => setX(1)}>text</div><br/>`;
    const elements = scan(view);
    expect(elements).toHaveLength(2);
    const div = elements[0]!;
    expect(div.tag).toBe('div');
    expect(div.lowerTag).toBe('div');
    expect(div.line).toBe(1);
    expect(div.attributes.map((attribute) => [attribute.name, attribute.value])).toEqual([
      ['id', 'a'],
      ['data-x', 'b'],
      ['disabled', null],
      ['aria-label', ''],
      ['tab', 'index'],
      ['onClick', '() => setX(1)']
    ]);
    expect(div.attributes[0]?.start).toBe(5);
    expect(elements[1]?.tag).toBe('br');
    expect(elements[1]?.attributes).toEqual([]);
  });

  it('when a quoted attribute contains an escaped quote, should end at the real quote', () => {
    // given: an attribute value with an escaped quote
    // when: the view is scanned
    // then: the whole value is kept and the next attribute is read
    const elements = scan(`<div title="a\\"b" id="next"></div>`);
    expect(elements[0]?.attributes.map((attribute) => [attribute.name, attribute.value])).toEqual([
      ['title', 'a\\"b'],
      ['id', 'next']
    ]);
  });

  it('when a braced attribute contains nested braces and strings, should keep one attribute', () => {
    // given: a JSX expression with a nested object and a brace inside a string
    // when: the view is scanned
    // then: the brace expression is one attribute value and the tag continues
    const elements = scan(
      `<button onClick={() => { const s = '}'; return { ok: true }; }} id="go">x</button>`
    );
    expect(elements[0]?.attributes.map((attribute) => attribute.name)).toEqual(['onClick', 'id']);
    expect(elements[0]?.attributes[0]?.value).toContain("const s = '}'");
    expect(elements[0]?.attributes[1]?.value).toBe('go');
  });

  it('when attributes use whitespace around equals and odd separators, should still parse', () => {
    // given: attributes with spaces around =, a bare slash, a stray quote and a broken value
    // when: the view is scanned
    // then: the valid attributes are read and malformed ones are skipped
    const spaced = scan(`<div a = "b" c= ></div>`);
    expect(spaced[0]?.attributes.map((attribute) => [attribute.name, attribute.value])).toEqual([
      ['a', 'b'],
      ['c', null]
    ]);
    const slash = scan(`<div / data-k="v"></div>`);
    expect(slash[0]?.attributes.map((attribute) => attribute.name)).toEqual(['data-k']);
    const stray = scan(`<div "x" id="y"></div>`);
    expect(stray[0]?.attributes.map((attribute) => [attribute.name, attribute.value])).toEqual([
      ['x', null],
      ['id', 'y']
    ]);
    const dangling = scan(`<div a=`);
    expect(dangling).toEqual([]);
  });

  it('when tags span multiple lines or use dotted and Vue marker names, should record lines', () => {
    // given: a multi-line view with a dotted component and Vue marker attributes
    // when: the view is scanned
    // then: each element reports its own starting line and lower-cased tag
    const view = ['<Foo.Bar', '  :class="on"', '  @click="go"', '/>', '<p>ok</p>'].join('\n');
    const elements = scan(view);
    expect(elements).toHaveLength(2);
    expect(elements[0]).toMatchObject({ tag: 'Foo.Bar', lowerTag: 'foo.bar', line: 1 });
    expect(elements[0]?.attributes.map((attribute) => attribute.name)).toEqual([
      ':class',
      '@click'
    ]);
    expect(elements[1]).toMatchObject({ tag: 'p', lowerTag: 'p', line: 5 });
  });

  it('when a tag is unterminated or malformed, should drop it without inventing attributes', () => {
    // given: EOF-truncated tag name, unterminated quote, unterminated brace and trailing space
    // when: each view is scanned
    // then: no element is produced
    expect(scan('<div')).toEqual([]);
    expect(scan('<div title="oops>')).toEqual([]);
    expect(scan('<div onClick={() => {')).toEqual([]);
    expect(scan('<div ')).toEqual([]);
    expect(scan('<div a="1" ')).toEqual([]);
  });

  it('when a view has closing tags, comments, doctype and non-tag text, should skip them', () => {
    // given: a view with closing tags, a comment body, doctype, stray angle brackets and a generic
    // when: it is scanned
    // then: only real opening tags (including a generic) are returned
    const view = '<!DOCTYPE html><!-- note --></div><3 <> < pcp <T>x</T><div>ok</div><';
    const elements = scan(view);
    expect(elements.map((element) => element.tag)).toEqual(['T', 'div']);
  });
});

describe('Scenario: behavior — attribute and class-span lookup', () => {
  it('when names differ in case, should find the attribute regardless of case', () => {
    // given: an element with a mixed-case attribute
    // when: attributeOf and hasAttributeOf query different spellings
    // then: lookups are case-insensitive and missing names return null/false
    const element = scan(`<div ClassName="p-4"></div>`)[0]!;
    expect(attributeOf(element, ['classname'])?.value).toBe('p-4');
    expect(attributeOf(element, ['id'])).toBeNull();
    expect(hasAttributeOf(element, ['CLASSNAME'])).toBe(true);
    expect(hasAttributeOf(element, ['id'])).toBe(false);
  });

  it('when class spans overlap an element, should return the first contained span', () => {
    // given: three spans, one before, one inside and one after a scanned element
    // when: classSpanOf is queried
    // then: the contained span wins and no overlap returns null
    const element = scan(`text <div id="x">a</div>`)[0]!;
    const spans: SourceSpan[] = [
      { text: 'before', start: 0 },
      { text: 'inside', start: element.start + 1 },
      { text: 'after', start: element.end + 1 }
    ];
    expect(classSpanOf(element, spans)).toEqual(spans[1]);
    expect(classSpanOf(element, [spans[0]!, spans[2]!])).toBeNull();
  });
});

describe('Scenario: behavior — rendered text guard', () => {
  it('when a element wraps static letters or numbers, should report rendered text', () => {
    // given: elements containing latin text, unicode text and digits
    // when: hasRenderedText is checked
    // then: all report true
    expect(hasRenderedText('<div>Hello</div>')).toBe(true);
    expect(hasRenderedText('<div>你好 42</div>')).toBe(true);
    expect(hasRenderedText('<div>Hi {name}</div>')).toBe(true);
    expect(hasRenderedText('<div><span>nested</span></div>')).toBe(true);
  });

  it('when content is only expressions, punctuation or self-closing, should report none', () => {
    // given: expression-only bodies, nested expressions, stray brace, punctuation and breaks
    // when: hasRenderedText is checked
    // then: all report false
    expect(hasRenderedText('<div>{title}</div>')).toBe(false);
    expect(hasRenderedText('<div>{a ? { b: 1 } : "x"}</div>')).toBe(false);
    expect(hasRenderedText('<div>{x}}</div>')).toBe(false);
    expect(hasRenderedText('<div>{unclosed</div>')).toBe(false);
    expect(hasRenderedText('<div>... ---</div>')).toBe(false);
    expect(hasRenderedText('<div />')).toBe(false);
    expect(hasRenderedText('<img src="x" />')).toBe(false);
  });

  it('when an opening tag has no closing tag or no elements exist, should report none', () => {
    // given: an unclosed opening tag and a view with no opening tags
    // when: hasRenderedText is checked
    // then: neither view is treated as rendered text
    expect(hasRenderedText('<div>hello')).toBe(false);
    expect(hasRenderedText('plain text only')).toBe(false);
    expect(hasRenderedText('')).toBe(false);
  });

  it('when a self-closing element precedes a text element, should report rendered text', () => {
    // given: an image followed by a paragraph with text
    // when: hasRenderedText is checked
    // then: the self-closing skip does not hide the later paragraph
    expect(hasRenderedText('<img src="x" /><p>hello</p>')).toBe(true);
  });
});
