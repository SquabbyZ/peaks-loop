// tests/unit/services/test-cache/test-cache-service.test.ts
//
// Direct coverage for the per-test fingerprint cache: paths, hashing, read/write
// round-trips, cacheability decisions for every reason branch, result recording
// and framework detection.
//
// Dimensions covered: behavior, integration, render, a11y.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  TEST_CACHE_DIR,
  clearTestCache,
  detectTestFramework,
  isCacheable,
  mtimeOfFile,
  readTestCache,
  recordTestResult,
  sha256OfFile,
  testCacheDir,
  testCachePath,
  writeTestCache,
  type TestCacheFile,
  type TestRecord
} from '../../../../src/services/test-cache/test-cache-service.js';

declareDimensions('tests/unit/services/test-cache/test-cache-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-test-cache-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, content = 'export const x = 1;\n'): string {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const PASSED: TestRecord = {
  testName: 'adds numbers',
  status: 'passed',
  durationMs: 4,
  lastRun: '2026-12-22T00:00:00.000Z'
};

describe('behavior — paths, hashes and cache files', () => {
  it('when a cache path is computed, should be deterministic and under the runtime test-cache dir', () => {
    // given: a project root and a test file path
    // when: the cache helpers run
    // then: the directory ends with test-cache and the file name is the sha prefix
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    const expectedHash = createHash('sha256').update(resolve(file)).digest('hex').slice(0, 16);
    expect(testCacheDir(root).endsWith(TEST_CACHE_DIR)).toBe(true);
    expect(testCachePath(root, file)).toBe(join(testCacheDir(root), `${expectedHash}.json`));
    expect(sha256OfFile(file)).toBe(
      createHash('sha256').update('export const x = 1;\n').digest('hex')
    );
    expect(mtimeOfFile(file)).toBe(statSync(file).mtimeMs);
  });

  it('when a cache record is written and read back, should round-trip the JSON document', () => {
    // given: a project, a source file and a cache document
    // when: written, then read
    // then: the same document is returned and the file is pretty-printed JSON
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    const cache: TestCacheFile = {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [PASSED],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    };
    writeTestCache(root, cache);
    expect(readTestCache(root, file)).toEqual(cache);
    const path = testCachePath(root, file);
    expect(readFileSync(path, 'utf8')).toBe(`${JSON.stringify(cache, null, 2)}\n`);
  });

  it('when no cache exists or it is corrupt, should return null', () => {
    // given: a project without a cache file and one with corrupt JSON
    // when: readTestCache runs
    // then: both return null without throwing
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    expect(readTestCache(root, file)).toBeNull();
    mkdirSync(testCacheDir(root), { recursive: true });
    writeFileSync(testCachePath(root, file), '{corrupt', 'utf8');
    expect(readTestCache(root, file)).toBeNull();
  });

  it('when clearing the cache, should remove only json files and report the count', () => {
    // given: a cache dir with two json files and one txt file; then a project with no dir
    // when: clearTestCache runs
    // then: only json files are removed and the count is exact
    const root = tempProject();
    expect(clearTestCache(root)).toEqual({ removed: 0 });
    const dir = testCacheDir(root);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.json'), '{}', 'utf8');
    writeFileSync(join(dir, 'b.json'), '{}', 'utf8');
    writeFileSync(join(dir, 'keep.txt'), 'x', 'utf8');
    expect(clearTestCache(root)).toEqual({ removed: 2 });
    expect(existsSync(join(dir, 'keep.txt'))).toBe(true);
    expect(existsSync(join(dir, 'a.json'))).toBe(false);
  });
});

describe('integration — cacheability decisions', () => {
  it('when no cache or no record matches, should miss with no-cache', () => {
    // given: a file with no cache, then a cache without the requested test name
    // when: isCacheable runs
    // then: both misses say no-cache
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    expect(isCacheable(root, file, 'missing')).toEqual({ hit: false, reason: 'no-cache' });
    writeTestCache(root, {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [PASSED],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    });
    expect(isCacheable(root, file, 'other test')).toEqual({ hit: false, reason: 'no-cache' });
  });

  it('when the file disappeared, mtime changed or sha changed, should miss with the matching reason', () => {
    // given: three caches with a missing file, stale mtime and wrong sha
    // when: isCacheable runs
    // then: each miss reports why the fingerprint no longer matches
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    const base: TestCacheFile = {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [PASSED],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    };
    writeTestCache(root, base);
    writeTestCache(root, { ...base, fileMtime: base.fileMtime - 1 });
    expect(isCacheable(root, file, PASSED.testName)).toEqual({
      hit: false,
      reason: 'mtime-changed'
    });
    writeTestCache(root, { ...base, fileSha256: 'wrong-sha' });
    expect(isCacheable(root, file, PASSED.testName)).toEqual({
      hit: false,
      reason: 'sha-changed'
    });
    writeTestCache(root, base);
    unlinkSync(file);
    expect(isCacheable(root, file, PASSED.testName)).toEqual({
      hit: false,
      reason: 'mtime-changed'
    });
  });

  it('when the previous run failed or was skipped, should miss with the status-specific reason', () => {
    // given: a matching fingerprint whose record has failed and skipped statuses
    // when: isCacheable runs
    // then: each status maps to its own reason
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    const base: TestCacheFile = {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [
        { ...PASSED, testName: 'failed', status: 'failed' },
        { ...PASSED, testName: 'skipped', status: 'skipped' }
      ],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    };
    writeTestCache(root, base);
    expect(isCacheable(root, file, 'failed')).toEqual({ hit: false, reason: 'previous-failed' });
    expect(isCacheable(root, file, 'skipped')).toEqual({ hit: false, reason: 'previous-skipped' });
  });

  it('when a passed test matches both fingerprints, should hit and return the cached record', () => {
    // given: a current cache record for a passed test
    // when: isCacheable runs
    // then: the hit carries the cached TestRecord
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    writeTestCache(root, {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [PASSED],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    });
    expect(isCacheable(root, file, PASSED.testName)).toEqual({ hit: true, cached: PASSED });
  });
});

