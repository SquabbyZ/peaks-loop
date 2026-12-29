// tests/unit/services/prd/project-scan-multilang.test.ts
//
// Multi-language project shapes (pure go/python/rust, Dify-like root Python +
// web React, new-api-like root Go + web React, pnpm mono spanning node/python/
// rust, micro-frontend umbrella, peaks-loop-like TS CLI monorepo) through
// isZeroToOneProject and deriveTechStack.
//
// Dimensions:
//   - behavior:    language/frameworks/areas/microFrontend/runtime decisions
//   - integration: real temp project roots and lockfiles on disk
//   - render:      the derived techStack map shape
//   - a11y:        omitted — no user-visible text or exit code

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { isZeroToOneProject } from '~/src/services/prd/project-scan-bootstrap-detect';
import { bootstrapProjectScan } from '~/src/services/prd/project-scan-bootstrap-service';
import { refreshTechStackTable } from '~/src/services/prd/project-scan-body-tables';
import { deriveTechStack } from '~/src/services/prd/project-scan-techstack';

declareDimensions(
  'tests/unit/services/prd/project-scan-multilang.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'no user-visible text or exit code' }]
);

const tempRoots: string[] = [];

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

function writeFile(root: string, rel: string, body: string): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function pureGoFixture(): string {
  const root = tempRoot('peaks-multilang-go-');
  writeFile(root, 'go.mod', 'module demo\n\nrequire github.com/gin-gonic/gin v1.9.0\n');
  writeFile(root, 'main.go', 'package main\nfunc main() {}\n');
  return root;
}

function purePythonFixture(): string {
  const root = tempRoot('peaks-multilang-py-');
  writeFile(root, 'pyproject.toml', '[project]\ndependencies = ["fastapi>=0.110"]\n');
  writeFile(root, 'app.py', 'from fastapi import FastAPI\n');
  return root;
}

function pureRustFixture(): string {
  const root = tempRoot('peaks-multilang-rs-');
  writeFile(root, 'Cargo.toml', '[package]\nname = "demo"\n\n[dependencies]\naxum = "0.7"\n');
  writeFile(root, 'src/main.rs', 'fn main() {}\n');
  return root;
}

