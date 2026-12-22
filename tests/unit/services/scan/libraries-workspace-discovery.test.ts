// tests/unit/services/scan/libraries-workspace-discovery.test.ts
//
// Workspace discovery for the library inventory: the hand-rolled
// `pnpm-workspace.yaml` parser, the glob expander, and the manifest-source
// precedence (pnpm-workspace → package.json workspaces → lerna.json).
//
// Dimensions covered: render (returned path lists + source tags), behavior
// (parser and glob edge cases, warnings), integration (real temp filesystem).
// a11y omitted: this module returns structured paths and warning strings; it
// has no CLI exit code or user-facing rendering surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  discoverWorkspacePackageJsons,
  expandWorkspaceGlobs,
  parsePnpmWorkspaceYaml
} from '../../../../src/services/scan/libraries-workspace-discovery.js';

declareDimensions(
  'tests/unit/services/scan/libraries-workspace-discovery.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'no CLI exit code or user-facing text; returns paths and warnings' }]
);

const roots: string[] = [];

function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-ws-discovery-'));
  roots.push(dir);
  return dir;
}

function writeFile(root: string, rel: string, content: string): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

function makePackage(root: string, relDir: string): string {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  return writeFile(root, join(relDir, 'package.json'), '{"name":"pkg"}');
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (!root) continue;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; tmp dir is reapable either way.
    }
  }
});

describe('(render) parsePnpmWorkspaceYaml returns the packages list', () => {
  it('when the yaml lists quoted and unquoted items, should return each value in order', () => {
    // given: a workspace yaml with a comment, trailing comments and another key
    // when: the parser runs
    // then: only the packages list items are returned, comments stripped
    const content = [
      '# workspace config',
      'packages:   # the list',
      "  - 'packages/*'",
      '  - "apps/web"',
      '  - tools',
      '  - packages/hermes-agent/* # trailing',
      '',
      'onlyBuiltDependencies:',
      '  - esbuild'
    ].join('\n');

    expect(parsePnpmWorkspaceYaml(content)).toEqual([
      'packages/*',
      'apps/web',
      'tools',
      'packages/hermes-agent/*'
    ]);
  });

  it('when lines use CRLF endings, should parse the same list', () => {
    // given: a CRLF-encoded workspace yaml
    // when: the parser runs
    // then: items are returned without carriage returns
    const content = 'packages:\r\n  - packages/*\r\n  - apps/web\r\n';

    expect(parsePnpmWorkspaceYaml(content)).toEqual(['packages/*', 'apps/web']);
  });

  it('when the packages list is empty but followed by another key, should return an empty list', () => {
    // given: `packages:` immediately followed by an unindented key
    // when: the parser runs
    // then: the list is empty and parsing stops
    const content = 'packages:\nallowBuilds:\n  - esbuild';

    expect(parsePnpmWorkspaceYaml(content)).toEqual([]);
  });

  it('when the list indentation changes mid-list, should stop at the first differing indent', () => {
    // given: a nested line whose indent differs from the first item
    // when: the parser runs
    // then: only items before the indent change are kept
    const content = 'packages:\n  - packages/*\n    - nested/thing\n  - apps/*';

    expect(parsePnpmWorkspaceYaml(content)).toEqual(['packages/*']);
  });

  it('when a non-list line appears at the same indent, should stop parsing the list', () => {
    // given: a list item block followed by a map entry at the same indent
    // when: the parser runs
    // then: items before the map entry are kept
    const content = 'packages:\n  - libs/a\n  - libs/b\n  metadata:\n    - x';

    expect(parsePnpmWorkspaceYaml(content)).toEqual(['libs/a', 'libs/b']);
  });

  it('when the document has no packages key, should return an empty list', () => {
    // given: a workspace yaml with only unrelated keys
    // when: the parser runs
    // then: nothing is returned
    const content = 'catalog:\n  react: 18\npackages:foo\n  packages:\n    - libs/a';

    expect(parsePnpmWorkspaceYaml(content)).toEqual([]);
  });

  it('when the content is empty, should return an empty list', () => {
    // given: an empty document
    // when: the parser runs
    // then: nothing is returned
    expect(parsePnpmWorkspaceYaml('')).toEqual([]);
  });
});

