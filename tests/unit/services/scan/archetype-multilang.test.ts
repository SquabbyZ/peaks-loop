import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { scanArchetype } from '../../../../src/services/scan/archetype-service.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const ws = withTmpWorkspacePerTest('peaks-archetype-multilang-');

function writeFile(root: string, relative: string, content: string): void {
  const abs = join(root, relative);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function writeJson(root: string, relative: string, value: unknown): void {
  writeFile(root, relative, JSON.stringify(value));
}

describe('scanArchetype multi-language archetypes', () => {
  it('when a published TypeScript CLI carries a tooling go.mod and postcss, should report cli', async () => {
    // given: the shape peaks-loop itself has — bin + workspace + postcss + tools helper go.mod
    // when: the archetype scan runs
    // then: tooling go.mod is not a backend and postcss is not frontend evidence
    const root = join(ws().path, 'peaks-loop-like');
    writeJson(root, 'package.json', {
      name: 'cli-fixture',
      bin: { peaks: './bin/peaks.js' },
      dependencies: { typescript: '^5.0.0' },
      devDependencies: { postcss: '^8.0.0' }
    });
    writeFile(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    writeFile(root, 'src/index.ts', 'export const x = 1;\n');
    writeJson(root, 'packages/helper/package.json', { name: 'helper' });
    writeFile(root, 'packages/helper/src/index.ts', 'export const y = 2;\n');
    writeFile(root, 'tools/peaks-exec/go.mod', 'module example.com/tool\n\ngo 1.22\n');
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('cli');
    expect(report.confidence).toBe('high');
    expect(report.frontendOnly).toBe(false);
    expect(report.frontendOnlyReason).toBe('archetype=cli');
    expect(report.integrationMode).toBe('prd-only');
    expect(report.integrationModeReason).toBe('no-backend-no-interface-doc');
    expect(report.detected.nestedServiceEvidence).toEqual([]);
    expect(report.detected.frontendEvidence).toBeNull();
    expect(report.detected.languages).toEqual(['typescript']);
    expect(report.detected.frameworks).toEqual([]);
  });

  it('when a pure Go module has no package.json, should report a backend service', async () => {
    // given: a Go service at the root
    // when: the archetype scan runs
    // then: the service is recognised instead of falling to unknown
    const root = join(ws().path, 'go-backend');
    writeFile(root, 'go.mod', 'module example.com/app\n\ngo 1.22\n');
    writeFile(root, 'main.go', 'package main\n');
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('backend-service');
    expect(report.confidence).toBe('high');
    expect(report.integrationMode).toBe('full-stack');
    expect(report.frontendOnly).toBe(false);
    expect(report.detected.nestedServiceEvidence.length).toBeGreaterThan(0);
  });

  it('when a pure Python FastAPI project has no package.json, should report a backend service', async () => {
    // given: a FastAPI project described by pyproject.toml
    // when: the archetype scan runs
    // then: the backend service is recognised with its manifest evidence
    const root = join(ws().path, 'python-backend');
    writeFile(
      root,
      'pyproject.toml',
      '[project]\nname = "app"\ndependencies = ["fastapi", "uvicorn"]\n'
    );
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('backend-service');
    expect(report.integrationMode).toBe('full-stack');
    expect(report.frontendOnly).toBe(false);
    expect(report.detected.nestedServiceEvidence.length).toBeGreaterThan(0);
  });

  it('when a pure Rust axum project has no package.json, should report a backend service', async () => {
    // given: an axum service described by Cargo.toml
    // when: the archetype scan runs
    // then: the backend service is recognised with its manifest evidence
    const root = join(ws().path, 'rust-backend');
    writeFile(
      root,
      'Cargo.toml',
      '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\naxum = "0.7"\n'
    );
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('backend-service');
    expect(report.integrationMode).toBe('full-stack');
    expect(report.frontendOnly).toBe(false);
    expect(report.detected.nestedServiceEvidence.length).toBeGreaterThan(0);
  });

  it('when a Dify-like root Python backend sits beside web/ react, should report legacy-fullstack with nested evidence', async () => {
    // given: root pyproject fastapi + web/package.json react/next
    // when: the archetype scan runs
    // then: it is full-stack with evidence naming both halves
    const root = join(ws().path, 'dify-like');
    writeFile(
      root,
      'pyproject.toml',
      '[project]\nname = "dify"\ndependencies = ["fastapi", "uvicorn"]\n'
    );
    writeJson(root, 'web/package.json', {
      name: 'web',
      dependencies: { react: '^18.0.0', next: '^14.0.0' }
    });
    writeFile(root, 'web/src/app/page.tsx', 'export default function Page() { return null }\n');
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('legacy-fullstack');
    expect(report.integrationMode).toBe('full-stack');
    expect(report.frontendOnly).toBe(false);
    expect(report.detected.frontendEvidence).toContain('react');
    expect(report.detected.frontendEvidence).toContain('web/package.json');
    expect(report.detected.nestedServiceEvidence.join(',')).toContain('fastapi');
  });

  it('when a new-api-like Go backend sits beside web/ react, should report legacy-fullstack with nested evidence', async () => {
    // given: root go.mod + web/package.json react
    // when: the archetype scan runs
    // then: it is full-stack with the nested react and go.mod evidence
    const root = join(ws().path, 'new-api-like');
    writeFile(root, 'go.mod', 'module example.com/newapi\n\ngo 1.22\n');
    writeJson(root, 'web/package.json', {
      name: 'web',
      dependencies: { react: '^18.0.0' }
    });
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('legacy-fullstack');
    expect(report.integrationMode).toBe('full-stack');
    expect(report.frontendOnly).toBe(false);
    expect(report.detected.frontendEvidence).toBe('react (web/package.json)');
    expect(report.detected.nestedServiceEvidence).toContain('go.mod');
  });

  it('when a qiankun umbrella has sibling app dirs and no root manifest, should report micro-frontend', async () => {
    // given: platform-web-main (qiankun host with registerMicroApps) + rag app
    // when: the archetype scan runs
    // then: the umbrella is recognised with its main app, apps and qiankun evidence
    const root = join(ws().path, 'umbrella');
    writeJson(root, 'platform-web-main/package.json', {
      name: 'platform-web-main',
      dependencies: { qiankun: '^2.10.0', react: '^18.0.0' }
    });
    writeFile(root, 'platform-web-main/pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    writeFile(root, 'platform-web-main/src/app.ts', 'registerMicroApps([{ name: "rag" }]);\n');
    writeJson(root, 'platform-web-rag/package.json', {
      name: 'platform-web-rag',
      dependencies: { qiankun: '^2.10.0', react: '^18.0.0' }
    });
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('micro-frontend');
    expect(report.frontendOnly).toBe(true);
    expect(report.detected.microFrontend?.mainApp).toBe('platform-web-main');
    expect(report.detected.microFrontend?.apps).toContain('platform-web-rag');
    const evidence = report.detected.microFrontend?.evidence.join(',') ?? '';
    expect(evidence).toContain('qiankun');
    expect(evidence).toContain('registerMicroApps');
  });

  it('when the main app is a react/umi pnpm monorepo, should stay frontend-monorepo', async () => {
    // given: a pnpm-workspace react/umi root with src/
    // when: the archetype scan runs
    // then: the existing frontend-monorepo behaviour is unchanged
    const root = join(ws().path, 'platform-web-main-like');
    writeJson(root, 'package.json', {
      name: 'platform-web-main',
      dependencies: { react: '^18.0.0', umi: '^4.0.0' }
    });
    writeFile(root, 'pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    writeFile(root, 'src/app.ts', 'export const app = 1;\n');
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('frontend-monorepo');
    expect(report.frontendOnly).toBe(true);
    expect(report.detected.frontendEvidence).toBe('react');
  });

  it('when a directory has no package.json and no backend or frontend evidence, should report unknown', async () => {
    // given: an empty project directory with no manifest and no evidence
    // when: the archetype scan runs
    // then: it stays unknown instead of becoming a greenfield stub
    const root = join(ws().path, 'empty-dir');
    mkdirSync(root, { recursive: true });
    const report = await scanArchetype({ projectRoot: root });
    expect(report.archetype).toBe('unknown');
    expect(report.confidence).toBe('low');
  });
});
