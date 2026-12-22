// tests/unit/services/design/layout-preview-read.test.ts
//
// Branch coverage for the preview HTML reader: body/style parsing, box and
// padding refusals, comment and void-tag walking, unbalanced markup, attribute
// fallbacks, subtree text composition and the text cap.
//
// Dimensions:
//   - behavior:    parsed geometry, entity decoding and refusal reasons
//   - render:      the element geometry shape callers receive
//   - integration: OMITTED — readPreviewGeometry is a pure function of its html string
//   - a11y:        OMITTED — no human-facing text surface

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { readPreviewGeometry } from '../../../../src/services/design/layout/layout-preview-read.js';

declareDimensions(
  'tests/unit/services/design/layout-preview-read.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the reader is a pure function of its html string' },
    { dim: 'a11y', reason: 'the reader returns structured geometry and reasons' }
  ]
);

const VIEWPORT = { width: 390, height: 844 };
const BODY_STYLE = 'left:0px;top:0px;width:390px;height:844px;padding:0px 0px 0px 0px';
const ELEMENT_STYLE = 'left:10px;top:20px;width:100px;height:50px;padding:4px 8px 4px 8px';
const SMALL_STYLE = 'left:1px;top:2px;width:30px;height:10px;padding:0px 0px 0px 0px';

function page(style: string, content = '', role?: string): string {
  const roleAttr = role === undefined ? '' : ` role="${role}"`;
  return `<!doctype html><html><head></head><body${roleAttr} style="${style}">${content}</body></html>`;
}

describe('(behavior) measured preview geometry', () => {
  it('when a preview carries elements, comments and a void tag, should measure boxes and texts', () => {
    // given: a body with an explicit role, a flex card, a comment and an img
    // when: the preview is read
    // then: document order, boxes, padding, roles, display and decoded text are returned
    const content = [
      '<!-- hidden comment -->',
      `<div role="card" style="${ELEMENT_STYLE};display:flex">Tom &amp; &lt;Jerry&gt;</div>`,
      '<img role="img" style="left:0px;top:0px;width:20px;height:10px;padding:0px 0px 0px 0px">'
    ].join('');
    const read = readPreviewGeometry(
      page(`${BODY_STYLE};noColon;:bad`, content, 'document'),
      '/x',
      VIEWPORT
    );
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.route).toBe('/x');
      expect(read.geometry.viewport).toEqual(VIEWPORT);
      const elements = read.geometry.elements;
      expect(elements.map((element) => element.tag)).toEqual(['html', 'body', 'div', 'img']);
      expect(elements.map((element) => element.parent)).toEqual([-1, 0, 1, 1]);
      expect(elements[1]).toMatchObject({
        ariaRole: 'document',
        display: 'block',
        ownText: '',
        text: 'Tom & <Jerry>'
      });
      expect(elements[2]).toMatchObject({
        ariaRole: 'card',
        display: 'flex',
        ownText: 'Tom & <Jerry>',
        text: 'Tom & <Jerry>',
        box: { left: 10, top: 20, right: 110, bottom: 70 },
        padding: { top: 4, right: 8, bottom: 4, left: 8 }
      });
      expect(elements[3]).toMatchObject({
        ariaRole: 'img',
        display: 'block',
        box: { left: 0, top: 0, right: 20, bottom: 10 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 }
      });
    }
  });

  it('when the body has no role attribute, should read a null role and default display', () => {
    // given: a preview whose body omits role
    // when: the preview is read
    // then: the synthetic body element has a null ariaRole
    const read = readPreviewGeometry(page(BODY_STYLE, 'hello'), '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.elements[1]?.ariaRole).toBeNull();
      expect(read.geometry.elements[1]?.ownText).toBe('hello');
    }
  });

  it('when the body opening tag is the whole document end, should return html and body only', () => {
    // given: a preview that ends right after the body opening tag
    // when: the preview is read
    // then: the synthetic body is measured and no children exist
    const html = `<!doctype html><html><body role="document" style="${BODY_STYLE}">`;
    const read = readPreviewGeometry(html, '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.elements).toHaveLength(2);
      expect(read.geometry.elements[1]?.box).toEqual({
        left: 0,
        top: 0,
        right: 390,
        bottom: 844
      });
    }
  });

  it('when an element omits its role and declares a display, should fall back to null role and keep display', () => {
    // given: an uppercase section tag with display inline and no role
    // when: the preview is read
    // then: the tag is lowercased, role is null and display is inline
    const content = `<SECTION style="${SMALL_STYLE};display:inline">note</SECTION>`;
    const read = readPreviewGeometry(page(BODY_STYLE, content), '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      const element = read.geometry.elements[2];
      expect(element).toMatchObject({ tag: 'section', ariaRole: null, display: 'inline' });
    }
  });

  it('when elements are nested with long text, should compose subtree text and cap it', () => {
    // given: a parent with a child span and a second paragraph over the cap
    // when: the preview is read
    // then: own and subtree texts compose and the long text stops at 200 characters
    const content = [
      `<p style="${SMALL_STYLE}">alpha <span style="${SMALL_STYLE};display:inline">beta</span></p>`,
      `<p style="${SMALL_STYLE}">${'x'.repeat(250)}</p>`
    ].join('');
    const read = readPreviewGeometry(page(BODY_STYLE, content), '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      const elements = read.geometry.elements;
      expect(elements[2]).toMatchObject({ tag: 'p', ownText: 'alpha', text: 'alpha beta' });
      expect(elements[3]).toMatchObject({ tag: 'span', ownText: 'beta', text: 'beta' });
      expect(elements[4]?.ownText).toHaveLength(250);
      expect(elements[4]?.text).toHaveLength(200);
      expect(elements[4]?.text).toBe('x'.repeat(200));
    }
  });

  it('when a comment is never closed, should skip the rest of the body text', () => {
    // given: body content holding an unterminated comment
    // when: the preview is read
    // then: the comment skips to the end and the body is still measured
    const read = readPreviewGeometry(page(BODY_STYLE, 'before<!-- never closed'), '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.geometry.elements[1]?.ownText).toBe('before');
  });

  it('when the body holds only plain text with no closing tag, should finish at the end of input', () => {
    // given: html whose body opens and holds text with no further markup
    // when: the preview is read
    // then: the trailing text is measured and the body is returned
    const html = `<!doctype html><html><body role="document" style="${BODY_STYLE}">plain text`;
    const read = readPreviewGeometry(html, '/', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.elements).toHaveLength(2);
      expect(read.geometry.elements[1]?.ownText).toBe('plain text');
    }
  });
});

