// tests/unit/services/complexity/complexity-estimator.test.ts
//
// Complexity estimator: file existence / file-vs-directory guards, unreadable
// file handling, line/export/async heuristics across both complex thresholds
// and both simple thresholds, tier aggregation ordering, and project-relative
// file resolution. All fixtures live under os.tmpdir() and are cleaned up.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fsState = vi.hoisted(() => ({ throwReadFor: null as string | null }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const actualRead = actual.readFileSync as (...args: unknown[]) => unknown;
  return {
    ...actual,
    readFileSync: ((...args: unknown[]) => {
      if (fsState.throwReadFor !== null && String(args[0]) === fsState.throwReadFor) {
        throw new Error('EACCES: permission denied');
      }
      return actualRead(...args);
    }) as unknown as typeof actual.readFileSync
  };
});

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  aggregateTier,
  estimateComplexity,
  estimateFileComplexity
} from '../../../../src/services/complexity/complexity-estimator.js';

declareDimensions('tests/unit/services/complexity/complexity-estimator.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  fsState.throwReadFor = null;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-complexity-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, name: string, content: string): string {
  const path = join(root, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

function plainLines(count: number): string {
  return Array.from({ length: count }, () => 'const value = 1;').join('\n');
}

function exportLines(count: number): string {
  return Array.from({ length: count }, (_, i) => `export const v${i} = ${i};`).join('\n');
}

describe('behavior — file guards and size/export heuristics', () => {
  it('when a file is missing or is a directory, should return null', () => {
    // given: a missing path and a real directory path
    // when: estimateFileComplexity runs on each
    // then: both return null without warning
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = tempRoot();
    const dir = join(root, 'some-dir');
    mkdirSync(dir, { recursive: true });
    expect(estimateFileComplexity(join(root, 'missing.ts'))).toBeNull();
    expect(estimateFileComplexity(dir)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('when reading a file throws, should warn and return null', () => {
    // given: a readable path whose readFileSync is forced to throw
    // when: estimateFileComplexity runs
    // then: it returns null and warns with the IO error message
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = tempRoot();
    const path = writeFile(root, 'locked.ts', 'const x = 1;');
    fsState.throwReadFor = path;
    expect(estimateFileComplexity(path)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      `estimateFileComplexity: failed to read ${path}: EACCES: permission denied`
    );
  });

  it('when line count crosses 50 and 200, should move between trivial, simple and complex', () => {
    // given: files at 50, 51, 200 and 201 lines with no exports or async
    // when: each is estimated
    // then: the thresholds are strict and map to the expected tiers
    const root = tempRoot();
    const p50 = writeFile(root, 'l50.ts', plainLines(50));
    const p51 = writeFile(root, 'l51.ts', plainLines(51));
    const p200 = writeFile(root, 'l200.ts', plainLines(200));
    const p201 = writeFile(root, 'l201.ts', plainLines(201));
    expect(estimateFileComplexity(p50)).toMatchObject({
      lines: 50,
      exports: 0,
      hasAsync: false,
      tier: 'trivial'
    });
    expect(estimateFileComplexity(p51)?.tier).toBe('simple');
    expect(estimateFileComplexity(p200)?.tier).toBe('simple');
    expect(estimateFileComplexity(p201)?.tier).toBe('complex');
  });

  it('when export count crosses 3 and 10, should classify by the export thresholds', () => {
    // given: files with 3, 4, 10 and 11 top-level export lines
    // when: each is estimated
    // then: 3 stays trivial, 4-10 simple and 11 complex
    const root = tempRoot();
    const e3 = writeFile(root, 'e3.ts', exportLines(3));
    const e4 = writeFile(root, 'e4.ts', exportLines(4));
    const e10 = writeFile(root, 'e10.ts', exportLines(10));
    const e11 = writeFile(root, 'e11.ts', exportLines(11));
    expect(estimateFileComplexity(e3)).toMatchObject({ exports: 3, tier: 'trivial' });
    expect(estimateFileComplexity(e4)).toMatchObject({ exports: 4, tier: 'simple' });
    expect(estimateFileComplexity(e10)).toMatchObject({ exports: 10, tier: 'simple' });
    expect(estimateFileComplexity(e11)).toMatchObject({ exports: 11, tier: 'complex' });
  });

  it('when async appears in function, arrow or method form, should mark the file complex', () => {
    // given: short files using each supported async declaration form
    // when: each is estimated
    // then: all three report hasAsync true and complex
    const root = tempRoot();
    const forms = [
      'async function run() {}',
      'const run = async () => 1;',
      'const obj = { async run() {} };'
    ];
    forms.forEach((content, index) => {
      const path = writeFile(root, `async-${index}.ts`, content);
      expect(estimateFileComplexity(path)?.hasAsync).toBe(true);
      expect(estimateFileComplexity(path)?.tier).toBe('complex');
    });
  });

  it('when async appears only inside an identifier, should not mark the file async', () => {
    // given: a short file using asyncValue without an async declaration
    // when: estimated
    // then: hasAsync stays false and the tier is trivial
    const root = tempRoot();
    const path = writeFile(root, 'not-async.ts', 'const asyncValue = 1;\nconst f = (x) => x;');
    expect(estimateFileComplexity(path)).toMatchObject({
      hasAsync: false,
      exports: 0,
      tier: 'trivial'
    });
  });

  it('when export lines are indented, should not count them as top-level exports', () => {
    // given: six indented export-looking lines
    // when: estimated
    // then: exports stays 0 and the file stays trivial
    const root = tempRoot();
    const content = Array.from({ length: 6 }, () => '  export const indented = 1;').join('\n');
    const path = writeFile(root, 'indented.ts', content);
    expect(estimateFileComplexity(path)).toMatchObject({ exports: 0, tier: 'trivial' });
  });

  it('when aggregateTier sees mixed or empty tiers, should prefer the highest tier', () => {
    // given: tier lists with and without complex / simple values
    // when: aggregateTier runs
    // then: complex beats simple beats trivial and empty is trivial
    expect(aggregateTier([])).toBe('trivial');
    expect(aggregateTier(['trivial', 'trivial'])).toBe('trivial');
    expect(aggregateTier(['trivial', 'simple'])).toBe('simple');
    expect(aggregateTier(['simple', 'trivial', 'simple'])).toBe('simple');
    expect(aggregateTier(['simple', 'complex', 'trivial'])).toBe('complex');
  });
});

describe('integration — estimateComplexity over a project tree', () => {
  it('when files are resolved against the project root, should skip missing entries and summarize', () => {
    // given: trivial, simple, complex, missing and directory entries under a temp root
    // when: estimateComplexity runs
    // then: existing files are reported with resolved paths and the summary counts tiers
    const root = tempRoot();
    writeFile(root, 'trivial.ts', 'const a = 1;');
    writeFile(root, 'simple.ts', plainLines(60));
    writeFile(root, 'complex.ts', 'async function run() {}');
    mkdirSync(join(root, 'subdir'), { recursive: true });
    const estimate = estimateComplexity(root, [
      'trivial.ts',
      'simple.ts',
      'complex.ts',
      'missing.ts',
      'subdir'
    ]);
    expect(estimate.files.map((f) => f.file)).toEqual([
      resolve(root, 'trivial.ts'),
      resolve(root, 'simple.ts'),
      resolve(root, 'complex.ts')
    ]);
    expect(estimate.summary).toEqual({ trivial: 1, simple: 1, complex: 1 });
    expect(estimate.overall).toBe('complex');
  });

  it('when all files are trivial or simple, should report the matching overall tier', () => {
    // given: an absolute trivial path and a relative simple path
    // when: estimateComplexity runs separately on each
    // then: the overall tier follows the only file and absolute paths stay absolute
    const root = tempRoot();
    const trivialAbs = writeFile(root, 'trivial.ts', 'const a = 1;');
    writeFile(root, 'simple.ts', plainLines(60));
    const trivialOnly = estimateComplexity(root, [trivialAbs]);
    const simpleOnly = estimateComplexity(root, ['simple.ts']);
    expect(trivialOnly.overall).toBe('trivial');
    expect(trivialOnly.summary).toEqual({ trivial: 1, simple: 0, complex: 0 });
    expect(trivialOnly.files[0]?.file).toBe(trivialAbs);
    expect(simpleOnly.overall).toBe('simple');
    expect(simpleOnly.summary).toEqual({ trivial: 0, simple: 1, complex: 0 });
  });

  it('when the file list is empty, should return a zero summary and trivial overall', () => {
    // given: an empty file list
    // when: estimateComplexity runs
    // then: no files are read and the result is trivially empty
    const estimate = estimateComplexity(tempRoot(), []);
    expect(estimate).toEqual({
      files: [],
      overall: 'trivial',
      summary: { trivial: 0, simple: 0, complex: 0 }
    });
  });
});
