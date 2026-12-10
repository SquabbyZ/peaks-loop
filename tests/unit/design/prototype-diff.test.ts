// tests/unit/design/prototype-diff.test.ts
//
// The first-screen prototype diff: a measured mismatch with four artifacts, and
// the same-size refusal that never resizes silently.
//
// Dimensions covered:
//   - behavior:    the measured mismatch and the dimension refusal
//   - integration: four real artifacts written under the project
//   - a11y:        the refusal is a stable DESIGN_DIFF_* code with a sentence
//   - render:      omitted — the HTML report is written, not printed
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { rgbPng } from './_png-bytes.js';
import { IMAGE_DIFF_CODES } from '../../../src/services/design/image-diff-model.js';
import { runPrototypeDiff } from '../../../src/services/design/prototype/prototype-diff.js';

declareDimensions(
  'tests/unit/design/prototype-diff.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the reports are written as files; the core returns a value' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function project(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-prototype-diff-'));
  roots.push(created);
  return created;
}

function page(width: number, height: number, block: boolean): Buffer {
  return rgbPng({
    width,
    height,
    pixel: (x, y) => (block && x < 4 && y < 4 ? [0, 0, 0] : [255, 255, 255])
  });
}

describe('Scenario: behavior — measured mismatch and size refusal', () => {
  it('when two same-size PNGs differ by a block, should report a mismatch', async () => {
    // given: a white page and the same page with a four-pixel block
    // when: the prototype diff runs
    // then: the mismatch is positive and every artifact path is returned
    const root = project();
    writeFileSync(join(root, 'expected.png'), page(40, 20, false));
    writeFileSync(join(root, 'actual.png'), page(40, 20, true));
    const result = await runPrototypeDiff({
      projectRoot: root,
      expected: 'expected.png',
      actual: 'actual.png',
      outDir: 'diff',
      viewport: { width: 40, height: 20 }
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.mismatchPct).toBeGreaterThan(0);
      expect(result.diffPixels).toBeGreaterThan(0);
    }
  });

  it('when the two images differ in size, should refuse with the dimensions code', async () => {
    // given: a 40x20 expected image and a 41x20 actual image
    // when: the prototype diff runs
    // then: it refuses instead of resizing either image
    const root = project();
    writeFileSync(join(root, 'expected.png'), page(40, 20, false));
    writeFileSync(join(root, 'actual.png'), page(41, 20, false));
    const result = await runPrototypeDiff({
      projectRoot: root,
      expected: 'expected.png',
      actual: 'actual.png',
      outDir: 'diff',
      viewport: { width: 40, height: 20 }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(IMAGE_DIFF_CODES.dimensions);
  });
});

describe('Scenario: integration — the four artifacts on disk', () => {
  it('when a comparison completes, should write the diff image, both reports and the result JSON', async () => {
    // given: two same-size PNGs that differ
    // when: the prototype diff runs
    // then: each returned path names a real file under the project
    const root = project();
    writeFileSync(join(root, 'expected.png'), page(40, 20, false));
    writeFileSync(join(root, 'actual.png'), page(40, 20, true));
    const result = await runPrototypeDiff({
      projectRoot: root,
      expected: 'expected.png',
      actual: 'actual.png',
      outDir: 'diff',
      viewport: { width: 40, height: 20 }
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(existsSync(join(root, result.diffImage))).toBe(true);
    expect(existsSync(join(root, result.reportPath))).toBe(true);
    expect(existsSync(join(root, result.htmlReportPath))).toBe(true);
    expect(existsSync(join(root, result.resultPath))).toBe(true);
  });
});

describe('Scenario: a11y — the refusal names the reason', () => {
  it('when the size refusal is returned, should carry a sentence a reader can act on', async () => {
    // given: two images of different sizes
    // when: the prototype diff runs
    // then: the message names both sizes and the fit option
    const root = project();
    writeFileSync(join(root, 'expected.png'), page(40, 20, false));
    writeFileSync(join(root, 'actual.png'), page(41, 20, false));
    const result = await runPrototypeDiff({
      projectRoot: root,
      expected: 'expected.png',
      actual: 'actual.png',
      outDir: 'diff',
      viewport: { width: 40, height: 20 }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(IMAGE_DIFF_CODES.dimensions);
      expect(result.message).toContain('40x20');
      expect(result.message).toContain('41x20');
    }
  });
});
