// tests/unit/design/critique-visual.test.ts
//
// The before/after visual comparison: both-or-neither validation through the
// shared screenshot inventory, base64 embedding inside the self-contained HTML,
// and a named note instead of a failure when the pair exceeds the embed cap.
//
// Dimensions covered:
//   - behavior:    both-or-neither, inventory refusals, the embed cap note
//   - integration: real PNG files on disk and a real data URI
//   - render:      the HTML embed and the Markdown path listing
//   - a11y:        every refusal carries a stable DESIGN_CRITIQUE_IMAGE_ code
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  nonFrontendRoot,
  reviewDocument,
  reviewImage,
  writeReview,
  writeScreenshot
} from './_critique-fixture.js';
import {
  resolveVisualPair,
  VISUAL_EMBED_CAP_BYTES
} from '../../../src/services/design/critique-visual.js';
import { renderCritiqueHtml } from '../../../src/services/design/screenshot-critique-html.js';
import { renderCritiqueReport } from '../../../src/services/design/screenshot-critique-report.js';
import {
  buildDesignCritique,
  SCREENSHOT_CRITIQUE_CODES
} from '../../../src/services/design/screenshot-critique.js';

declareDimensions('tests/unit/design/critique-visual.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = nonFrontendRoot();
  roots.push(root);
  return root;
}

const FIXED_NOW = (): Date => new Date('2026-12-06T00:00:00Z');

function builtWithVisual(root: string) {
  const rel = writeScreenshot(root, 'a.png');
  const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
  const built = buildDesignCritique({ projectRoot: root, screenshots: [rel], review });
  if (!built.ok) throw new Error(`expected an ok build, got ${built.failure.code}`);
  return built;
}

describe('Scenario: behavior — the pair is both or neither', () => {
  it('when only --before is supplied, should block with the pair code', () => {
    // given: a before image and no after image
    // when: the visual pair is resolved
    // then: the failure names the missing half
    const root = makeRoot();
    const before = writeScreenshot(root, 'before.png');
    const result = resolveVisualPair(root, { before });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.imagePair);
  });

  it('when neither image is supplied, should return no visual without failing', () => {
    // given: no before and no after
    // when: the visual pair is resolved
    // then: the result is ok with a null visual
    const root = makeRoot();
    const result = resolveVisualPair(root, {});
    expect(result).toEqual({ ok: true, visual: null });
  });

  it('when the pair exceeds the embed cap, should keep paths and name the cap', () => {
    // given: two tiny images and a cap smaller than either
    // when: the visual pair is resolved
    // then: neither image is embedded and the note names the cap
    const root = makeRoot();
    const before = writeScreenshot(root, 'before.png');
    const after = writeScreenshot(root, 'after.png');
    const result = resolveVisualPair(root, { before, after, capBytes: 10 });
    expect(result.ok).toBe(true);
    if (!result.ok || result.visual === null) return;
    expect(result.visual.embedded).toBe(false);
    expect(result.visual.before.dataUri).toBeNull();
    expect(result.visual.note).toContain('10-byte embed cap');
  });

  it('when the pair fits, should embed both as PNG data URIs', () => {
    // given: two tiny images and the default cap
    // when: the visual pair is resolved
    // then: both carry a base64 PNG data URI
    const root = makeRoot();
    const before = writeScreenshot(root, 'before.png');
    const after = writeScreenshot(root, 'after.png');
    const result = resolveVisualPair(root, { before, after });
    expect(result.ok).toBe(true);
    if (!result.ok || result.visual === null) return;
    expect(VISUAL_EMBED_CAP_BYTES).toBe(6 * 1024 * 1024);
    expect(result.visual.embedded).toBe(true);
    expect(result.visual.note).toBeNull();
    expect(result.visual.before.dataUri).toMatch(/^data:image\/png;base64,/);
    expect(result.visual.after.dataUri).toMatch(/^data:image\/png;base64,/);
  });
});