describe('(behavior) expandWorkspaceGlobs resolves literals and wildcards', () => {
  it('when a literal glob points at a package dir, should include its package.json', async () => {
    // given: a literal workspace directory with a package.json
    // when: the globs expand
    // then: the absolute package.json path is returned
    const root = makeRoot();
    const pkg = makePackage(root, 'apps/web');
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['apps/web'], warnings);

    expect(result).toEqual([pkg]);
    expect(warnings).toEqual([]);
  });

  it('when a literal glob points at a missing or package-less dir, should ignore it', async () => {
    // given: one missing directory and one directory without package.json
    // when: the globs expand
    // then: neither contributes a path
    const root = makeRoot();
    mkdirSync(join(root, 'tools'), { recursive: true });
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['apps/missing', 'tools'], warnings);

    expect(result).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('when a wildcard glob scans a parent dir, should keep only child dirs with package.json', async () => {
    // given: two package dirs, a loose file and a package-less dir
    // when: the glob `packages/*` expands
    // then: only the two package.json paths are returned, sorted
    const root = makeRoot();
    const a = makePackage(root, 'packages/a');
    const b = makePackage(root, 'packages/b');
    writeFile(root, 'packages/file.txt', 'x');
    mkdirSync(join(root, 'packages/emptydir'), { recursive: true });
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['packages/*'], warnings);

    expect(result).toEqual([a, b].sort());
    expect(warnings).toEqual([]);
  });

  it('when a wildcard glob has a trailing wildcard after a subdir, should expand that subdir', async () => {
    // given: packages nested under a multi-segment prefix
    // when: the glob `packages/hermes-agent/*` expands
    // then: the nested package paths are returned
    const root = makeRoot();
    const one = makePackage(root, 'packages/hermes-agent/one');
    const two = makePackage(root, 'packages/hermes-agent/two');
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['packages/hermes-agent/*'], warnings);

    expect(result).toEqual([one, two].sort());
    expect(warnings).toEqual([]);
  });

  it('when a wildcard is not the trailing segment, should warn and skip it', async () => {
    // given: a glob with a non-trailing wildcard
    // when: the globs expand
    // then: a warning is pushed and no path is returned
    const root = makeRoot();
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['packages/*/src'], warnings);

    expect(result).toEqual([]);
    expect(warnings).toEqual([
      'workspace glob "packages/*/src" has non-trailing wildcard; skipped.'
    ]);
  });

  it('when a glob has more than one wildcard segment, should warn and skip it', async () => {
    // given: a glob with two wildcard segments
    // when: the globs expand
    // then: a warning is pushed and no path is returned
    const root = makeRoot();
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['packages/*/*'], warnings);

    expect(result).toEqual([]);
    expect(warnings).toEqual([
      'workspace glob "packages/*/*" has more than one wildcard; skipped (unsupported).'
    ]);
  });

  it('when a wildcard parent directory does not exist or is a file, should return nothing without warning', async () => {
    // given: a missing parent and a parent path that is a regular file
    // when: both wildcard globs expand
    // then: no paths and no warnings result
    const root = makeRoot();
    writeFile(root, 'not-a-dir', 'x');
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['missing/*', 'not-a-dir/*', '/'], warnings);

    expect(result).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('when overlapping globs match the same package, should dedupe and sort the paths', async () => {
    // given: a literal glob and a wildcard glob matching the same package plus another
    // when: the globs expand
    // then: each package appears once in sorted order
    const root = makeRoot();
    const a = makePackage(root, 'packages/a');
    const b = makePackage(root, 'packages/b');
    const warnings: string[] = [];

    const result = await expandWorkspaceGlobs(root, ['packages/*', 'packages/a'], warnings);

    expect(result).toEqual([a, b].sort());
  });
});

