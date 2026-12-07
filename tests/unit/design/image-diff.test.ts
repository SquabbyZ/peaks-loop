// tests/unit/design/image-diff.test.ts
//
// The measured pixel diff: identical pages, a moved block, the dimension/fit
// contract, grid hotspot localisation, and every named refusal.
//
// Dimensions covered:
//   - behavior:    identical, moved block, verdict bands, grid region math
//   - integration: real PNG files on disk, the nearest-neighbour fit resize
//   - a11y:        every refusal is a stable DESIGN_DIFF_* code with a sentence
//   - render:      omitted — the core returns a measured result, not a view
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { rgbPng } from './_png-bytes.js';
import {
  compareImages,
  inspectPngImage,
  readPng
} from '../../../src/services/design/image-diff.js';
import { IMAGE_DIFF_CODES } from '../../../src/services/design/image-diff-model.js';

declareDimensions(
  'tests/unit/design/image-diff.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the core returns a measured result, not a rendered view' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-image-diff-'));
  roots.push(root);
  return root;
}

type Block = { x: number; y: number; w: number; h: number };

/** A white 400x200 page with one solid black block; `block = null` is all white. */
function page(block: Block | null, width = 400, height = 200): Buffer {
  return rgbPng({
    width,
    height,
    pixel: (x, y) => {
      const inside =
        block !== null &&
        x >= block.x &&
        x < block.x + block.w &&
        y >= block.y &&
        y < block.y + block.h;
      return inside ? [0, 0, 0] : [255, 255, 255];
    }
  });
}

function solid(width: number, height: number, value: number): Buffer {
  return rgbPng({ width, height, pixel: () => [value, value, value] });
}

function write(root: string, name: string, bytes: Buffer): string {
  writeFileSync(join(root, name), bytes);
  return name;
}

describe('Scenario: behavior — identical and moved pages', () => {
  it('when the two pages are byte-identical, should report zero and the identical band', () => {
    // given: one page and a second copy of it
    // when: the images are compared
    // then: no pixel differs and the verdict is identical
    const root = makeRoot();
    const expected = write(root, 'expected.png', page({ x: 20, y: 40, w: 40, h: 40 }));
    const actual = write(root, 'actual.png', page({ x: 20, y: 40, w: 40, h: 40 }));
    const result = compareImages({ projectRoot: root, expected, actual });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.diffPixels).toBe(0);
    expect(result.result.mismatchPct).toBe(0);
    expect(result.result.verdict).toBe('identical');
    expect(result.result.topRegions).toEqual([]);
  });

  it('when a 40x40 block moves two cells, should count 3200 pixels and localise both cells', () => {
    // given: a block inside cell (0,0) on one page and cell (1,0) on the other
    // when: the images are compared on the default 8x4 grid
    // then: 4.00% differs and the two hottest cells each hold one block
    const root = makeRoot();
    const expected = write(root, 'expected.png', page({ x: 0, y: 0, w: 40, h: 40 }));
    const actual = write(root, 'actual.png', page({ x: 50, y: 0, w: 40, h: 40 }));
    const result = compareImages({ projectRoot: root, expected, actual });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.diffPixels).toBe(3200);
    expect(result.result.totalPixels).toBe(80000);
    expect(result.result.mismatchPct).toBe(4);
    expect(result.result.verdict).toBe('divergent');
    expect(result.result.topRegions).toHaveLength(2);
    expect(result.result.topRegions.map((region) => region.x)).toEqual([0, 50]);
    expect(result.result.topRegions.map((region) => region.diffPixels)).toEqual([1600, 1600]);
    const total = result.result.regions.reduce((sum, region) => sum + region.diffPixels, 0);
    expect(total).toBe(3200);
  });
});

