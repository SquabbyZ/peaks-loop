// tests/unit/services/scan/libraries-service.test.ts
//
// Library inventory scan across single-package and monorepo projects: scope
// tallies, sorting, workspace provenance, nested workspace discovery, warning
// text, and invalid/missing manifest handling.
//
// Dimensions covered: behavior, integration, render (report shape).
// Omitted: a11y — returns a structured report and warning strings; no CLI exit
// code or rendered user-facing surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { scanLibraries } from '../../../../src/services/scan/libraries-service.js';

declareDimensions(
  'tests/unit/services/scan/libraries-service.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns a structured report and warning strings; no CLI or render surface'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-scan-libs-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): void {
  const abs = join(root, ...rel.split('/'));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function writePkg(root: string, relDir: string, manifest: unknown): string {
  const rel = relDir.length === 0 ? 'package.json' : `${relDir}/package.json`;
  writeFile(root, rel, typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return join(
    root,
    ...(relDir.length === 0 ? ['package.json'] : relDir.split('/').concat('package.json'))
  );
}

describe('integration — single-package mode', () => {
  it('when package.json declares every scope, should tally, sort and parse majors', async () => {
    // given: a single package with dependency entries across all four scopes
    // when: scanLibraries runs
    // then: entries sort by name then scope order and majors are parsed
    const root = makeRoot();
    writePkg(root, '', {
      name: 'single',
      version: '1.0.0',
      dependencies: { zeta: '^1.2.3', alpha: 'workspace:*' },
      devDependencies: { alpha: '2.0.0' },
      peerDependencies: { peer: '>=3.0.0' },
      optionalDependencies: { opt: '~4.5.6' }
    });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(5);
    expect(report.byScope).toEqual({
      dependencies: 2,
      devDependencies: 1,
      peerDependencies: 1,
      optionalDependencies: 1
    });
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.libraries.map((entry) => [entry.name, entry.scope, entry.major])).toEqual([
      ['alpha', 'dependencies', null],
      ['alpha', 'devDependencies', 2],
      ['opt', 'optionalDependencies', 4],
      ['peer', 'peerDependencies', 3],
      ['zeta', 'dependencies', 1]
    ]);
    expect(report.libraries.every((entry) => entry.ecosystem === 'npm')).toBe(true);
    expect(Number.isNaN(Date.parse(report.scannedAt))).toBe(false);
  });

  it('when package.json is missing, should warn and return an empty report', async () => {
    // given: an empty project root with no package.json
    // when: scanLibraries runs
    // then: a soft warning is reported with zero counts
    const root = makeRoot();

    const report = await scanLibraries({ projectRoot: root });

    expect(report.libraries).toEqual([]);
    expect(report.totalCount).toBe(0);
    expect(report.byScope).toEqual({
      dependencies: 0,
      devDependencies: 0,
      peerDependencies: 0,
      optionalDependencies: 0
    });
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual(['package.json not found; nothing to scan.']);
  });

  it('when package.json is invalid JSON, should warn and return an empty report', async () => {
    // given: a root package.json that cannot be parsed
    // when: scanLibraries runs
    // then: the warning names the parse failure and counts stay zero
    const root = makeRoot();
    writeFile(root, 'package.json', '{not valid json');

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(0);
    expect(report.libraries).toEqual([]);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/^package\.json is not valid JSON: .+/);
  });

  it('when package.json has no dependency blocks, should return an empty valid report', async () => {
    // given: a valid package.json with no dependency fields
    // when: scanLibraries runs
    // then: the report has no entries or warnings
    const root = makeRoot();
    writePkg(root, '', { name: 'empty-deps' });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(0);
    expect(report.warnings).toEqual([]);
  });
});