describe('Scenario: integration — the shared screenshot inventory validates the pair', () => {
  it('when both images exist, should carry their measured digest and dimensions', () => {
    // given: a 7x5 before and a 4x3 after
    // when: the visual pair is resolved
    // then: each image carries the measured width, height and bytes
    const root = makeRoot();
    const before = writeScreenshot(root, 'before.png', 7, 5);
    const after = writeScreenshot(root, 'after.png', 4, 3);
    const result = resolveVisualPair(root, { before, after });
    expect(result.ok).toBe(true);
    if (!result.ok || result.visual === null) return;
    expect(result.visual.before.width).toBe(7);
    expect(result.visual.before.height).toBe(5);
    expect(result.visual.after.width).toBe(4);
    expect(result.visual.after.height).toBe(3);
    expect(result.visual.before.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('when the before path escapes the project, should block with the unsafe code', () => {
    // given: a before path outside the project root
    // when: the visual pair is resolved
    // then: the failure is the image-unsafe code
    const root = makeRoot();
    const after = writeScreenshot(root, 'after.png');
    const result = resolveVisualPair(root, { before: '../before.png', after });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.imageUnsafe);
  });

  it('when an extension is unsupported, should block with the unsupported code', () => {
    // given: a .gif before image
    // when: the visual pair is resolved
    // then: the failure is the image-unsupported code
    const root = makeRoot();
    writeFileSync(join(root, 'screens', 'before.gif'), Buffer.from('GIF89a', 'ascii'));
    const after = writeScreenshot(root, 'after.png');
    const result = resolveVisualPair(root, { before: 'screens/before.gif', after });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.imageUnsupported);
    }
  });
});

describe('Scenario: render — the HTML embeds the pair above the scorecard', () => {
  it('when a visual is present, should embed both images side by side', () => {
    // given: a built critique and a resolved before/after pair
    // when: the self-contained HTML renders
    // then: both captions and data URIs appear and no external URL is used
    const root = makeRoot();
    const built = builtWithVisual(root);
    const before = writeScreenshot(root, 'before.png');
    const after = writeScreenshot(root, 'after.png');
    const pair = resolveVisualPair(root, { before, after });
    if (!pair.ok || pair.visual === null) throw new Error('expected an embedded pair');
    const html = renderCritiqueHtml({ ...built, visual: pair.visual }, FIXED_NOW());
    expect(html).toContain('Before / after visual');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('Before: screens/before.png');
    expect(html).toContain('After: screens/after.png');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });

  it('when a visual is present, should list both paths in the Markdown report', () => {
    // given: a built critique and a resolved before/after pair
    // when: the Markdown report renders
    // then: the visual section names both paths and their bytes
    const root = makeRoot();
    const built = builtWithVisual(root);
    const before = writeScreenshot(root, 'before.png');
    const after = writeScreenshot(root, 'after.png');
    const pair = resolveVisualPair(root, { before, after });
    if (!pair.ok || pair.visual === null) throw new Error('expected an embedded pair');
    const report = renderCritiqueReport({ ...built, visual: pair.visual }, FIXED_NOW());
    expect(report).toContain('## Visual comparison');
    expect(report).toContain('- Before: screens/before.png (sha256 ');
    expect(report).toContain('- After: screens/after.png (sha256 ');
  });

  it('when no visual is present, should keep the Markdown report unchanged', () => {
    // given: a built critique with no before/after
    // when: the Markdown report renders
    // then: no visual section is emitted
    const root = makeRoot();
    const built = builtWithVisual(root);
    const report = renderCritiqueReport({ ...built, visual: null }, FIXED_NOW());
    expect(report).not.toContain('## Visual comparison');
  });
});

describe('Scenario: a11y — every refusal is a sentence and a stable code', () => {
  it('when the after image is unreadable, should return the unreadable image code', () => {
    // given: a missing after image beside a real before image
    // when: the visual pair is resolved
    // then: the failure names the unreadable code and a sentence
    const root = makeRoot();
    const before = writeScreenshot(root, 'before.png');
    const result = resolveVisualPair(root, { before, after: 'screens/missing.png' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe(SCREENSHOT_CRITIQUE_CODES.imageUnreadable);
      expect(result.failure.message.length).toBeGreaterThan(0);
    }
  });
});