describe('Scenario: integration — files on disk and the fit resize', () => {
  it('when one page is a different size and fit is none, should refuse with the dimensions code', () => {
    // given: a 400x200 expected page and a 200x100 actual page
    // when: the images are compared without a fit mode
    // then: the refusal names both sizes and the dimensions code
    const root = makeRoot();
    const expected = write(root, 'expected.png', page(null));
    const actual = write(root, 'actual.png', solid(200, 100, 255));
    const result = compareImages({ projectRoot: root, expected, actual, fit: 'none' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(IMAGE_DIFF_CODES.dimensions);
      expect(result.message).toContain('400x200');
      expect(result.message).toContain('200x100');
    }
  });

  it('when fit is expected, should resize the actual page and record the fit', () => {
    // given: a 10x5 expected page and a same-colour 20x10 actual page
    // when: the images are compared with fit expected
    // then: the result is the expected size, the fit is recorded, and nothing differs
    const root = makeRoot();
    const expected = write(root, 'expected.png', solid(10, 5, 40));
    const actual = write(root, 'actual.png', solid(20, 10, 40));
    const result = compareImages({ projectRoot: root, expected, actual, fit: 'expected' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.width).toBe(10);
    expect(result.result.height).toBe(5);
    expect(result.result.fit).toBe('expected');
    expect(result.result.diffPixels).toBe(0);
    expect(result.actual.width).toBe(10);
    expect(result.actual.height).toBe(5);
  });

  it('when fit is actual, should resize the expected page to the actual size', () => {
    // given: a 10x5 expected page and a 20x10 actual page
    // when: the images are compared with fit actual
    // then: the comparison size is the actual size and the fit is recorded
    const root = makeRoot();
    const expected = write(root, 'expected.png', solid(10, 5, 40));
    const actual = write(root, 'actual.png', solid(20, 10, 40));
    const result = compareImages({ projectRoot: root, expected, actual, fit: 'actual' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.width).toBe(20);
    expect(result.result.height).toBe(10);
    expect(result.result.fit).toBe('actual');
  });

  it('when a grid is configured, should measure every cell at the requested size', () => {
    // given: a 40x20 page whose only block sits in grid cell (1,0)
    // when: the images are compared on a 4x2 grid
    // then: eight cells are measured and the block lands in the expected cell
    const root = makeRoot();
    const expected = write(root, 'expected.png', page({ x: 11, y: 1, w: 4, h: 4 }, 40, 20));
    const actual = write(root, 'actual.png', page(null, 40, 20));
    const result = compareImages({
      projectRoot: root,
      expected,
      actual,
      grid: { columns: 4, rows: 2 }
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.regions).toHaveLength(8);
    expect(result.result.regions[0]).toMatchObject({ x: 0, y: 0, w: 10, h: 10 });
    expect(result.result.regions[7]).toMatchObject({ x: 30, y: 10, w: 10, h: 10 });
    expect(result.result.regions[1]?.diffPixels).toBe(16);
    expect(result.result.topRegions[0]).toMatchObject({ x: 10, y: 0, diffPixels: 16 });
  });

  it('when the design PNG is inspected, should report its exact dimensions', () => {
    // given: a 12x7 PNG on disk
    // when: the image is inspected without comparing it
    // then: the measured width and height are returned
    const root = makeRoot();
    const expected = write(root, 'expected.png', solid(12, 7, 30));
    expect(inspectPngImage(root, expected)).toEqual({ ok: true, width: 12, height: 7 });
    const read = readPng(root, expected, 'expected');
    expect(read.ok).toBe(true);
  });
});

describe('Scenario: a11y — every refusal is a sentence and a stable code', () => {
  it('when the expected path is missing, should refuse with the unreadable code', () => {
    // given: a missing expected file and a real actual page
    // when: the images are compared
    // then: the refusal is the unreadable code, not a throw
    const root = makeRoot();
    const actual = write(root, 'actual.png', page(null));
    const result = compareImages({ projectRoot: root, expected: 'missing.png', actual });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(IMAGE_DIFF_CODES.unreadable);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it('when the expected file is a JPEG, should name the format and refuse', () => {
    // given: JPEG magic bytes saved with a .png name
    // when: the images are compared
    // then: the format code names JPEG
    const root = makeRoot();
    const expected = write(
      root,
      'expected.png',
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
    );
    const actual = write(root, 'actual.png', page(null));
    const result = compareImages({ projectRoot: root, expected, actual });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe(IMAGE_DIFF_CODES.format);
      expect(result.message).toContain('JPEG');
      expect(result.message).toContain('not a PNG');
    }
  });

  it('when the PNG is corrupt, should refuse with the decode code', () => {
    // given: an eight-byte PNG signature followed by garbage
    // when: the images are compared
    // then: the refusal is the decode code
    const root = makeRoot();
    const corrupt = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      Buffer.from('broken', 'ascii')
    ]);
    const expected = write(root, 'expected.png', corrupt);
    const actual = write(root, 'actual.png', page(null));
    const result = compareImages({ projectRoot: root, expected, actual });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(IMAGE_DIFF_CODES.decode);
  });

  it('when a path escapes the project, should refuse with the unreadable code', () => {
    // given: an expected path outside the project root
    // when: the images are compared
    // then: the refusal is the unreadable code
    const root = makeRoot();
    const actual = write(root, 'actual.png', page(null));
    const result = compareImages({ projectRoot: root, expected: '../expected.png', actual });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(IMAGE_DIFF_CODES.unreadable);
  });
});
