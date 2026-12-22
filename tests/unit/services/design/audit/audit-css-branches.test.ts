// tests/unit/services/design/audit/audit-css-branches.test.ts
//
// Edge branches of the stylesheet reader: import resolution (relative, partial,
// package, outside root, escaping), unreadable/oversize/missing reads, the
// maxFiles bound and the declaration ordering tie-break.
//
// Dimensions:
//   - behavior:    closure, skip reporting, truncation and dependency order
//   - render:      the returned source list, declarations, variables and skipped lines
//   - integration: reads real temp trees and injects a source cache
//   - a11y:        OMITTED — skipped entries are machine paths, not a human surface

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { readCssProject } from '../../../../../src/services/design/audit/audit-css.js';
import {
  createSourceCache,
  MAX_SOURCE_BYTES,
  type SourceCache
} from '../../../../../src/services/design/audit/source-cache.js';

declareDimensions(
  'tests/unit/services/design/audit/audit-css-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'skipped entries are machine paths, not a human-facing surface' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-audit-css-branches-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body, 'utf8');
  }
  return root;
}

describe('Scenario: integration — relative import closure resolution', () => {
  it('when a stylesheet imports a partial, an extensionless file and a sibling, should follow each', () => {
    // given: a page importing a Sass partial, a plain css file and a bare relative file
    // when: the project is read
    // then: every resolved file is a source and nothing is skipped
    const root = makeRoot({
      'pages/page.css':
        "@import './tokens';\n@use './shared';\n@import '../styles/raw';\n.card { padding: 13px; }\n",
      'pages/_tokens.scss': ':root { --space-md: 16px; }\n',
      'pages/shared.css': '.shared { margin: 8px; }\n',
      'styles/raw': '.raw { padding: 4px; }\n'
    });
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'] });
    expect(project.sources.map((source) => source.file)).toEqual([
      'pages/_tokens.scss',
      'pages/page.css',
      'pages/shared.css',
      'styles/raw'
    ]);
    expect(project.skipped).toEqual([]);
    expect(project.truncated).toBe(false);
  });

  it('when a page excludes a stylesheet, should leave it out of the seeds', () => {
    // given: two stylesheets under a page root and an exclude entry for one
    // when: the project is read with that exclude list
    // then: only the unexcluded stylesheet is a source
    const root = makeRoot({
      'pages/page.css': '.card { padding: 13px; }\n',
      'pages/skip.css': '.other { padding: 9px; }\n'
    });
    const project = readCssProject({
      appRoot: root,
      pageRoots: ['pages'],
      exclude: ['pages/skip.css']
    });
    expect(project.sources.map((source) => source.file)).toEqual(['pages/page.css']);
  });
});

describe('Scenario: behavior — imports that cannot be followed are reported', () => {
  it('when an import is a package specifier, should skip it and name the import line', () => {
    // given: a stylesheet using Sass math and a package import
    // when: the project is read
    // then: neither is followed and both are named in skipped
    const root = makeRoot({
      'pages/page.css': "@use 'sass:math';\n@import 'pkg/theme.css';\n.card { padding: 4px; }\n"
    });
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'] });
    expect(project.skipped).toEqual([
      'pages/page.css -> sass:math (not followed)',
      'pages/page.css -> pkg/theme.css (not followed)'
    ]);
    expect(project.sources).toHaveLength(1);
  });

  it('when an import resolves outside the app root, should refuse to follow it', () => {
    // given: a deep page importing a path that climbs above the app root
    // when: the project is read
    // then: the outside path is never read and the import is named
    const root = makeRoot({
      'pages/sub/page.css': "@import '../../../outside.css';\n.card { padding: 4px; }\n"
    });
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'] });
    expect(project.sources.map((source) => source.file)).toEqual(['pages/sub/page.css']);
    expect(project.skipped).toEqual(['pages/sub/page.css -> ../../../outside.css (not followed)']);
  });

  it('when a candidate import escapes via the cache, should name the escape and keep going', () => {
    // given: a page importing a candidate the cache reports as escaping the root
    // when: the project is read with the injected cache
    // then: each escaping candidate is skipped and the import is not followed
    const root = makeRoot({
      'pages/page.css': "@import './escape';\n.card { padding: 4px; }\n"
    });
    const real = createSourceCache(root);
    const cache: SourceCache = {
      locate: (path) =>
        path.replace(/\\/g, '/').includes('escape')
          ? { kind: 'escapes', file: 'pages/escape.scss' }
          : real.locate(path),
      read: (path) => real.read(path)
    };
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'], cache });
    expect(project.skipped).toContain('pages/escape.scss (symlink escapes app root)');
    expect(project.skipped).toContain('pages/page.css -> ./escape (not followed)');
    expect(project.sources.map((source) => source.file)).toEqual(['pages/page.css']);
  });
});

