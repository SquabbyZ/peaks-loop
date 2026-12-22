// tests/unit/services/slice/slice-workspace-packages.test.ts
//
// Workspace package discovery and resolution for the slice decomposition
// dependency graph: pnpm-workspace parsing, root package.json workspaces
// fallback, glob expansion, entry-file resolution, specifier parsing and
// deepest-owner selection.
//
// Dimensions covered: behavior, integration, render (returned package rows).
// Omitted: a11y — no CLI exit code or rendered surface; returns structured
// packages and reason strings only.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  loadWorkspacePackages,
  ownerPackageFor,
  packageNameOfSpecifier,
  type WorkspacePackage
} from '../../../../src/services/slice/slice-workspace-packages.js';

declareDimensions(
  'tests/unit/services/slice/slice-workspace-packages.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns structured packages and reason strings; no CLI or render surface'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot(prefix = 'peaks-ws-pkgs-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, ...rel.split('/'));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function makeDir(root: string, rel: string): void {
  mkdirSync(join(root, ...rel.split('/')), { recursive: true });
}

function makePkg(root: string, relDir: string, manifest: unknown): void {
  writeFile(
    root,
    `${relDir}/package.json`,
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest)
  );
}

function findPkg(
  packages: readonly WorkspacePackage[],
  name: string
): WorkspacePackage | undefined {
  return packages.find((pkg) => pkg.name === name);
}

