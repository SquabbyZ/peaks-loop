// tests/unit/services/standards/project-context-nested.test.ts
//
// Nested UI stack detection: Dify/new-api keep the front-end manifest under
// `web/package.json`, and a micro-frontend umbrella keeps it in its host app.
// `detectProjectContext` and `computeUiLibraryDispatchBlock` must read that
// manifest while a peaks-loop-like root (postcss only) stays `none`/null.
//
// Dimensions:
//   - behavior:    the chosen package dir and detected UI library / build tool
//   - integration: real temp project roots on disk
//   - render:      the `## Project stack` dispatch block
//   - a11y:        omitted — returns structured context and markdown; no error text or exit code

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { detectProjectContext } from '~/src/services/standards/project-context';
import { computeUiLibraryDispatchBlock } from '~/src/services/standards/ui-library-dispatch-block';

declareDimensions(
  'tests/unit/services/standards/project-context-nested.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'returns structured context and markdown; no error text or exit code'
    }
  ]
);

const roots: string[] = [];

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, body: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function nestedWebFixture(): string {
  const root = tempRoot('peaks-nested-web-');
  writeFile(root, 'pyproject.toml', 'dependencies = ["fastapi"]\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({
      name: 'web',
      dependencies: { antd: '^5.12.0', react: '^18.2.0' },
      devDependencies: { vite: '^5.0.0' }
    })
  );
  writeFile(root, 'web/vite.config.ts', 'export default {};');
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function umbrellaFixture(): string {
  const root = tempRoot('peaks-nested-umbrella-');
  writeFile(
    root,
    'platform-web-main/package.json',
    JSON.stringify({
      name: 'platform-web-main',
      dependencies: {
        antd: '^5.12.0',
        '@ant-design/pro-components': '^2.6.0',
        tailwindcss: '^3.4.0',
        react: '^18.2.0',
        '@umijs/max': '^4.0.0'
      }
    })
  );
  writeFile(root, 'platform-web-main/.umirc.ts', 'export default {};');
  writeFile(root, 'platform-web-main/src/app.ts', 'registerMicroApps([]);\n');
  writeFile(
    root,
    'platform-web-rag/package.json',
    JSON.stringify({
      name: 'platform-web-rag',
      dependencies: { react: '^18.0.0', qiankun: '^2.0.0' }
    })
  );
  writeFile(root, 'platform-web-rag/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function peaksLoopLikeFixture(): string {
  const root = tempRoot('peaks-nested-self-');
  writeFile(
    root,
    'package.json',
    JSON.stringify({
      name: 'peaks-loop',
      devDependencies: { typescript: '^5.7.2', postcss: '^8.4.0' },
      scripts: { build: 'tsc -p tsconfig.build.json' }
    })
  );
  writeFile(
    root,
    'packages/a/package.json',
    JSON.stringify({ name: 'a', devDependencies: { typescript: '^5.7.2' } })
  );
  writeFile(root, 'src/index.ts', 'export const x = 1;\n');
  return root;
}

describe('(behavior) nested web package.json', () => {
  it('when the backend root has web/package.json with antd and react, should detect the UI stack', () => {
    // given: a Dify-like root with web/package.json carrying antd, react and vite
    // when: the project context is detected
    // then: the context comes from web/, not the Python root
    const root = nestedWebFixture();
    const context = detectProjectContext(root);
    expect(context.hasPackageJson).toBe(false);
    expect(context.packageDir).toBe('web');
    expect(context.componentLibrary).toEqual({ name: 'antd', majorVersion: '5' });
    expect(context.buildTool).toBe('vite');
    expect(context.buildConfigPath).toBe('vite.config.ts');
  });
});

describe('(integration) micro-frontend umbrella host', () => {
  it('when the mainApp hosts qiankun and carries antd-pro, should read the host manifest', () => {
    // given: a platform-web umbrella whose main app has antd-pro, tailwind and umi
    // when: the project context is detected
    // then: the host manifest supplies the library, tailwind and build tool
    const root = umbrellaFixture();
    const context = detectProjectContext(root);
    expect(context.hasPackageJson).toBe(false);
    expect(context.packageDir).toBe('platform-web-main');
    expect(context.componentLibrary).toEqual({
      name: 'antd-pro',
      majorVersion: '5',
      hasProSuite: true
    });
    expect(context.buildTool).toBe('umi');
    expect(context.cssFrameworks).toEqual(['tailwind']);
    expect(context.cssConflicts.length).toBeGreaterThan(0);
  });
});

describe('(render) UI library dispatch block', () => {
  it('when a nested web manifest carries a component library, should render a non-null block', () => {
    // given: the Dify-like nested fixture
    // when: the dispatch block is computed
    // then: the block names the library and build tool from web/
    const root = nestedWebFixture();
    const block = computeUiLibraryDispatchBlock(root);
    expect(block).not.toBeNull();
    expect(block).toContain('## Project stack');
    expect(block).toContain('Ant Design');
    expect(block).toContain('Vite');
  });

  it('when the umbrella main app carries antd-pro, should render the host UI block', () => {
    // given: the micro-frontend umbrella fixture
    // when: the dispatch block is computed
    // then: the block names antd-pro, Umi and Tailwind
    const root = umbrellaFixture();
    const block = computeUiLibraryDispatchBlock(root);
    expect(block).not.toBeNull();
    expect(block).toContain('Ant Design + Ant Design Pro');
    expect(block).toContain('Umi');
    expect(block).toContain('TailwindCSS');
  });

  it('when a peaks-loop-like root only declares postcss, should report none and null', () => {
    // given: this repository's own root shape (typescript + postcss, no UI library)
    // when: context and dispatch block are computed
    // then: postcss is not a component library and no block is rendered
    const root = peaksLoopLikeFixture();
    const context = detectProjectContext(root);
    const block = computeUiLibraryDispatchBlock(root);
    expect(context.hasPackageJson).toBe(true);
    expect(context.componentLibrary).toEqual({ name: 'none' });
    expect('packageDir' in context).toBe(false);
    expect(block).toBeNull();
  });
});
