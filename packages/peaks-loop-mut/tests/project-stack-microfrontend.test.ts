// packages/peaks-loop-mut/tests/project-stack-microfrontend.test.ts
//
// Micro-frontend umbrella detection: sibling qiankun apps with a host main
// app that is itself a pnpm monorepo, plus the negative (no qiankun signal).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { detectMicroFrontend, discoverProjectStack } from '../src/index.js';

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

function umbrellaFixture(): string {
  const root = tempDir('stack-micro-');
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

describe('Scenario: behavior — micro-frontend umbrella', () => {
  it('when sibling apps declare qiankun and a host registers micro apps, should detect the umbrella', () => {
    // given: a platform-web-like umbrella with no root package.json
    const root = umbrellaFixture();

    // when: the stack and micro-frontend are discovered
    const stack = discoverProjectStack({ projectRoot: root });

    // then: the host is mainApp, qiankun apps are listed with evidence, and nested ui is found
    expect(stack.microFrontend).not.toBeNull();
    expect(stack.microFrontend?.mainApp).toBe('platform-web-main');
    expect(stack.microFrontend?.apps).toEqual(['platform-web-main', 'platform-web-rag']);
    expect(stack.microFrontend?.qiankunApps).toEqual(['platform-web-main', 'platform-web-rag']);
    expect(stack.microFrontend?.evidence).toEqual(
      expect.arrayContaining([
        'platform-web-main/package.json:qiankun',
        'platform-web-main/src/app.ts:registerMicroApps',
        'platform-web-rag/package.json:qiankun'
      ])
    );
    expect(stack.hasRootPackageJson).toBe(false);
    expect(stack.languages).toContain('typescript');
    expect(stack.frameworks).toContain('react');
    expect(stack.areas.map((area) => area.path)).toContain('platform-web-main/packages/shared/ui');
  });

  it('when two child apps have no qiankun or registerMicroApps signal, should report null', () => {
    // given: two plain React child packages with no micro-frontend signal
    const root = tempDir('stack-micro-negative-');
    writeFile(
      root,
      'app-a/package.json',
      JSON.stringify({ name: 'app-a', dependencies: { react: '18' } })
    );
    writeFile(
      root,
      'app-b/package.json',
      JSON.stringify({ name: 'app-b', dependencies: { react: '18' } })
    );
    writeFile(root, 'app-a/src/App.tsx', 'export const App = () => null;\n');
    writeFile(root, 'app-b/src/App.tsx', 'export const App = () => null;\n');

    // when: detection runs directly and through stack discovery
    const info = detectMicroFrontend(root);
    const stack = discoverProjectStack({ projectRoot: root });

    // then: both report no micro-frontend
    expect(info).toBeNull();
    expect(stack.microFrontend).toBeNull();
  });
});
