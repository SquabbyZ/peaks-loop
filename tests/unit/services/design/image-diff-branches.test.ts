// tests/unit/services/design/image-diff-branches.test.ts
//
// Edge branches of the pixel fidelity diff: option validation for threshold,
// grid and fit; the close verdict band; a failed actual read; and the option
// refusal that returns before any file is read.
//
// Dimensions:
//   - behavior:    option refusals, verdict bands and successful comparisons
//   - integration: real PNG files written under a temporary project root
//   - a11y:        every refusal carries a stable DESIGN_DIFF_* code and a sentence

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { rgbPng } from '../../design/_png-bytes.js';
import { compareImages } from '../../../../src/services/design/image-diff.js';
import {
  IMAGE_DIFF_CODES,
  type DiffFit,
  type ImageDiffFailure,
  type ImageDiffInput
} from '../../../../src/services/design/image-diff-model.js';

declareDimensions(
  'tests/unit/services/design/image-diff-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the diff core returns measured data, not a rendered view' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-image-diff-branches-'));
  roots.push(root);
  return root;
}

function page(width: number, height: number, blackAt?: readonly [number, number]): Buffer {
  return rgbPng({
    width,
    height,
    pixel: (x, y) =>
      blackAt !== undefined && x === blackAt[0] && y === blackAt[1] ? [0, 0, 0] : [255, 255, 255]
  });
}

function writePng(root: string, name: string, bytes: Buffer): string {
  writeFileSync(join(root, name), bytes);
  return name;
}

function failureOf(input: ImageDiffInput): ImageDiffFailure {
  const result = compareImages(input);
  if (result.ok) throw new Error('expected the diff to be refused');
  return result;
}

describe('Scenario: behavior — option validation refuses bad values before reading files', () => {
  it('when the threshold is outside 0..1 or not finite, should refuse as usage', () => {
    // given: missing image paths and thresholds that are NaN, negative and above one
    // when: each comparison is requested
    // then: each refusal is the usage code naming the option contract
    for (const threshold of [Number.NaN, Number.POSITIVE_INFINITY, -0.1, 1.1]) {
      const failure = failureOf({
        projectRoot: 'unused-root',
        expected: 'missing-expected.png',
        actual: 'missing-actual.png',
        threshold
      });
      expect(failure.code).toBe(IMAGE_DIFF_CODES.usage);
      expect(failure.message).toContain('threshold must be 0..1');
    }
  });

  it('when the grid has fractional, zero or negative cells, should refuse as usage', () => {
    // given: grids with fractional columns, fractional rows, zero rows and zero columns
    // when: each comparison is requested
    // then: each refusal is the usage code naming the grid contract
    const badGrids = [
      { columns: 1.5, rows: 2 },
      { columns: 2, rows: 1.5 },
      { columns: 0, rows: 2 },
      { columns: 2, rows: 0 }
    ];
    for (const grid of badGrids) {
      const failure = failureOf({
        projectRoot: 'unused-root',
        expected: 'missing-expected.png',
        actual: 'missing-actual.png',
        grid
      });
      expect(failure.code).toBe(IMAGE_DIFF_CODES.usage);
      expect(failure.message).toContain('grid must be positive columns x rows');
    }
  });

  it('when the fit mode is not a declared value, should refuse as usage', () => {
    // given: a fit mode outside none, expected and actual
    // when: the comparison is requested
    // then: the refusal is the usage code naming the fit contract
    const failure = failureOf({
      projectRoot: 'unused-root',
      expected: 'missing-expected.png',
      actual: 'missing-actual.png',
      fit: 'sideways' as unknown as DiffFit
    });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.usage);
    expect(failure.message).toContain('fit must be none, expected or actual');
  });
});

describe('Scenario: behavior — verdict bands and file refusals', () => {
  it('when valid options and equal images are compared, should report identical', () => {
    // given: two identical 10x10 PNGs and boundary-valid options
    // when: the images are compared on a 1x1 grid with threshold 0.5
    // then: the comparison succeeds and reports identical
    const root = makeRoot();
    const bytes = page(10, 10);
    const expected = writePng(root, 'expected.png', bytes);
    const actual = writePng(root, 'actual.png', bytes);
    const result = compareImages({
      projectRoot: root,
      expected,
      actual,
      threshold: 0.5,
      grid: { columns: 1, rows: 1 },
      fit: 'none'
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.verdict).toBe('identical');
    expect(result.result.regions).toHaveLength(1);
  });

  it('when a tiny mismatch is below one percent, should report the close verdict', () => {
    // given: a 100x100 white page and one with a single black pixel
    // when: the images are compared
    // then: the mismatch percentage is below one and the verdict is close
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', page(100, 100));
    const actual = writePng(root, 'actual.png', page(100, 100, [10, 10]));
    const result = compareImages({ projectRoot: root, expected, actual });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result.diffPixels).toBeGreaterThan(0);
    expect(result.result.mismatchPct).toBeLessThan(1);
    expect(result.result.verdict).toBe('close');
  });

  it('when the actual file is missing, should refuse with the unreadable code', () => {
    // given: a valid expected PNG and a missing actual path
    // when: the images are compared
    // then: the refusal names the actual image as unreadable
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', page(10, 10));
    const failure = failureOf({ projectRoot: root, expected, actual: 'missing-actual.png' });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.unreadable);
    expect(failure.message).toContain('actual image');
    expect(failure.message).toContain('could not be read');
  });
});
