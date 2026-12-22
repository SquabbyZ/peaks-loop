// tests/unit/services/design/image-diff-error-paths.test.ts
//
// Failure injection for the pixel diff's encoder and comparator seams: an
// encoding failure during a fit resize or diff output returns a named decode
// refusal, and a comparator throw is caught with either an Error message or a
// stringified value.
//
// Dimensions:
//   - behavior:    encoder and comparator failures become values, not throws
//   - integration: real PNG decoding from temporary files
//   - a11y:        every refusal keeps a stable code and readable sentence
//   - render:      omitted — the diff core returns data, not a view

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { rgbPng } from '../../design/_png-bytes.js';
import { compareImages } from '../../../../src/services/design/image-diff.js';
import { IMAGE_DIFF_CODES } from '../../../../src/services/design/image-diff-model.js';

const state = vi.hoisted(() => ({ throwValue: null as unknown }));

vi.mock('pixelmatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixelmatch')>();
  return {
    default: (...args: Parameters<typeof actual.default>) => {
      if (state.throwValue !== null) throw state.throwValue;
      return actual.default(...args);
    }
  };
});

declareDimensions(
  'tests/unit/services/design/image-diff-error-paths.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the diff core returns measured data, not a rendered view' }]
);

const roots: string[] = [];
afterEach(() => {
  state.throwValue = null;
  vi.restoreAllMocks();
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-image-diff-errors-'));
  roots.push(root);
  return root;
}

function solidPng(width: number, height: number, shade: number): Buffer {
  return rgbPng({ width, height, pixel: () => [shade, shade, shade] });
}

function writePng(root: string, name: string, bytes: Buffer): string {
  writeFileSync(join(root, name), bytes);
  return name;
}

function failureOf(input: Parameters<typeof compareImages>[0]) {
  const result = compareImages(input);
  if (result.ok) throw new Error('expected the diff to be refused');
  return result;
}

describe('Scenario: behavior — encoder failures surface as decode refusals', () => {
  it('when the diff image cannot be encoded, should return the decode refusal', () => {
    // given: two identical PNGs and a PNG writer that throws
    // when: the images are compared
    // then: the encoded failure is returned instead of throwing
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', solidPng(10, 10, 40));
    const actual = writePng(root, 'actual.png', solidPng(10, 10, 40));
    vi.spyOn(PNG.sync, 'write').mockImplementation(() => {
      throw new Error('write blocked');
    });
    const failure = failureOf({ projectRoot: root, expected, actual });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.decode);
    expect(failure.message).toContain('could not be encoded as a PNG');
  });

  it('when fit=expected resize encoding fails, should return the resize refusal', () => {
    // given: a small expected PNG and a larger actual PNG with a throwing writer
    // when: the images are compared with fit expected
    // then: the resize path returns its encode failure as a value
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', solidPng(10, 5, 40));
    const actual = writePng(root, 'actual.png', solidPng(20, 10, 40));
    vi.spyOn(PNG.sync, 'write').mockImplementation(() => {
      throw new Error('write blocked');
    });
    const failure = failureOf({ projectRoot: root, expected, actual, fit: 'expected' });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.decode);
    expect(failure.message).toContain('could not be encoded as a PNG');
  });

  it('when fit=actual resize encoding fails, should return the resize refusal', () => {
    // given: a small expected PNG and a larger actual PNG with a throwing writer
    // when: the images are compared with fit actual
    // then: the resize path returns its encode failure as a value
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', solidPng(10, 5, 40));
    const actual = writePng(root, 'actual.png', solidPng(20, 10, 40));
    vi.spyOn(PNG.sync, 'write').mockImplementation(() => {
      throw new Error('write blocked');
    });
    const failure = failureOf({ projectRoot: root, expected, actual, fit: 'actual' });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.decode);
    expect(failure.message).toContain('could not be encoded as a PNG');
  });
});

describe('Scenario: a11y — comparator throws are caught and named', () => {
  it('when the comparator throws an Error, should include its message in the refusal', () => {
    // given: two PNGs and a comparator that throws an Error
    // when: the images are compared
    // then: the refusal is the decode code carrying the error message
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', solidPng(10, 10, 40));
    const actual = writePng(root, 'actual.png', solidPng(10, 10, 40));
    state.throwValue = new Error('comparator exploded');
    const failure = failureOf({ projectRoot: root, expected, actual });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.decode);
    expect(failure.message).toContain('could not be compared');
    expect(failure.message).toContain('comparator exploded');
  });

  it('when the comparator throws a non-Error value, should stringify it in the refusal', () => {
    // given: two PNGs and a comparator that throws a raw string
    // when: the images are compared
    // then: the refusal carries the stringified value
    const root = makeRoot();
    const expected = writePng(root, 'expected.png', solidPng(10, 10, 40));
    const actual = writePng(root, 'actual.png', solidPng(10, 10, 40));
    state.throwValue = 'raw comparator failure';
    const failure = failureOf({ projectRoot: root, expected, actual });
    expect(failure.code).toBe(IMAGE_DIFF_CODES.decode);
    expect(failure.message).toContain('could not be compared');
    expect(failure.message).toContain('raw comparator failure');
  });
});