function difyFixture(): string {
  const root = tempRoot('peaks-multilang-dify-');
  writeFile(root, 'pyproject.toml', 'dependencies = ["flask", "fastapi"]\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { next: '14.0.0', react: '18.0.0' } })
  );
  writeFile(root, 'web/pnpm-lock.yaml', '');
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function newApiFixture(): string {
  const root = tempRoot('peaks-multilang-newapi-');
  writeFile(root, 'go.mod', 'module new-api\n\ngo 1.22\n');
  writeFile(root, 'main.go', 'package main\nfunc main() {}\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({ name: 'web', dependencies: { react: '18' } })
  );
  writeFile(root, 'web/pnpm-lock.yaml', '');
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

function pnpmMonoFixture(): string {
  const root = tempRoot('peaks-multilang-mono-');
  writeFile(
    root,
    'package.json',
    JSON.stringify({
      name: 'mono',
      private: true,
      packageManager: 'pnpm@12.11.2',
      devDependencies: { typescript: '^5.7.2' }
    })
  );
  writeFile(
    root,
    'pnpm-workspace.yaml',
    "packages:\n  - 'apps/*'\n  - 'python-svc'\n  - 'rust-core'\n"
  );
  writeFile(
    root,
    'apps/web/package.json',
    JSON.stringify({ name: 'web', dependencies: { react: '18' } })
  );
  writeFile(root, 'apps/web/src/App.tsx', 'export const App = () => null;\n');
  writeFile(root, 'python-svc/pyproject.toml', 'dependencies = ["fastapi"]\n');
  writeFile(root, 'python-svc/app.py', 'from fastapi import FastAPI\n');
  writeFile(
    root,
    'rust-core/Cargo.toml',
    '[package]\nname = "core"\n\n[dependencies]\naxum = "0.7"\n'
  );
  writeFile(root, 'rust-core/src/main.rs', 'fn main() {}\n');
  return root;
}

function umbrellaFixture(): string {
  const root = tempRoot('peaks-multilang-umbrella-');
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

function peaksCliMonorepoFixture(): string {
  const root = tempRoot('peaks-multilang-cli-');
  writeFile(
    root,
    'package.json',
    JSON.stringify({
      name: 'peaks-loop',
      bin: { peaks: './dist/cli.js' },
      packageManager: 'pnpm@10.11.0',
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
  writeFile(root, 'tools/helper/main.go', 'package main\nfunc main() {}\n');
  return root;
}

describe('(behavior) pure single-language backends', () => {
  it('when a project is pure Go with a gin module, should report go only and no runtime', () => {
    // given: a pure Go project with gin
    // when: 0-1 detection and tech-stack derivation run
    // then: it is an existing project, language go, frameworks gin, no node runtime
    const root = pureGoFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('go');
    expect(techStack['packageManager']).toBe('go-modules');
    expect(techStack['frameworks']).toBe('gin');
    expect(techStack['areas']).toBe('. : go (gin)');
    expect(techStack).not.toHaveProperty('runtime');
  });

  it('when a project is pure Python with fastapi, should report python only and no runtime', () => {
    // given: a pure Python project with fastapi
    // when: 0-1 detection and tech-stack derivation run
    // then: language python, frameworks fastapi, no node runtime
    const root = purePythonFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('python');
    expect(techStack['packageManager']).toBe('pyproject');
    expect(techStack['frameworks']).toBe('fastapi');
    expect(techStack['areas']).toBe('. : python (fastapi)');
    expect(techStack).not.toHaveProperty('runtime');
  });

  it('when a project is pure Rust with axum, should report rust only and no runtime', () => {
    // given: a pure Rust project with axum
    // when: 0-1 detection and tech-stack derivation run
    // then: language rust, frameworks axum, no node runtime
    const root = pureRustFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('rust');
    expect(techStack['packageManager']).toBe('cargo');
    expect(techStack['frameworks']).toBe('axum');
    expect(techStack['areas']).toBe('. : rust (axum)');
    expect(techStack).not.toHaveProperty('runtime');
  });
});

describe('(integration) root backend with a web subdirectory', () => {
  it('when a Dify-like layout has root Python plus web Next/React, should merge both areas', () => {
    // given: root pyproject with flask+fastapi and web/ Next+React
    // when: the tech stack is derived
    // then: languages, managers, frameworks and areas span both ecosystems
    const root = difyFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('python + typescript');
    expect(techStack['packageManager']).toBe('pyproject + pnpm');
    expect(techStack['runtime']).toContain(process.versions.node);
    expect(techStack['frameworks']).toBe('fastapi, flask, react, web');
    expect(techStack['areas']).toBe('. : python (fastapi, flask); web : typescript (react, web)');
  });

  it('when a new-api-like layout has root Go plus web React, should merge both areas', () => {
    // given: root go.mod plus web/package.json react
    // when: the tech stack is derived
    // then: go + typescript, react framework, and both areas are recorded
    const root = newApiFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('go + typescript');
    expect(techStack['packageManager']).toBe('go-modules + pnpm');
    expect(techStack['frameworks']).toBe('react');
    expect(techStack['areas']).toBe('. : go; web : typescript (react)');
  });
});

describe('(render) multi-ecosystem workspaces and micro-frontends', () => {
  it('when a pnpm monorepo spans node, python and rust, should render ordered languages and managers', () => {
    // given: pnpm workspace root + apps/web + python-svc + rust-core
    // when: the tech stack is derived
    // then: ordered languages and per-ecosystem managers are joined
    const root = pnpmMonoFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('typescript + python + rust');
    expect(techStack['packageManager']).toBe('pnpm@12.11.2 + pyproject + cargo');
    expect(techStack['frameworks']).toBe('react, fastapi, axum');
    expect(techStack['areas']).toBe(
      '. : typescript; apps/web : typescript (react); python-svc : python (fastapi); ' +
        'rust-core : rust (axum)'
    );
    expect(techStack['runtime']).toContain(process.versions.node);
  });

  it('when a micro-frontend umbrella has a qiankun host, should record mainApp and apps', () => {
    // given: a platform-web-like umbrella with no root package.json
    // when: the tech stack is derived
    // then: the micro-frontend summary names the host and its apps
    const root = umbrellaFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('typescript');
    expect(techStack['frameworks']).toBe('react');
    expect(techStack['microFrontend']).toBe(
      'main=platform-web-main; apps=platform-web-main, platform-web-rag'
    );
    expect(techStack['areas']).toContain('platform-web-main : typescript (react)');
    expect(techStack['areas']).toContain('platform-web-rag : typescript (react)');
    expect(techStack['runtime']).toContain(process.versions.node);
  });

  it('when a peaks-loop-like TS CLI monorepo has a tools go helper, should skip tools and report typescript', () => {
    // given: root package.json + packages/a + tools/helper go.mod
    // when: the tech stack is derived
    // then: language stays typescript, no go leaks in, and the root manager is kept
    const root = peaksCliMonorepoFixture();
    const techStack = deriveTechStack(root);
    expect(isZeroToOneProject(root)).toBe(false);
    expect(techStack['language']).toBe('typescript');
    expect(techStack['packageManager']).toBe('pnpm@10.11.0');
    expect(techStack['areas']).toBe('. : typescript; packages/a : typescript');
    expect(techStack).not.toHaveProperty('frameworks');
    expect(techStack).not.toHaveProperty('microFrontend');
  });
});

describe('(behavior) 0-1 controls', () => {
  it('when only a bare package.json exists with no source, should stay 0-1', () => {
    // given: a root package.json with no source files or monorepo config
    // when: 0-1 detection runs
    // then: it is still a fresh (0-1) project
    const root = tempRoot('peaks-multilang-bare-');
    writeFile(root, 'package.json', JSON.stringify({ name: 'bare' }));
    expect(isZeroToOneProject(root)).toBe(true);
  });

  it('when a root monorepo config exists without source, should not be 0-1', () => {
    // given: a root pnpm-workspace.yaml with no source files yet
    // when: 0-1 detection runs
    // then: the root monorepo signal keeps it out of 0-1
    const root = tempRoot('peaks-multilang-mono-empty-');
    writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
    expect(isZeroToOneProject(root)).toBe(false);
  });
});

describe('(render) project-scan content rows', () => {
  it('when a Dify-like scan is written, should render Frameworks and Areas rows', async () => {
    // given: a Dify-like project root
    // when: the project scan is bootstrapped
    // then: the Tech stack table carries frameworks and areas, with no micro-frontend row
    const root = difyFixture();
    await bootstrapProjectScan({ projectRoot: root });
    const scan = readFileSync(join(root, '.peaks', 'project-scan', 'project-scan.md'), 'utf8');
    expect(scan).toContain('| Frameworks | fastapi, flask, react, web |');
    expect(scan).toContain(
      '| Areas | . : python (fastapi, flask); web : typescript (react, web) |'
    );
    expect(scan).not.toContain('| Micro-frontend |');
  });

  it('when the latest tech-stack table has placeholder rows, should fill the new labels', () => {
    // given: a body with Frameworks, Areas and Micro-frontend placeholder rows
    // when: the tech-stack table refresh runs
    // then: the three new labels fill from the derived keys
    const body = [
      '## Tech stack',
      '| Frameworks |  |',
      '| Areas | — |',
      '| Micro-frontend | (empty) |'
    ].join('\n');
    const filled = refreshTechStackTable(body, {
      frameworks: 'react',
      areas: '. : typescript (react)',
      microFrontend: 'main=app; apps=app'
    });
    expect(filled.split('\n')[1]).toBe('| Frameworks | react |');
    expect(filled.split('\n')[2]).toBe('| Areas | . : typescript (react) |');
    expect(filled.split('\n')[3]).toBe('| Micro-frontend | main=app; apps=app |');
  });
});
