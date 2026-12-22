// tests/unit/services/scan/libraries-service-workspace-missing.test.ts
//
// Monorepo discovery can report a package.json path that no longer exists on
// disk. This unit pins the guard branches that skip the vanished directory and
// the unreadable manifest instead of crashing the scan.
//
// Dimensions covered: behavior, integration, render (empty report shape).
// Omitted: a11y — returns a structured report and warning strings; no CLI exit
// code or rendered user-facing surface.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

vi.mock(
  '../../../../src/services/scan/libraries-workspace-discovery.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/scan/libraries-workspace-discovery.js')
      >();
    return { ...actual, discoverWorkspacePackageJsons: vi.fn() };
  }
);

import { discoverWorkspacePackageJsons } from '../../../../src/services/scan/libraries-workspace-discovery.js';
import { scanLibraries } from '../../../../src/services/scan/libraries-service.js';

declareDimensions(
  'tests/unit/services/scan/libraries-service-workspace-missing.test.ts',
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

describe('behavior — vanished workspace manifest paths', () => {
  it('when discovery names a vanished workspace directory, should skip it without errors', async () => {
    // given: workspace discovery returning a package.json path whose directory does not exist
    // when: scanLibraries runs
    // then: the scan skips the missing directory and manifest and returns an empty report
    const root = mkdtempSync(join(tmpdir(), 'peaks-scan-missing-ws-'));
    roots.push(root);
    vi.mocked(discoverWorkspacePackageJsons).mockResolvedValue({
      paths: [join(root, 'ghost', 'package.json')],
      source: 'pnpm-workspace'
    });

    const report = await scanLibraries({ projectRoot: root });

    expect(report.totalCount).toBe(0);
    expect(report.libraries).toEqual([]);
    expect(report.workspaces).toEqual([]);
    expect(report.warnings).toEqual([]);
  });
});

describe('render — empty report shape for skipped workspaces', () => {
  it('when all discovered workspace manifests vanished, should keep the documented top-level keys', async () => {
    // given: workspace discovery returning a missing nested manifest path
    // when: scanLibraries returns
    // then: the report exposes the full top-level shape with zero counts
    const root = mkdtempSync(join(tmpdir(), 'peaks-scan-missing-shape-'));
    roots.push(root);
    vi.mocked(discoverWorkspacePackageJsons).mockResolvedValue({
      paths: [join(root, 'gone', 'nested', 'package.json')],
      source: 'lerna'
    });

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
    expect(report.byScope).toEqual({
      dependencies: 0,
      devDependencies: 0,
      peerDependencies: 0,
      optionalDependencies: 0
    });
  });
});
