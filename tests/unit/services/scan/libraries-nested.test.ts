// tests/unit/services/scan/libraries-nested.test.ts
//
// Library inventory for a non-node root with a nested web manifest (Dify-like
// `web/package.json`) and for a pure non-node project (go) that must keep the
// existing warning shape.
//
// Dimensions:
//   - behavior:    which manifests enter the inventory and the warning shape
//   - integration: real temp project roots on disk
//   - render:      the library report shape
//   - a11y:        omitted — returns a structured report; no CLI exit code

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { scanLibraries } from '../../../../src/services/scan/libraries-service.js';

declareDimensions(
  'tests/unit/services/scan/libraries-nested.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'returns a structured report; no CLI exit code' }]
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

function difyFixture(): string {
  const root = tempRoot('peaks-libs-dify-');
  writeFile(root, 'pyproject.toml', 'dependencies = ["fastapi"]\n');
  writeFile(root, 'app.py', 'from fastapi import FastAPI\n');
  writeFile(
    root,
    'web/package.json',
    JSON.stringify({
      name: 'web',
      version: '0.1.0',
      dependencies: { react: '^18.0.0', antd: '^5.0.0' },
      devDependencies: { vite: '^5.0.0' }
    })
  );
  writeFile(root, 'web/src/App.tsx', 'export const App = () => null;\n');
  return root;
}

describe('(integration) nested node area manifests', () => {
  it('when a Dify-like tree keeps deps in web/package.json, should include them with provenance', async () => {
    // given: a Python root with a web/package.json
    // when: the library scan runs
    // then: web dependencies appear and web is listed as a workspace
    const root = difyFixture();
    const report = await scanLibraries({ projectRoot: root });
    expect(report.totalCount).toBe(3);
    expect(report.libraries.map((entry) => entry.name)).toEqual(['antd', 'react', 'vite']);
    expect(report.workspaces).toEqual([
      { path: join(root, 'web', 'package.json'), name: 'web', version: '0.1.0', count: 3 }
    ]);
    expect(report.warnings).toEqual([]);
  });
});

describe('(behavior) pure non-node project', () => {
  it('when only go.mod and Go sources exist, should keep the package.json not found warning', async () => {
    // given: a pure Go project with no package.json
    // when: the library scan runs
    // then: the existing single-package warning shape is preserved
    const root = tempRoot('peaks-libs-go-');
    writeFile(root, 'go.mod', 'module demo\n');
    writeFile(root, 'main.go', 'package main\nfunc main() {}\n');
    const report = await scanLibraries({ projectRoot: root });
    expect(report.totalCount).toBe(0);
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual(['package.json not found; nothing to scan.']);
  });
});

describe('(render) report shape', () => {
  it('when a nested manifest is scanned, should keep the documented top-level keys', async () => {
    // given: the Dify-like nested fixture
    // when: the library scan returns
    // then: the report exposes every documented key
    const root = difyFixture();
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
  });
});