describe('(behavior) body refusals', () => {
  it('when the preview has no body tag, should refuse it', () => {
    // given: html with no body element
    // when: the preview is read
    // then: the body refusal reason is returned
    expect(readPreviewGeometry('<html><div>no body</div></html>', '/', VIEWPORT)).toEqual({
      ok: false,
      reason: 'the preview body carries no usable box'
    });
  });

  it('when the body lacks one required style field, should refuse it', () => {
    // given: body styles each missing left, top, width, height or padding
    // when: each preview is read
    // then: every one returns the body box reason
    const styles = [
      'top:0px;width:390px;height:844px;padding:0px 0px 0px 0px',
      'left:0px;width:390px;height:844px;padding:0px 0px 0px 0px',
      'left:0px;top:0px;height:844px;padding:0px 0px 0px 0px',
      'left:0px;top:0px;width:390px;padding:0px 0px 0px 0px',
      'left:0px;top:0px;width:390px;height:844px'
    ];
    for (const style of styles) {
      expect(readPreviewGeometry(page(style), '/', VIEWPORT)).toEqual({
        ok: false,
        reason: 'the preview body carries no usable box'
      });
    }
    const noStyle = '<!doctype html><html><body role="document">x</body></html>';
    expect(readPreviewGeometry(noStyle, '/', VIEWPORT).ok).toBe(false);
  });

  it('when the body carries invalid pixel or padding values, should refuse it', () => {
    // given: body styles with a bad unit, non-finite number, short padding list and non-px padding
    // when: each preview is read
    // then: every one returns the body box reason
    const styles = [
      'left:10;top:0px;width:390px;height:844px;padding:0px 0px 0px 0px',
      'left:0px;top:0px;width:nanpx;height:844px;padding:0px 0px 0px 0px',
      'left:0px;top:0px;width:390px;height:844px;padding:0px 0px 0px',
      'left:0px;top:0px;width:390px;height:844px;padding:0px 0px 0px auto'
    ];
    for (const style of styles) {
      expect(readPreviewGeometry(page(style), '/', VIEWPORT)).toEqual({
        ok: false,
        reason: 'the preview body carries no usable box'
      });
    }
  });
});

describe('(behavior) element and markup refusals', () => {
  it('when an element carries no usable box, should refuse with the element reason', () => {
    // given: elements each missing a style attribute or one required field
    // when: each preview is read
    // then: every one returns the element box reason
    const contents = [
      '<div>x</div>',
      `<div style="top:0px;width:10px;height:10px;padding:0px 0px 0px 0px">x</div>`,
      `<div style="left:0px;width:10px;height:10px;padding:0px 0px 0px 0px">x</div>`,
      `<div style="left:0px;top:0px;height:10px;padding:0px 0px 0px 0px">x</div>`,
      `<div style="left:0px;top:0px;width:10px;padding:0px 0px 0px 0px">x</div>`,
      `<div style="left:0px;top:0px;width:10px;height:10px">x</div>`
    ];
    for (const content of contents) {
      expect(readPreviewGeometry(page(BODY_STYLE, content), '/', VIEWPORT)).toEqual({
        ok: false,
        reason: 'preview element div carries no usable box'
      });
    }
  });

  it('when the body markup is unbalanced or malformed, should refuse it', () => {
    // given: markup with an unclosed element, a mismatched close, a bad tag and an unterminated open tag
    // when: each preview is read
    // then: every one returns the balanced-body reason
    const contents = [
      `<div style="${SMALL_STYLE}">unclosed`,
      `<div style="${SMALL_STYLE}"></span>`,
      '<1bad>',
      `</>`,
      `<div style="${SMALL_STYLE}"`
    ];
    for (const content of contents) {
      expect(readPreviewGeometry(page(BODY_STYLE, content), '/', VIEWPORT)).toEqual({
        ok: false,
        reason: 'the preview body is not balanced'
      });
    }
    const truncated = `<body style="${BODY_STYLE}"><div style="${SMALL_STYLE}"`;
    expect(readPreviewGeometry(truncated, '/', VIEWPORT)).toEqual({
      ok: false,
      reason: 'the preview body is not balanced'
    });
  });
});

describe('(render) geometry shape', () => {
  it('when a preview is measured, should return all elements with painted false and relative boxes', () => {
    // given: a body and one child offset inside it
    // when: the preview is read
    // then: the child box is absolute in viewport coordinates and painted is false
    const content = `<div role="card" style="${ELEMENT_STYLE}">Card</div>`;
    const read = readPreviewGeometry(page(BODY_STYLE, content), '/demo', VIEWPORT);
    expect(read.ok).toBe(true);
    if (read.ok) {
      for (const element of read.geometry.elements) expect(element.painted).toBe(false);
      expect(read.geometry.elements[2]?.box.right).toBe(110);
      expect(read.geometry.elements[2]?.box.bottom).toBe(70);
    }
  });
});