describe('integration — pnpm-workspace discovery and entry resolution', () => {
  it('when pnpm-workspace.yaml lists globs, should resolve entries, dependencies and reasons', () => {
    // given: a pnpm monorepo with valid, ambiguous, malformed and skipped packages
    // when: loadWorkspacePackages runs with a reasons collector
    // then: every usable package is returned with its resolved entry and dependency names
    const root = makeRoot();
    writeFile(
      root,
      'pnpm-workspace.yaml',
      [
        '# workspace config',
        'packages:   # list starts here',
        "  - 'packages/*'",
        '  - "./packages/*/"',
        '  - "apps/web"',
        '  - apps/absent',
        '  - tools/',
        '  - packages/*/nested',
        '  - */*',
        '  - missing/*',
        '',
        '  # comment-only line inside the list',
        '  - packages/*',
        'catalog:',
        '  react: 18'
      ].join('\n')
    );
    makePkg(root, 'packages/alpha', {
      name: 'alpha',
      main: './dist/index.js',
      dependencies: { dep: '^1.0.0' },
      devDependencies: { dev: '^2.0.0', dep: '^1.0.0' }
    });
    writeFile(root, 'packages/alpha/dist/index.ts', 'export {};\n');
    writeFile(root, 'packages/loose.txt', 'x');
    makeDir(root, 'packages/no-manifest');
    makePkg(root, 'packages/beta', {
      name: 'beta',
      exports: { '.': { import: './dist/main.js' }, './sub': './dist/sub.js' }
    });
    writeFile(root, 'packages/beta/dist/main.ts', 'export {};\n');
    makePkg(root, 'packages/gamma', { name: 'gamma', main: 42, exports: null });
    writeFile(root, 'packages/gamma/src/index.tsx', 'export {};\n');
    makePkg(root, 'packages/delta', {
      name: 'delta',
      main: ['./missing.js', './dist/start.js']
    });
    writeFile(root, 'packages/delta/dist/start.ts', 'export {};\n');
    makePkg(root, 'packages/eps', {
      name: 'eps',
      exports: { import: './dist/values.js' }
    });
    writeFile(root, 'packages/eps/dist/values.ts', 'export {};\n');
    makePkg(root, 'packages/back', { name: 'back', main: '.\\dist\\index.js' });
    writeFile(root, 'packages/back/dist/index.ts', 'export {};\n');
    makePkg(root, 'packages/jsx', { name: 'jsx', main: 'src/main.jsx' });
    writeFile(root, 'packages/jsx/src/main.tsx', 'export {};\n');
    makePkg(root, 'packages/typeonly', {
      name: 'typeonly',
      main: './dist/index.d.ts',
      exports: './src/real.js'
    });
    writeFile(root, 'packages/typeonly/src/real.ts', 'export {};\n');
    makePkg(root, 'packages/single', { name: 'single' });
    writeFile(root, 'packages/single/src/only.ts', 'export {};\n');
    writeFile(root, 'packages/single/src/ignore.d.ts', 'export {};\n');
    writeFile(root, 'packages/single/src/ignore.test.ts', 'export {};\n');
    writeFile(root, 'packages/single/src/ignore.spec.ts', 'export {};\n');
    writeFile(root, 'packages/single/src/readme.txt', 'x');
    makeDir(root, 'packages/single/src/dir.ts');
    makePkg(root, 'packages/ambig', { name: 'ambig' });
    writeFile(root, 'packages/ambig/src/a.ts', 'export {};\n');
    writeFile(root, 'packages/ambig/src/b.ts', 'export {};\n');
    makePkg(root, 'packages/nosrc', { name: 'nosrc' });
    makePkg(root, 'packages/badjson', '{broken');
    makeDir(root, 'packages/dirmanifest/package.json');
    makePkg(root, 'packages/noname', { version: '1.0.0' });
    makePkg(root, 'packages/emptyname', { name: '' });
    makePkg(root, 'packages/depbad', {
      name: 'depbad',
      dependencies: null,
      devDependencies: { dev1: '1' }
    });
    writeFile(root, 'packages/depbad/src/index.ts', 'export {};\n');
    makePkg(root, 'packages/deparr', {
      name: 'deparr',
      dependencies: ['a'],
      devDependencies: 'nope'
    });
    writeFile(root, 'packages/deparr/src/index.ts', 'export {};\n');
    makePkg(root, 'apps/web', {
      name: '@scope/web',
      version: '2.0.0',
      exports: ['./dist/a.js', './dist/b.js'],
      optionalDependencies: { opt: '1' }
    });
    writeFile(root, 'apps/web/dist/b.ts', 'export {};\n');
    makePkg(root, 'tools', { name: 'tools-lib' });
    makeDir(root, 'tools/src');
    writeFile(root, 'tools/src/two-a.ts', 'export {};\n');
    writeFile(root, 'tools/src/two-b.ts', 'export {};\n');
    const reasons: string[] = [];

    const packages = loadWorkspacePackages(root, { reasons });

    expect(findPkg(packages, 'alpha')).toEqual({
      name: 'alpha',
      dir: 'packages/alpha',
      entryFile: 'packages/alpha/dist/index.ts',
      dependencyNames: ['dep', 'dev']
    });
    expect(findPkg(packages, 'beta')?.entryFile).toBe('packages/beta/dist/main.ts');
    expect(findPkg(packages, 'gamma')?.entryFile).toBe('packages/gamma/src/index.tsx');
    expect(findPkg(packages, 'delta')?.entryFile).toBe('packages/delta/dist/start.ts');
    expect(findPkg(packages, 'eps')?.entryFile).toBe('packages/eps/dist/values.ts');
    expect(findPkg(packages, 'back')?.entryFile).toBe('packages/back/dist/index.ts');
    expect(findPkg(packages, 'jsx')?.entryFile).toBe('packages/jsx/src/main.tsx');
    expect(findPkg(packages, 'typeonly')?.entryFile).toBe('packages/typeonly/src/real.ts');
    expect(findPkg(packages, 'single')?.entryFile).toBe('packages/single/src/only.ts');
    expect(findPkg(packages, 'ambig')?.entryFile).toBeNull();
    expect(findPkg(packages, 'nosrc')?.entryFile).toBeNull();
    expect(findPkg(packages, 'depbad')?.dependencyNames).toEqual(['dev1']);
    expect(findPkg(packages, 'deparr')?.dependencyNames).toEqual([]);
    expect(findPkg(packages, '@scope/web')?.entryFile).toBe('apps/web/dist/b.ts');
    expect(findPkg(packages, '@scope/web')?.dependencyNames).toEqual([]);
    expect(findPkg(packages, 'tools-lib')?.entryFile).toBeNull();
    expect(findPkg(packages, 'badjson')).toBeUndefined();
    expect(findPkg(packages, 'noname')).toBeUndefined();
    expect(findPkg(packages, 'emptyname')).toBeUndefined();
    expect(
      reasons.some((reason) =>
        reason.startsWith('packages/badjson/package.json could not be read as JSON: ')
      )
    ).toBe(true);
    expect(
      reasons.some((reason) =>
        reason.startsWith('packages/dirmanifest/package.json could not be read as JSON: ')
      )
    ).toBe(true);
    expect(reasons).toContain(
      'packages/noname/package.json has no package name; skipped as a workspace package'
    );
    expect(reasons).toContain(
      'packages/emptyname/package.json has no package name; skipped as a workspace package'
    );
    expect(reasons).toContain(
      'workspace glob "packages/*/nested" has a shape this resolver does not expand; skipped'
    );
    expect(reasons).toContain(
      'workspace glob "*/*" has a shape this resolver does not expand; skipped'
    );
    expect(
      reasons.some((reason) =>
        reason.startsWith(`workspace directory ${join(root, 'missing')} could not be read`)
      )
    ).toBe(true);
    expect(
      reasons.some(
        (reason) =>
          reason.startsWith('workspace directory ') &&
          reason.includes(join('packages', 'nosrc', 'src')) &&
          reason.includes('could not be read')
      )
    ).toBe(true);
    expect(
      reasons.some(
        (reason) =>
          reason.startsWith('workspace directory ') &&
          reason.includes(join('tools', 'src')) &&
          reason.includes('could not be read')
      )
    ).toBe(false);
  });
});