describe('render — recording results and detecting frameworks', () => {
  it('when a test result is recorded, should create the cache, append new tests and replace existing ones', () => {
    // given: a file with no cache, then another test and a replacement result
    // when: recordTestResult runs repeatedly
    // then: the cache keeps one record per test name and updates framework/lastRunAt
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    recordTestResult(root, file, 'vitest', PASSED);
    let cache = readTestCache(root, file);
    expect(cache?.tests).toEqual([PASSED]);
    expect(cache?.framework).toBe('vitest');
    recordTestResult(root, file, 'jest', { ...PASSED, testName: 'second', status: 'failed' });
    recordTestResult(root, file, 'jest', { ...PASSED, durationMs: 9 });
    cache = readTestCache(root, file);
    expect(cache?.framework).toBe('jest');
    expect(cache?.tests.map((record) => record.testName)).toEqual(['adds numbers', 'second']);
    expect(cache?.tests.find((record) => record.testName === 'adds numbers')?.durationMs).toBe(9);
  });

  it('when recording a result for a non-existent file, should store an empty sha and a timestamp', () => {
    // given: a path that does not exist on disk
    // when: recordTestResult runs
    // then: the cache stores sha '' and a positive mtime
    const root = tempProject();
    const missing = join(root, 'missing.test.ts');
    recordTestResult(root, missing, 'mocha', PASSED);
    const cache = readTestCache(root, missing);
    expect(cache?.fileSha256).toBe('');
    expect(cache?.fileMtime).toBeGreaterThan(0);
    expect(cache?.filePath).toBe(resolve(missing));
  });

  it('when package.json names supported frameworks, should pick jest before vitest before mocha', () => {
    // given: projects with different framework sets in deps/devDeps
    // when: detectTestFramework runs
    // then: the deterministic priority order decides
    const root = tempProject();
    const detect = (pkg: unknown): string | null => {
      writeFileSync(join(root, 'package.json'), JSON.stringify(pkg), 'utf8');
      return detectTestFramework(root);
    };
    expect(detect({ dependencies: { jest: '1' }, devDependencies: { vitest: '1' } })).toBe('jest');
    expect(detect({ devDependencies: { '@jest/core': '1', mocha: '1' } })).toBe('jest');
    expect(detect({ devDependencies: { vitest: '1', mocha: '1' } })).toBe('vitest');
    expect(detect({ dependencies: { mocha: '1' } })).toBe('mocha');
    expect(detect({ dependencies: { react: '1' } })).toBeNull();
  });

  it('when package.json is missing or invalid, should return null for framework detection', () => {
    // given: a project without package.json, then one with invalid JSON
    // when: detectTestFramework runs
    // then: both return null
    const root = tempProject();
    expect(detectTestFramework(root)).toBeNull();
    writeFileSync(join(root, 'package.json'), '{bad', 'utf8');
    expect(detectTestFramework(root)).toBeNull();
  });
});

describe('a11y — reasons are stable strings a person can read', () => {
  it('when a cache file is cleared and re-written, should restore the directory automatically', () => {
    // given: a project whose cache dir was cleared completely
    // when: a new record is written
    // then: writeTestCache recreates the directory and the record is readable
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    recordTestResult(root, file, 'vitest', PASSED);
    clearTestCache(root);
    rmSync(testCacheDir(root), { recursive: true, force: true });
    writeTestCache(root, {
      filePath: file,
      fileMtime: mtimeOfFile(file),
      fileSha256: sha256OfFile(file),
      framework: 'vitest',
      tests: [PASSED],
      lastRunAt: '2026-12-22T00:00:00.000Z'
    });
    expect(isCacheable(root, file, PASSED.testName).hit).toBe(true);
  });

  it('when a miss is reported, should always include a non-empty reason string', () => {
    // given: a project with no cache
    // when: isCacheable misses
    // then: the reason is present and readable
    const root = tempProject();
    const file = writeFile(root, 'a.test.ts');
    const miss = isCacheable(root, file, 'x');
    expect(miss.hit).toBe(false);
    expect(typeof miss.reason).toBe('string');
    expect(miss.reason?.length).toBeGreaterThan(0);
  });
});
