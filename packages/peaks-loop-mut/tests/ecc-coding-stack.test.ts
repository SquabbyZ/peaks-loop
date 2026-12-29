// packages/peaks-loop-mut/tests/ecc-coding-stack.test.ts
//
// Dynamic ECC coding selection against multi-language project shapes:
// Dify-like (root Python + web Next/React), new-api-like (root Go + web React)
// and a micro-frontend umbrella, both project-level and per-file filtered.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { detectEccCodingSelection } from '../src/index.js';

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

function difyFixture(): string {
  const root = tempDir('ecc-stack-dify-');
  writeFile(root, 'pyproject.toml', 'dependencies = ["flask", "fastapi"]\n');
  writeFile(root, 'app.py', 'from fastapi import FastAPI\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { next: '14', react: '18' } })
  );
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function newApiFixture(): string {
  const root = tempDir('ecc-stack-newapi-');
  writeFile(root, 'go.mod', 'module new-api\n\ngo 1.22\n');
  writeFile(root, 'main.go', 'package main\nfunc main() {}\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { react: '18' } })
  );
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function umbrellaFixture(): string {
  const root = tempDir('ecc-stack-umbrella-');
  writeFile(
    root,
    'platform-web-main/package.json',
    JSON.stringify({
      name: 'platform-web-main',
      dependencies: { react: '18', qiankun: '2', '@umijs/max': '4' }
    })
  );
  writeFile(root, 'platform-web-main/pnpm-workspace.yaml', "packages:\n  - 'packages/shared/*'\n");
  writeFile(
    root,
    'platform-web-main/packages/shared/ui/package.json',
    JSON.stringify({ name: 'ui', dependencies: { react: '18' } })
  );
  writeFile(root, 'platform-web-main/src/app.ts', 'registerMicroApps([]);\n');
  writeFile(
    root,
    'platform-web-rag/package.json',
    JSON.stringify({ name: 'platform-web-rag', dependencies: { react: '18', qiankun: '2' } })
  );
  writeFile(root, 'platform-web-rag/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

describe('Scenario: behavior — Dify-like project selection', () => {
  it('when resolved project-level, should report python+typescript and both framework sets', () => {
    // given: root Python (fastapi/flask) plus web Next/React
    // when: selection runs from the project root alone
    // then: both ecosystems and all frameworks are selected
    const projectRoot = difyFixture();
    const selection = detectEccCodingSelection({ projectRoot });
    expect(selection.languages).toEqual(['python', 'typescript']);
    expect(selection.frameworks).toEqual(['fastapi', 'flask', 'react', 'web']);
  });

  it('when a .py file is selected, should keep python frameworks and drop react/web', () => {
    // given: the Dify-like root
    // when: a Python file is selected
    // then: python + fastapi/flask only
    const projectRoot = difyFixture();
    const selection = detectEccCodingSelection({ files: ['app.py'], projectRoot });
    expect(selection.languages).toEqual(['python']);
    expect(selection.frameworks).toEqual(['fastapi', 'flask']);
  });

  it('when a .tsx file is selected, should keep react/web and drop python frameworks', () => {
    // given: the Dify-like root
    // when: a TSX file is selected
    // then: typescript + react/web only
    const projectRoot = difyFixture();
    const selection = detectEccCodingSelection({ files: ['web/src/App.tsx'], projectRoot });
    expect(selection.languages).toEqual(['typescript']);
    expect(selection.frameworks).toEqual(['react', 'web']);
  });
});

describe('Scenario: behavior — new-api-like project selection', () => {
  it('when resolved project-level, should report go+typescript and react', () => {
    // given: root Go plus web React
    // when: selection runs from the project root alone
    // then: go and typescript with react
    const projectRoot = newApiFixture();
    const selection = detectEccCodingSelection({ projectRoot });
    expect(selection.languages).toEqual(['go', 'typescript']);
    expect(selection.frameworks).toEqual(['react']);
  });

  it('when a .go file is selected, should keep go and drop react', () => {
    // given: the new-api-like root
    // when: a Go file is selected
    // then: go alone, no react
    const projectRoot = newApiFixture();
    const selection = detectEccCodingSelection({ files: ['main.go'], projectRoot });
    expect(selection.languages).toEqual(['go']);
    expect(selection.frameworks).toEqual([]);
  });

  it('when a .tsx file is selected, should keep typescript and react', () => {
    // given: the new-api-like root
    // when: a TSX file is selected
    // then: typescript + react
    const projectRoot = newApiFixture();
    const selection = detectEccCodingSelection({ files: ['web/src/App.tsx'], projectRoot });
    expect(selection.languages).toEqual(['typescript']);
    expect(selection.frameworks).toEqual(['react']);
  });
});

describe('Scenario: behavior — micro-frontend umbrella selection', () => {
  it('when resolved project-level, should report typescript/javascript and react', () => {
    // given: a platform-web-like umbrella with no root package.json
    // when: selection runs from the umbrella root alone
    // then: typescript first, javascript kept, react framework
    const projectRoot = umbrellaFixture();
    const selection = detectEccCodingSelection({ projectRoot });
    expect(selection.languages).toEqual(['typescript', 'javascript']);
    expect(selection.frameworks).toEqual(['react']);
  });

  it('when a .tsx file is selected, should keep typescript and react', () => {
    // given: the umbrella root
    // when: a TSX file is selected
    // then: typescript + react only
    const projectRoot = umbrellaFixture();
    const selection = detectEccCodingSelection({
      files: ['platform-web-rag/src/App.tsx'],
      projectRoot
    });
    expect(selection.languages).toEqual(['typescript']);
    expect(selection.frameworks).toEqual(['react']);
  });
});