describe('integration — discovery fallback sources and edge globs', () => {
  it('when pnpm-workspace.yaml is a directory, should warn and fall back to root workspaces', () => {
    // given: a directory named pnpm-workspace.yaml plus a root workspaces object
    // when: loadWorkspacePackages runs
    // then: the pnpm read error is recorded and the root workspaces glob expands
    const root = makeRoot();
    makeDir(root, 'pnpm-workspace.yaml');
    makePkg(root, '', { name: 'root-pkg', workspaces: { packages: ['apps/*', 7] } });
    makePkg(root, 'apps/web', { name: 'web' });
    writeFile(root, 'apps/web/src/index.ts', 'export {};\n');
    const reasons: string[] = [];

    const packages = loadWorkspacePackages(root, { reasons });

    expect(packages.map((pkg) => pkg.name)).toEqual(['web']);
    expect(packages[0]?.entryFile).toBe('apps/web/src/index.ts');
    expect(
      reasons.some((reason) => reason.startsWith('pnpm-workspace.yaml could not be read'))
    ).toBe(true);
  });

  it('when the pnpm list ends early or is empty, should fall through to root workspaces', () => {
    // given: an empty pnpm packages list and a root workspaces array
    // when: loadWorkspacePackages runs
    // then: the root array wins and non-package literals are skipped
    const root = makeRoot();
    writeFile(root, 'pnpm-workspace.yaml', 'packages:\n');
    makePkg(root, '', { name: 'root-pkg', workspaces: ['apps/web', 'apps/absent'] });
    makePkg(root, 'apps/web', { name: 'web' });
    writeFile(root, 'apps/web/src/index.ts', 'export {};\n');

    const packages = loadWorkspacePackages(root);

    expect(packages.map((pkg) => pkg.name)).toEqual(['web']);
  });

  it('when a pnpm list contains a non-item line, should stop reading further globs', () => {
    // given: a pnpm list with a non-list line before a second glob
    // when: loadWorkspacePackages runs
    // then: only globs before the break are expanded
    const root = makeRoot();
    writeFile(
      root,
      'pnpm-workspace.yaml',
      'packages:\n  - packages/a\n  not-an-item\n  - packages/ignored\n'
    );
    makePkg(root, 'packages/a', { name: 'a' });
    writeFile(root, 'packages/a/src/index.ts', 'export {};\n');
    makePkg(root, 'packages/ignored', { name: 'ignored' });
    writeFile(root, 'packages/ignored/src/index.ts', 'export {};\n');

    const packages = loadWorkspacePackages(root);

    expect(packages.map((pkg) => pkg.name)).toEqual(['a']);
  });

  it('when the root workspaces glob is empty, should resolve the root package itself', () => {
    // given: a root package.json whose workspaces list holds an empty string
    // when: loadWorkspacePackages runs
    // then: the root directory is returned with its single source entry
    const root = makeRoot();
    makePkg(root, '', { name: 'root-ws', workspaces: [''] });
    writeFile(root, 'src/index.ts', 'export {};\n');

    const packages = loadWorkspacePackages(root);

    expect(packages).toEqual([
      {
        name: 'root-ws',
        dir: '.',
        entryFile: 'src/index.ts',
        dependencyNames: []
      }
    ]);
  });

  it('when the root manifest is missing or broken, should return no packages with reasons', () => {
    // given: an empty project, then a project with corrupt root JSON
    // when: loadWorkspacePackages runs
    // then: the empty project yields nothing and corrupt JSON is reported
    const emptyRoot = makeRoot();
    expect(loadWorkspacePackages(emptyRoot)).toEqual([]);

    const badRoot = makeRoot();
    writeFile(badRoot, 'package.json', '{oops');
    const reasons: string[] = [];
    expect(loadWorkspacePackages(badRoot, { reasons })).toEqual([]);
    expect(reasons.some((reason) => reason.startsWith('root package.json could not be read'))).toBe(
      true
    );
  });

  it('when root workspaces has unsupported shapes, should return no packages', () => {
    // given: workspaces values that are a string, object without packages, null or missing
    // when: loadWorkspacePackages runs for each
    // then: none of them yields a package or a reason
    for (const workspaces of ['apps/*', { nohoist: ['x'] }, null, undefined]) {
      const root = makeRoot();
      makePkg(root, '', { name: 'root', workspaces });
      const reasons: string[] = [];
      expect(loadWorkspacePackages(root, { reasons })).toEqual([]);
      expect(reasons).toEqual([]);
    }
  });
});

