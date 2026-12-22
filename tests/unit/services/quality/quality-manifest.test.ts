// tests/unit/services/quality/quality-manifest.test.ts
//
// Build-manifest loading for the route checks: route normalization, manifest
// JSON/IO failures, field validation for routes and apis, and error payloads.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  loadBuildManifest,
  normalizeRoute
} from '../../../../src/services/quality/quality-manifest.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-manifest.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-quality-manifest-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, body: string): void {
  const file = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, 'utf8');
}

function writeManifest(root: string, value: unknown, relativePath = 'manifest.json'): void {
  writeFile(root, relativePath, typeof value === 'string' ? value : JSON.stringify(value));
}

function errorOf(action: () => unknown): { code: string; message: string } {
  try {
    action();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(QualityInputError);
    const typed = error as QualityInputError;
    return { code: typed.code, message: typed.message };
  }
  throw new Error('expected QualityInputError');
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('behavior — route normalization', () => {
  it('when route is blank or slash variants, should normalize to root', () => {
    // given: empty, whitespace-only and slash route strings
    // when: each route is normalized
    // then: every root spelling collapses to a single slash
    expect(normalizeRoute('')).toBe('/');
    expect(normalizeRoute('   ')).toBe('/');
    expect(normalizeRoute('/')).toBe('/');
    expect(normalizeRoute(' / ')).toBe('/');
  });

  it('when route lacks or carries slashes, should produce one leading slash and no trailing slash', () => {
    // given: relative, absolute, trailing-slash and padded route strings
    // when: each route is normalized
    // then: the result always starts with / and never ends with /
    expect(normalizeRoute('home')).toBe('/home');
    expect(normalizeRoute('/home')).toBe('/home');
    expect(normalizeRoute('home/')).toBe('/home');
    expect(normalizeRoute('/home/')).toBe('/home');
    expect(normalizeRoute('  /a/b/  ')).toBe('/a/b');
  });
});

describe('integration — manifest file loading', () => {
  it('when a valid manifest file exists, should load and normalize routes and apis', () => {
    // given: a manifest with one route and one lower-case api method
    // when: the manifest is loaded from a temp project root
    // then: route and source paths are normalized and the method is upper-cased
    const root = tempRoot();
    writeManifest(root, {
      buildId: 'build-1',
      commit: 'abc123',
      routes: [{ route: 'home/', sourceFile: 'src\\pages\\home.tsx', line: 4 }],
      apis: [{ method: 'get', path: '/health', sourceFile: 'src/api/health.ts', line: 12 }]
    });

    const manifest = loadBuildManifest(root, 'manifest.json', 'build');

    expect(manifest).toEqual({
      buildId: 'build-1',
      commit: 'abc123',
      routes: [{ route: '/home', sourceFile: 'src/pages/home.tsx', line: 4 }],
      apis: [{ method: 'GET', path: '/health', sourceFile: 'src/api/health.ts', line: 12 }]
    });
  });

  it('when apis is absent or null, should default to an empty api list', () => {
    // given: two manifests, one omitting apis and one carrying a null apis value
    // when: both manifests are loaded
    // then: each resolves apis to an empty array
    const root = tempRoot();
    writeManifest(root, { buildId: 'b', commit: 'c', routes: [] }, 'absent.json');
    writeManifest(root, { buildId: 'b', commit: 'c', routes: [], apis: null }, 'null.json');

    expect(loadBuildManifest(root, 'absent.json', 'absent').apis).toEqual([]);
    expect(loadBuildManifest(root, 'null.json', 'null').apis).toEqual([]);
  });
});

describe('a11y — malformed manifests fail loudly', () => {
  it('when the manifest file is missing, should report QUALITY_MANIFEST_MISSING with its relative path', () => {
    // given: a temp root without the requested manifest file
    // when: loading is attempted
    // then: the error names the missing manifest path
    const root = tempRoot();
    const err = errorOf(() => loadBuildManifest(root, 'nope.json', 'build'));
    expect(err).toEqual({
      code: 'QUALITY_MANIFEST_MISSING',
      message: 'build manifest not found: nope.json'
    });
  });

  it('when the manifest file is not valid JSON, should report QUALITY_MANIFEST_CORRUPT', () => {
    // given: a manifest file containing truncated JSON
    // when: loading is attempted
    // then: the corrupt error includes the relative path and parse failure
    const root = tempRoot();
    writeManifest(root, '{not-json', 'broken.json');
    const err = errorOf(() => loadBuildManifest(root, 'broken.json', 'build'));
    expect(err.code).toBe('QUALITY_MANIFEST_CORRUPT');
    expect(err.message).toContain('build manifest is not valid JSON (broken.json)');
  });

  it('when the manifest root is null, an array or a scalar, should reject it as not an object', () => {
    // given: manifests whose JSON roots are null, an array and a string
    // when: each is loaded
    // then: every non-object root raises the same corrupt message
    const root = tempRoot();
    writeManifest(root, 'null', 'null.json');
    writeManifest(root, '[]', 'array.json');
    writeManifest(root, '"text"', 'string.json');
    for (const file of ['null.json', 'array.json', 'string.json']) {
      const err = errorOf(() => loadBuildManifest(root, file, 'build'));
      expect(err).toEqual({
        code: 'QUALITY_MANIFEST_CORRUPT',
        message: 'build manifest must be an object'
      });
    }
  });

  it('when buildId or commit is not a string, should reject the manifest and the routes not-array case', () => {
    // given: manifests with a missing buildId, a numeric commit and non-array routes
    // when: each is loaded
    // then: each failure reports the field-level corrupt message
    const root = tempRoot();
    writeManifest(root, { commit: 'c', routes: [] }, 'no-build.json');
    writeManifest(root, { buildId: 'b', commit: 7, routes: [] }, 'bad-commit.json');
    writeManifest(root, { buildId: 'b', commit: 'c', routes: 'nope' }, 'bad-routes.json');
    writeManifest(root, { buildId: 'b', commit: 'c' }, 'missing-routes.json');
    writeManifest(root, { buildId: 'b', commit: 'c', routes: [], apis: {} }, 'bad-apis2.json');

    expect(errorOf(() => loadBuildManifest(root, 'no-build.json', 'build')).message).toBe(
      'build manifest must carry string buildId and commit'
    );
    expect(errorOf(() => loadBuildManifest(root, 'bad-commit.json', 'build')).message).toBe(
      'build manifest must carry string buildId and commit'
    );
    expect(errorOf(() => loadBuildManifest(root, 'bad-routes.json', 'build'))).toEqual({
      code: 'QUALITY_MANIFEST_CORRUPT',
      message: 'build manifest.routes must be an array'
    });
    expect(errorOf(() => loadBuildManifest(root, 'bad-apis2.json', 'build'))).toEqual({
      code: 'QUALITY_MANIFEST_CORRUPT',
      message: 'build manifest.apis must be an array'
    });
    expect(errorOf(() => loadBuildManifest(root, 'missing-routes.json', 'build')).message).toBe(
      'build manifest.routes must be an array'
    );
  });

  it('when a route entry is malformed, should name the entry and field in the error', () => {
    // given: route entries with wrong types, an invalid line and a non-object
    // when: each manifest is loaded
    // then: every failure points at the offending routes[index] field
    const root = tempRoot();
    writeManifest(
      root,
      { buildId: 'b', commit: 'c', routes: [{ route: 1, sourceFile: 'a.ts', line: 1 }] },
      'bad-route.json'
    );
    writeManifest(
      root,
      { buildId: 'b', commit: 'c', routes: [{ route: '/', sourceFile: 2, line: 1 }] },
      'bad-source.json'
    );
    writeManifest(
      root,
      { buildId: 'b', commit: 'c', routes: [{ route: '/', sourceFile: 'a.ts', line: 0 }] },
      'zero-line.json'
    );
    writeManifest(
      root,
      { buildId: 'b', commit: 'c', routes: [{ route: '/', sourceFile: 'a.ts', line: 1.5 }] },
      'float-line.json'
    );
    writeManifest(
      root,
      { buildId: 'b', commit: 'c', routes: [{ route: '/', sourceFile: 'a.ts', line: '1' }] },
      'string-line.json'
    );
    writeManifest(root, { buildId: 'b', commit: 'c', routes: [null] }, 'null-entry.json');

    expect(errorOf(() => loadBuildManifest(root, 'bad-route.json', 'build')).message).toBe(
      'build manifest.routes[0] must carry string route and sourceFile'
    );
    expect(errorOf(() => loadBuildManifest(root, 'bad-source.json', 'build')).message).toBe(
      'build manifest.routes[0] must carry string route and sourceFile'
    );
    for (const file of ['zero-line.json', 'float-line.json', 'string-line.json']) {
      expect(errorOf(() => loadBuildManifest(root, file, 'build')).message).toBe(
        'build manifest.routes[0].line must be a positive integer'
      );
    }
    expect(errorOf(() => loadBuildManifest(root, 'null-entry.json', 'build')).message).toBe(
      'build manifest.routes[0] must be an object'
    );
  });

  it('when an api entry is malformed, should name the entry and field in the error', () => {
    // given: api entries with wrong field types, an invalid line and an array entry
    // when: each manifest is loaded
    // then: every failure points at the offending apis[index] field
    const root = tempRoot();
    const base = { buildId: 'b', commit: 'c', routes: [] };
    writeManifest(
      root,
      { ...base, apis: [{ method: 1, path: '/x', sourceFile: 'a.ts', line: 1 }] },
      'bad-method.json'
    );
    writeManifest(
      root,
      { ...base, apis: [{ method: 'GET', path: 2, sourceFile: 'a.ts', line: 1 }] },
      'bad-path.json'
    );
    writeManifest(
      root,
      { ...base, apis: [{ method: 'GET', path: '/x', sourceFile: false, line: 1 }] },
      'bad-api-source.json'
    );
    writeManifest(
      root,
      { ...base, apis: [{ method: 'GET', path: '/x', sourceFile: 'a.ts', line: -1 }] },
      'bad-api-line.json'
    );
    writeManifest(root, { ...base, apis: [[]] }, 'array-entry.json');

    for (const file of ['bad-method.json', 'bad-path.json', 'bad-api-source.json']) {
      expect(errorOf(() => loadBuildManifest(root, file, 'build')).message).toBe(
        'build manifest.apis[0] must carry string method, path and sourceFile'
      );
    }
    expect(errorOf(() => loadBuildManifest(root, 'bad-api-line.json', 'build')).message).toBe(
      'build manifest.apis[0].line must be a positive integer'
    );
    expect(errorOf(() => loadBuildManifest(root, 'array-entry.json', 'build')).message).toBe(
      'build manifest.apis[0] must be an object'
    );
  });
});

describe('render — returned manifest shape', () => {
  it('when routes and apis are present, should preserve array order and entry lines', () => {
    // given: a manifest with two routes and two apis in a known order
    // when: the manifest is loaded
    // then: the returned arrays keep their input order and line numbers
    const root = tempRoot();
    writeManifest(root, {
      buildId: 'build-2',
      commit: 'def456',
      routes: [
        { route: 'about', sourceFile: 'src\\about.tsx', line: 2 },
        { route: '/', sourceFile: 'src/index.tsx', line: 9 }
      ],
      apis: [
        { method: 'post', path: '/items', sourceFile: 'src/items.ts', line: 5 },
        { method: 'delete', path: '/items/:id', sourceFile: 'src/items.ts', line: 17 }
      ]
    });

    const manifest = loadBuildManifest(root, 'manifest.json', 'build');

    expect(manifest.routes).toEqual([
      { route: '/about', sourceFile: 'src/about.tsx', line: 2 },
      { route: '/', sourceFile: 'src/index.tsx', line: 9 }
    ]);
    expect(manifest.apis).toEqual([
      { method: 'POST', path: '/items', sourceFile: 'src/items.ts', line: 5 },
      { method: 'DELETE', path: '/items/:id', sourceFile: 'src/items.ts', line: 17 }
    ]);
  });
});
