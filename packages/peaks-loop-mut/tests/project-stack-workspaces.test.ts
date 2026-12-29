// packages/peaks-loop-mut/tests/project-stack-workspaces.test.ts
//
// Workspace member expansion (pnpm workspace across node/python/rust), the
// peaks-loop-like TS CLI monorepo (tools helper must be skipped), and the
// bounded nested walk depth.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { discoverProjectStack } from '../src/index.js';

const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, rel: string, body: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Scenario: behavior — pnpm workspace spanning ecosystems', () => {
  it('when a pnpm workspace lists node, python and rust members, should surface every area', () => {
    // given: a monorepo with apps/*, services/* and crates/*
    // when: the stack is discovered
    // then: each member becomes its own area with merged aggregates
    const root = tempDir('stack-pnpm-mono-');
    writeFile(
      root,
      'package.json',
      JSON.stringify({ name: 'mono', private: true, packageManager: 'pnpm@12.11.2' })
    );
    writeFile(
      root,
      'pnpm-workspace.yaml',
      "packages:\n  - 'apps/*'\n  - 'services/*'\n  - 'crates/*'\n"
    );
    writeFile(
      root,
      'apps/web/package.json',
      JSON.stringify({
        name: 'web',
        dependencies: { react: '18' },
        devDependencies: { typescript: '5' }
      })
    );
    writeFile(root, 'services/api/pyproject.toml', 'dependencies = ["fastapi"]\n');
    writeFile(
      root,
      'crates/core/Cargo.toml',
      '[package]\nname = "core"\n\n[dependencies]\nserde = "1"\n'
    );

    const stack = discoverProjectStack({ projectRoot: root });

    expect(stack.areas.map((area) => area.path)).toEqual([
      '',
      'apps/web',
      'crates/core',
      'services/api'
    ]);
    expect(stack.areas.map((area) => area.ecosystem)).toEqual(['node', 'node', 'rust', 'python']);
    expect(stack.languages).toEqual(expect.arrayContaining(['typescript', 'python', 'rust']));
    expect(stack.frameworks).toEqual(['react', 'fastapi']);
    expect(stack.packageManagers).toEqual(expect.arrayContaining(['pnpm', 'cargo', 'pyproject']));
  });
});

describe('Scenario: behavior — peaks-loop-like TypeScript CLI monorepo', () => {
  it('when a TS CLI monorepo has a tools helper go.mod, should skip tools and report only TS areas', () => {
    // given: root package.json with typescript+postcss, packages/* workspace, tools/helper go.mod
    // when: the stack is discovered
    // then: postcss is not frontend evidence and the skipped tools Go module is absent
    const root = tempDir('stack-peaks-like-');
    writeFile(
      root,
      'package.json',
      JSON.stringify({
        name: 'peaks-loop',
        bin: { peaks: './dist/cli.js' },
        devDependencies: { typescript: '^5', postcss: '^8' }
      })
    );
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    writeFile(
      root,
      'packages/a/package.json',
      JSON.stringify({ name: 'a', devDependencies: { typescript: '^5' } })
    );
    writeFile(
      root,
      'tools/helper/go.mod',
      'module helper\n\nrequire github.com/gin-gonic/gin v1.9.0\n'
    );

    const stack = discoverProjectStack({ projectRoot: root });

    expect(stack.areas.map((area) => area.path)).toEqual(['', 'packages/a']);
    expect(stack.languages).toEqual(['typescript']);
    expect(stack.frameworks).toEqual([]);
    expect(stack.areas.some((area) => area.ecosystem === 'go')).toBe(false);
  });
});

describe('Scenario: behavior — nested workspace skips excluded segments', () => {
  it('when a sub-app workspace glob expands examples/*, should not add the demo as an area', () => {
    // given: a sub-app with its own pnpm workspace glob over an excluded examples dir
    // when: the stack is discovered
    // then: only root and the sub-app are areas; the examples demo is skipped
    const root = tempDir('stack-nested-examples-');
    writeFile(root, 'package.json', JSON.stringify({ name: 'root' }));
    writeFile(root, 'apps/sub/package.json', JSON.stringify({ name: 'sub' }));
    writeFile(root, 'apps/sub/pnpm-workspace.yaml', "packages:\n  - 'examples/*'\n");
    writeFile(root, 'apps/sub/examples/demo/package.json', JSON.stringify({ name: 'demo' }));

    const stack = discoverProjectStack({ projectRoot: root });

    expect(stack.areas.map((area) => area.path)).toEqual(['', 'apps/sub']);
  });
});

describe('Scenario: behavior — bounded nested walk', () => {
  it('when manifests nest past maxDepth, should find in-bounds dirs and ignore deeper ones', () => {
    // given: apps/foo, deep/one/two, and deep/one/two/three package.json files
    // when: the stack is discovered with default and shallow depth
    // then: default maxDepth=3 finds depth-3 but not depth-4; maxDepth=2 stops earlier
    const root = tempDir('stack-depth-');
    writeFile(root, 'package.json', JSON.stringify({ name: 'root' }));
    writeFile(root, 'apps/foo/package.json', JSON.stringify({ name: 'foo' }));
    writeFile(root, 'deep/one/two/package.json', JSON.stringify({ name: 'two' }));
    writeFile(root, 'deep/one/two/three/package.json', JSON.stringify({ name: 'three' }));

    const deep = discoverProjectStack({ projectRoot: root });
    const shallow = discoverProjectStack({ projectRoot: root, maxDepth: 2 });

    expect(deep.areas.map((area) => area.path)).toEqual(['', 'apps/foo', 'deep/one/two']);
    expect(shallow.areas.map((area) => area.path)).toEqual(['', 'apps/foo']);
  });
});