describe('Scenario: behavior — unreadable stylesheet kinds are reported', () => {
  it('when the cache reports oversize, escapes and missing reads, should report each and continue', () => {
    // given: four real seed files where the cache refuses three with distinct kinds
    // when: the project is read with the injected cache
    // then: each refusal is named in skipped and only the fourth is read
    const root = makeRoot({
      'pages/a.css': '.a { padding: 1px; }\n',
      'pages/b.css': '.b { padding: 2px; }\n',
      'pages/c.css': '.c { padding: 3px; }\n',
      'pages/d.css': '.d { padding: 4px; }\n'
    });
    const real = createSourceCache(root);
    const cache: SourceCache = {
      locate: (path) => real.locate(path),
      read: (path) => {
        const normalized = path.replace(/\\/g, '/');
        if (normalized === 'pages/a.css') {
          return { kind: 'oversize', file: normalized, bytes: MAX_SOURCE_BYTES + 1 };
        }
        if (normalized === 'pages/b.css') return { kind: 'escapes', file: normalized };
        if (normalized === 'pages/c.css') return { kind: 'missing' };
        return real.read(path);
      }
    };
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'], cache });
    expect(project.skipped).toEqual([
      `pages/a.css (larger than ${MAX_SOURCE_BYTES} bytes)`,
      'pages/b.css (symlink escapes app root)',
      'pages/c.css (unreadable)'
    ]);
    expect(project.sources.map((source) => source.file)).toEqual(['pages/d.css']);
  });
});

describe('Scenario: behavior — the walk bound and duplicate visits', () => {
  it('when maxFiles stops the closure early, should mark the result truncated', () => {
    // given: a page importing a second stylesheet and a one-file bound
    // when: the project is read
    // then: only the first file is read and truncated is true
    const root = makeRoot({
      'pages/a.css': "@import './b';\n.a { padding: 1px; }\n",
      'pages/b.css': '.b { padding: 2px; }\n'
    });
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'], maxFiles: 1 });
    expect(project.truncated).toBe(true);
    expect(project.sources.map((source) => source.file)).toEqual(['pages/a.css']);
  });

  it('when two files import the same target, should visit it once and sort declarations by property', () => {
    // given: two pages importing one shared file and a page with same-line declarations
    // when: the project is read
    // then: the shared file appears once and same-line declarations sort by property name
    const root = makeRoot({
      'pages/a.css':
        "@import './c';\n:root {\n  --a: 1px;\n  --b: 2px;\n}\n.x { padding: 13px; margin: 8px; }\n",
      'pages/b.css': "@import './c';\n.b { padding: 4px; }\n",
      'pages/c.css': '.c { color: red; }\n'
    });
    const project = readCssProject({ appRoot: root, pageRoots: ['pages'] });
    expect(project.sources.map((source) => source.file)).toEqual([
      'pages/a.css',
      'pages/b.css',
      'pages/c.css'
    ]);
    const sameLine = project.declarations.filter(
      (declaration) => declaration.file === 'pages/a.css' && declaration.line === 6
    );
    expect(sameLine.map((declaration) => declaration.property)).toEqual(['margin', 'padding']);
    expect(project.variables.get('--a')?.map((variable) => variable.line)).toEqual([3]);
    expect(project.variables.get('--b')?.map((variable) => variable.line)).toEqual([4]);
  });
});