describe('behavior — specifier parsing and deepest owner selection', () => {
  it('when a specifier is relative, absolute or builtin, should return null', () => {
    // given: relative, absolute and node builtin specifiers
    // when: packageNameOfSpecifier runs on each
    // then: every non-package specifier yields null
    for (const specifier of ['.', './local', '../up', '/abs/path', 'node:fs']) {
      expect(packageNameOfSpecifier(specifier)).toBeNull();
    }
  });

  it('when a specifier names a scoped or bare package, should return the package name', () => {
    // given: scoped and bare module specifiers including malformed scoped shapes
    // when: packageNameOfSpecifier runs on each
    // then: the package portion is extracted or null when incomplete
    expect(packageNameOfSpecifier('@scope/pkg/sub')).toBe('@scope/pkg');
    expect(packageNameOfSpecifier('@scope/pkg')).toBe('@scope/pkg');
    expect(packageNameOfSpecifier('@scope')).toBeNull();
    expect(packageNameOfSpecifier('@scope/')).toBeNull();
    expect(packageNameOfSpecifier('@scope//pkg')).toBe('@scope/pkg');
    expect(packageNameOfSpecifier('lodash/fp')).toBe('lodash');
    expect(packageNameOfSpecifier('lodash')).toBe('lodash');
    expect(packageNameOfSpecifier('')).toBeNull();
    expect(packageNameOfSpecifier('///')).toBeNull();
  });

  it('when packages are nested or duplicated, should pick the deepest containing owner', () => {
    // given: outer, inner and duplicate-dir workspace packages
    // when: ownerPackageFor locates a nested file, an outside file and a tie
    // then: the deepest directory wins and the first duplicate wins the tie
    const root = makeRoot();
    const outer: WorkspacePackage = {
      name: 'outer',
      dir: 'packages',
      entryFile: null,
      dependencyNames: []
    };
    const inner: WorkspacePackage = {
      name: 'inner',
      dir: 'packages/a',
      entryFile: null,
      dependencyNames: []
    };
    const duplicate: WorkspacePackage = {
      name: 'outer2',
      dir: 'packages',
      entryFile: null,
      dependencyNames: []
    };
    const packages = [outer, inner, duplicate];

    expect(ownerPackageFor(packages, 'packages/a/src/x.ts', root)).toBe(inner);
    expect(ownerPackageFor(packages, 'packages/root.ts', root)).toBe(outer);
    expect(ownerPackageFor(packages, 'elsewhere/x.ts', root)).toBeNull();
    expect(ownerPackageFor([duplicate, outer], 'packages/a/x.ts', root)).toBe(duplicate);
  });
});
