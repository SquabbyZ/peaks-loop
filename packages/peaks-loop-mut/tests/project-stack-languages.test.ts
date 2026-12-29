// packages/peaks-loop-mut/tests/project-stack-languages.test.ts
//
// Stack discovery for single-language backends and mixed root+web layouts
// (Dify: root Python + web React/Next; new-api: root Go + web React).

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

describe('Scenario: behavior — single-language backends', () => {
  it('when only go modules and Go sources exist, should report one root Go area', () => {
    // given: a pure Go project with gin
    const root = tempDir('stack-go-');
    writeFile(root, 'go.mod', 'module demo\n\nrequire github.com/gin-gonic/gin v1.9.0\n');
    writeFile(root, 'main.go', 'package main\nfunc main() {}\n');

    // when: the stack is discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: the root Go area carries the gin framework and no node package
    expect(stack.areas).toHaveLength(1);
    expect(stack.areas[0]).toMatchObject({
      path: '',
      ecosystem: 'go',
      language: 'go',
      manifests: ['go.mod'],
      packageManager: 'go-modules',
      frameworks: ['gin']
    });
    expect(stack.hasRootPackageJson).toBe(false);
    expect(stack.hasSources).toBe(true);
    expect(stack.languages).toEqual(['go']);
  });

  it('when only Python manifests and sources exist, should report one Python area with fastapi', () => {
    // given: a pure Python project with a fastapi dependency
    const root = tempDir('stack-python-');
    writeFile(root, 'pyproject.toml', '[project]\ndependencies = ["fastapi>=0.110"]\n');
    writeFile(root, 'app.py', 'from fastapi import FastAPI\n');

    // when: the stack is discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: the root area is python with fastapi and bounded source counting
    expect(stack.areas).toHaveLength(1);
    expect(stack.areas[0]).toMatchObject({
      path: '',
      ecosystem: 'python',
      language: 'python',
      manifests: ['pyproject.toml'],
      packageManager: 'pyproject',
      frameworks: ['fastapi']
    });
    expect(stack.hasRootPackageJson).toBe(false);
    expect(stack.hasSources).toBe(true);
    expect(stack.sourceFileCount).toBeGreaterThanOrEqual(1);
  });
});

describe('Scenario: behavior — pure Rust backend', () => {
  it('when only Rust manifests and sources exist, should report one Rust area with axum', () => {
    // given: a pure Rust crate using axum
    const root = tempDir('stack-rust-');
    writeFile(root, 'Cargo.toml', '[package]\nname = "demo"\n\n[dependencies]\naxum = "0.7"\n');
    writeFile(root, 'src/main.rs', 'fn main() {}\n');

    // when: the stack is discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: the root area is rust with cargo and axum
    expect(stack.areas).toHaveLength(1);
    expect(stack.areas[0]).toMatchObject({
      path: '',
      ecosystem: 'rust',
      language: 'rust',
      packageManager: 'cargo',
      frameworks: ['axum']
    });
    expect(stack.hasRootPackageJson).toBe(false);
    expect(stack.hasSources).toBe(true);
  });
});

function difyFixture(): string {
  const root = tempDir('stack-dify-');
  writeFile(root, 'pyproject.toml', 'dependencies = ["flask", "fastapi"]\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { next: '14.0.0', react: '18.0.0' } })
  );
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function newApiFixture(): string {
  const root = tempDir('stack-new-api-');
  writeFile(root, 'go.mod', 'module new-api\n\nrequire github.com/gin-gonic/gin v1.9.0\n');
  writeFile(root, 'main.go', 'package main\nfunc main() {}\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { react: '18' } })
  );
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

describe('Scenario: behavior — root backend with web subdirectory', () => {
  it('when a Dify-like layout has root Python plus web React/Next, should report both areas', () => {
    // given: root pyproject with flask+fastapi and web/ Next+React
    const root = difyFixture();

    // when: the stack is discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: both the root python area and the web node area are present
    expect(stack.areas.map((area) => area.path)).toEqual(['', 'web']);
    expect(stack.areas[0]).toMatchObject({
      ecosystem: 'python',
      frameworks: ['fastapi', 'flask']
    });
    expect(stack.areas[1]).toMatchObject({
      ecosystem: 'node',
      language: 'typescript',
      frameworks: ['react', 'web']
    });
    expect(stack.languages).toEqual(['python', 'typescript']);
    expect(stack.frameworks).toEqual(['fastapi', 'flask', 'react', 'web']);
    expect(stack.hasRootPackageJson).toBe(false);
  });

  it('when a new-api-like layout has root Go plus web React, should report both areas', () => {
    // given: root go.mod plus web/package.json react and a tsx entry
    const root = newApiFixture();

    // when: the stack is discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: go + node areas are discovered with their frameworks
    expect(stack.areas.map((area) => area.path)).toEqual(['', 'web']);
    expect(stack.areas[0]).toMatchObject({ ecosystem: 'go', frameworks: ['gin'] });
    expect(stack.areas[1]).toMatchObject({ ecosystem: 'node', frameworks: ['react'] });
    expect(stack.languages).toEqual(['go', 'typescript']);
    expect(stack.frameworks).toEqual(['gin', 'react']);
  });
});
