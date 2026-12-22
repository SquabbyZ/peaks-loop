// tests/unit/services/design/layout-preview-read-edge-cases.test.ts
//
// Additional edge behaviour for the preview HTML reader: case-sensitive body
// matching, duplicate attribute resolution, whitespace-sensitive padding and
// trailing markup after the closing body tag.
//
// Dimensions covered: behavior, integration.
// Dimensions omitted:
//   - render: the measured geometry shape is pinned by layout-preview-read.test.ts
//   - a11y: the reader returns structured reasons, not user-facing text

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { readPreviewGeometry } from '../../../../src/services/design/layout/layout-preview-read.js';

declareDimensions(
  'tests/unit/services/design/layout-preview-read-edge-cases.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the geometry shape is already pinned by layout-preview-read.test.ts'
    },
    { dim: 'a11y', reason: 'the reader returns structured geometry and refusal reasons' }
  ]
);

const VIEWPORT = { width: 390, height: 844 };
const BODY_STYLE = 'left:0px;top:0px;width:390px;height:844px;padding:0px 0px 0px 0px';
const SMALL_STYLE = 'left:1px;top:2px;width:30px;height:10px;padding:0px 0px 0px 0px';

describe('(behavior) body and attribute edge cases', () => {
  it('when the body tag is uppercase, should refuse the preview as having no usable body', () => {
    // given: an uppercase BODY tag that the lowercase body scan does not match
    // when: when the body tag is uppercase
    // then: the result should refuse the preview as having no usable body
    const html = `<!doctype html><HTML><BODY style="${BODY_STYLE}"></BODY></HTML>`;

    expect(readPreviewGeometry(html, '/', VIEWPORT)).toEqual({
      ok: false,
      reason: 'the preview body carries no usable box'
    });
  });

  it('when an attribute is repeated, should keep the last declared value', () => {
    // given: a body and a child that declare role and style twice
    // when: when an attribute is repeated
    // then: the result should keep the last declared value
    const html =
      `<!doctype html><html><body role="first" role="document" style="${BODY_STYLE}">` +
      `<div role="wrong" role="card" style="${SMALL_STYLE};display:flex;display:inline">x</div>` +
      `</body></html>`;

    const read = readPreviewGeometry(html, '/', VIEWPORT);

    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.elements[1]?.ariaRole).toBe('document');
      expect(read.geometry.elements[2]).toMatchObject({
        ariaRole: 'card',
        display: 'inline'
      });
    }
  });

  it('when padding contains an empty side from repeated spaces, should refuse the element box', () => {
    // given: an element whose padding splits into five parts because of a double space
    // when: when padding contains an empty side from repeated spaces
    // then: the result should refuse the element box
    const html =
      `<!doctype html><html><body style="${BODY_STYLE}">` +
      '<div style="left:0px;top:0px;width:10px;height:10px;padding:0px  0px 0px 0px">x</div>' +
      '</body></html>';

    expect(readPreviewGeometry(html, '/', VIEWPORT)).toEqual({
      ok: false,
      reason: 'preview element div carries no usable box'
    });
  });
});

describe('(integration) document scanning boundaries', () => {
  it('when markup follows the closing body tag, should stop measuring at the body close', () => {
    // given: a closed body followed by another element outside the body
    // when: when markup follows the closing body tag
    // then: the result should stop measuring at the body close
    const html =
      `<!doctype html><html><body style="${BODY_STYLE}">` +
      `<div style="${SMALL_STYLE}">inside</div></body>` +
      `<div style="${SMALL_STYLE}">outside</div></html>`;

    const read = readPreviewGeometry(html, '/', VIEWPORT);

    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.geometry.elements.map((element) => element.tag)).toEqual(['html', 'body', 'div']);
      expect(read.geometry.elements[2]?.ownText).toBe('inside');
    }
  });
});