describe('integration — monorepo mode', () => {
  it('when pnpm workspaces and root exist, should aggregate and list provenance', async () => {
    // given: a pnpm monorepo with root, child packages, a nested package and loose files
    // when: scanLibraries runs
    // then: aggregate entries and per-workspace provenance reflect every package
    const root = makeRoot();
    writePkg(root, '', {
      name: 'root',
      version: '1.0.0',
      dependencies: { rootdep: '^1' }
    });
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    const pkgA = writePkg(root, 'packages/a', {
      name: 'a',
      version: '0.1.0',
      dependencies: { b: 'workspace:*' },
      devDependencies: { x: '^2' }
    });
    writeFile(root, 'packages/a/README.md', 'readme');
    mkdirSync(join(root, 'packages', 'a', 'emptydir'), { recursive: true });
    const pkgNested = writePkg(root, 'packages/a/nested', {
      name: 'a-nested',
      dependencies: { n: '^3' }
    });
    const pkgB = writePkg(root, 'packages/b', { name: 'b' });
    const pkgC = writePkg(root, 'packages/c', { version: '1' });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(4);
    expect(report.byScope).toEqual({
      dependencies: 3,
      devDependencies: 1,
      peerDependencies: 0,
      optionalDependencies: 0
    });
    expect(report.libraries.map((entry) => entry.name)).toEqual(['b', 'n', 'rootdep', 'x']);
    expect(report.warnings).toEqual([]);
    expect(report.workspaces).toHaveLength(4);
    expect(report.workspaces).toEqual(
      expect.arrayContaining([
        { path: pkgA, name: 'a', version: '0.1.0', count: 2 },
        { path: pkgNested, name: 'a-nested', count: 1 },
        { path: pkgB, name: 'b', count: 0 },
        { path: pkgC, version: '1', count: 0 }
      ])
    );
    const entryC = report.workspaces.find((entry) => entry.path === pkgC);
    expect(entryC).not.toHaveProperty('name');
  });

  it('when pnpm workspaces exist without a root package.json, should scan without root', async () => {
    // given: a pnpm workspace project whose root package.json is absent
    // when: scanLibraries runs
    // then: the workspace package is scanned and listed as provenance
    const root = makeRoot();
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    const pkgA = writePkg(root, 'packages/a', { name: 'a', dependencies: { d: '1' } });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(1);
    expect(report.workspaces).toEqual([{ path: pkgA, name: 'a', count: 1 }]);
    expect(report.warnings).toEqual([]);
  });

  it('when a workspace package.json is invalid JSON, should warn with posix separators', async () => {
    // given: a pnpm workspace package whose package.json is corrupt
    // when: scanLibraries runs
    // then: one warning names the normalized path and the package contributes nothing
    const root = makeRoot();
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    const badPath = writePkg(root, 'packages/bad', '{oops');

    const report = await scanLibraries({ projectRoot: root });

    const expected = badPath.split(sep).join('/');
    expect(report.warnings).toHaveLength(1);
    expect((report.warnings[0] ?? '').startsWith(`${expected} is not valid JSON: `)).toBe(true);
    expect(report.workspaces).toEqual([]);
    expect(report.totalCount).toBe(0);
  });

  it('when the root workspace glob matches the root itself, should dedupe the root manifest', async () => {
    // given: a root package.json whose workspaces list is ["."]
    // when: scanLibraries runs
    // then: the root manifest is scanned once and no workspace entry is listed
    const root = makeRoot();
    writePkg(root, '', { name: 'root', workspaces: ['.'] });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(0);
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  it('when a lerna manifest has no packages, should fall back to single-package mode', async () => {
    // given: a root package.json plus a lerna.json with an empty packages list
    // when: scanLibraries runs
    // then: workspace discovery reports lerna with no paths and the root package is scanned
    const root = makeRoot();
    writePkg(root, '', { name: 'root', dependencies: { x: '1' } });
    writeFile(root, 'lerna.json', '{"packages":[]}');

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(1);
    expect(report.libraries[0]?.name).toBe('x');
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual([]);
  });
});

describe('render — library report shape', () => {
  it('when a single package is scanned, should include projectRoot and timestamp keys', async () => {
    // given: a valid single package project
    // when: scanLibraries returns
    // then: the report exposes the documented top-level fields
    const root = makeRoot();
    writePkg(root, '', { name: 'shape', dependencies: { dep: '^1.0.0' } });

    const report = await scanLibraries({ projectRoot: root });

    expect(Object.keys(report).sort()).toEqual([
      'byScope',
      'libraries',
      'projectRoot',
      'scannedAt',
      'totalCount',
      'warnings',
      'workspaces'
    ]);
    expect(report.projectRoot).toBe(root);
    expect(report.libraries[0]).toEqual({
      name: 'dep',
      version: '^1.0.0',
      major: 1,
      scope: 'dependencies',
      ecosystem: 'npm'
    });
  });
});

describe('behavior — warning text edges', () => {
  it('when package.json parses to an empty object, should report zero counts and no warnings', async () => {
    // given: a package.json containing only an empty JSON object
    // when: scanLibraries runs
    // then: every scope block is skipped and the report is clean
    const root = makeRoot();
    writePkg(root, '', {});

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(0);
    expect(report.byScope).toEqual({
      dependencies: 0,
      devDependencies: 0,
      peerDependencies: 0,
      optionalDependencies: 0
    });
    expect(report.warnings).toEqual([]);
  });
});