describe('(integration) discoverWorkspacePackageJsons picks the first manifest source', () => {
  it('when pnpm-workspace.yaml has packages, should win over package.json and lerna', async () => {
    // given: all three manifests present
    // when: discovery runs
    // then: the pnpm workspace source wins
    const root = makeRoot();
    const pkg = makePackage(root, 'packages/a');
    makePackage(root, 'apps/web');
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    writeFile(root, 'package.json', '{"workspaces":["apps/*"]}');
    writeFile(root, 'lerna.json', '{"packages":["libs/*"]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('pnpm-workspace');
    expect(result.paths).toEqual([pkg]);
    expect(warnings).toEqual([]);
  });

  it('when pnpm-workspace.yaml has no packages list, should fall through to package.json', async () => {
    // given: a pnpm yaml with an empty packages list and a package.json workspaces array
    // when: discovery runs
    // then: the package.json source is used
    const root = makeRoot();
    const pkg = makePackage(root, 'apps/web');
    writeFile(root, 'pnpm-workspace.yaml', 'packages:\n');
    writeFile(root, 'package.json', '{"workspaces":["apps/*"]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('package-json-workspaces');
    expect(result.paths).toEqual([pkg]);
  });

  it('when package.json workspaces is an object with a packages array, should expand it', async () => {
    // given: an npm workspaces object form in package.json
    // when: discovery runs
    // then: the packages glob expands under the package-json source
    const root = makeRoot();
    const pkg = makePackage(root, 'apps/web');
    writeFile(root, 'package.json', '{"workspaces":{"packages":["apps/*"]}}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('package-json-workspaces');
    expect(result.paths).toEqual([pkg]);
  });

  it('when package.json has corrupt JSON or empty workspaces, should fall through to lerna', async () => {
    // given: a corrupt root package.json and a valid lerna.json
    // when: discovery runs
    // then: the lerna source is used
    const root = makeRoot();
    const pkg = makePackage(root, 'libs/a');
    writeFile(root, 'package.json', '{not json');
    writeFile(root, 'lerna.json', '{"packages":["libs/*"]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('lerna');
    expect(result.paths).toEqual([pkg]);
    expect(warnings).toEqual([]);
  });

  it('when package.json workspaces is an empty array, should skip it and use lerna', async () => {
    // given: an empty workspaces array and a valid lerna.json
    // when: discovery runs
    // then: the lerna source is used
    const root = makeRoot();
    const pkg = makePackage(root, 'libs/a');
    writeFile(root, 'package.json', '{"workspaces":[]}');
    writeFile(root, 'lerna.json', '{"packages":["libs/*"]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('lerna');
    expect(result.paths).toEqual([pkg]);
  });

  it('when package.json workspaces has an unsupported shape, should ignore it and return none', async () => {
    // given: workspaces values that are null, a string or an object without a packages array
    // when: discovery runs for each
    // then: none of them yields a workspace source
    const values = [null, 'apps/*', { nohoist: ['x'] }];
    for (const workspaces of values) {
      const root = makeRoot();
      writeFile(root, 'package.json', JSON.stringify({ workspaces }));
      const warnings: string[] = [];

      const result = await discoverWorkspacePackageJsons(root, warnings);

      expect(result).toEqual({ paths: [], source: null });
      expect(warnings).toEqual([]);
    }
  });

  it('when lerna.json carries a non-string package entry, should ignore lerna and return none', async () => {
    // given: lerna.json with a mixed-type packages array
    // when: discovery runs
    // then: no source wins
    const root = makeRoot();
    writeFile(root, 'lerna.json', '{"packages":["libs/a", 7]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result).toEqual({ paths: [], source: null });
    expect(warnings).toEqual([]);
  });

  it('when lerna.json is unreadable JSON, should warn and return no source', async () => {
    // given: a malformed lerna.json
    // when: discovery runs
    // then: a lerna warning is recorded and no source wins
    const root = makeRoot();
    writeFile(root, 'lerna.json', '{broken');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result).toEqual({ paths: [], source: null });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('lerna.json present but unreadable');
  });

  it('when lerna.json declares an empty packages array, should report the lerna source with no paths', async () => {
    // given: lerna.json with `packages: []`
    // when: discovery runs
    // then: lerna wins with an empty path list
    const root = makeRoot();
    writeFile(root, 'lerna.json', '{"packages":[]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result).toEqual({ paths: [], source: 'lerna' });
    expect(warnings).toEqual([]);
  });

  it('when pnpm-workspace.yaml is a directory, should warn and fall through to the next source', async () => {
    // given: a directory named pnpm-workspace.yaml and a package.json with workspaces
    // when: discovery runs
    // then: the pnpm read failure is warned and package.json wins
    const root = makeRoot();
    const pkg = makePackage(root, 'apps/web');
    mkdirSync(join(root, 'pnpm-workspace.yaml'), { recursive: true });
    writeFile(root, 'package.json', '{"workspaces":["apps/*"]}');
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result.source).toBe('package-json-workspaces');
    expect(result.paths).toEqual([pkg]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('pnpm-workspace.yaml present but unreadable');
  });

  it('when no workspace manifest exists, should return an empty result with a null source', async () => {
    // given: an empty project root
    // when: discovery runs
    // then: no paths and no source are returned
    const root = makeRoot();
    const warnings: string[] = [];

    const result = await discoverWorkspacePackageJsons(root, warnings);

    expect(result).toEqual({ paths: [], source: null });
    expect(warnings).toEqual([]);
  });
});
