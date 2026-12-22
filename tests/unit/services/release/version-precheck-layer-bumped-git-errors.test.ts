// tests/unit/services/release/version-precheck-layer-bumped-git-errors.test.ts
//
// Focused coverage for the git error and null-stream branches that real git
// repositories cannot easily produce: spawnSync returning an Error, null
// stdout/stderr, a failed ls-tree call and a failed `git show` call.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  runPackageVersionBumped,
  type BumpedObserved
} from '../../../../src/services/release/version-precheck-layer-bumped.js';

declareDimensions('tests/unit/services/release/version-precheck-layer-bumped-git-errors.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const spawnMock = vi.mocked(spawnSync);
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-precheck-git-errors-'));
  spawnMock.mockReset();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeManifest(relativePath: string, name: string, version: string): void {
  const file = join(root, relativePath);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify({ name, version }), 'utf8');
}

function mockSpawnOnce(result: Record<string, unknown>): void {
  spawnMock.mockReturnValueOnce(result as never);
}

function observedRows(result: { observed?: Readonly<Record<string, unknown>> }): BumpedObserved[] {
  return (result.observed?.['packages'] ?? []) as BumpedObserved[];
}

describe('(behavior) git spawn errors and empty streams degrade to warnings', () => {
  it('when spawning git fails with an Error, should warn with the spawn message', () => {
    // given: a valid root manifest and a spawnSync error from the git call
    // when: runPackageVersionBumped asks for the tag list
    // then: the layer returns a warning naming the spawn error
    writeManifest('package.json', 'fixture-root', '1.0.1');
    mockSpawnOnce({
      error: new Error('spawn git ENOENT'),
      status: null,
      stdout: '',
      stderr: ''
    });

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('warning');
    expect(result.message).toContain('git tag --list failed (spawn git ENOENT)');
    expect(result.observed).toEqual({ previousTag: '', tagsVisible: 0, packages: [] });
  });

  it('when status is zero but streams are null and there are no tags, should warn with zero tags', () => {
    // given: a valid root manifest and a spawn result with null stdout/stderr and no error
    // when: runPackageVersionBumped lists tags
    // then: it warns that no earlier release tag is visible and reports zero tags
    writeManifest('package.json', 'fixture-root', '1.0.1');
    mockSpawnOnce({ error: null, status: 0, stdout: null, stderr: null });

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('warning');
    expect(result.message).toContain('no release tag below v1.0.1 is visible');
    expect(result.message).toContain('0 tag(s)');
    expect(result.observed).toEqual({ previousTag: '', tagsVisible: 0, packages: [] });
  });
});

describe('(integration) ls-tree and git show failures mark packages unknown', () => {
  it('when ls-tree fails for the root and show fails for a package, should warn with both unknown', () => {
    // given: tag list v1.0.0, ls-tree fails for root, succeeds for packages/a, then show fails
    // when: runPackageVersionBumped compares both manifests against v1.0.0
    // then: both rows are unknown and the summary warns
    writeManifest('package.json', 'fixture-root', '1.0.1');
    writeManifest('packages/a/package.json', 'fixture-a', '0.0.2');
    mockSpawnOnce({ error: undefined, status: 0, stdout: 'v1.0.0\n', stderr: '' });
    mockSpawnOnce({ error: undefined, status: 1, stdout: '', stderr: 'ls-tree failed' });
    mockSpawnOnce({
      error: undefined,
      status: 0,
      stdout: '100644 blob abc123\tpackages/a/package.json\n',
      stderr: ''
    });
    mockSpawnOnce({ error: undefined, status: 1, stdout: '', stderr: 'show failed' });

    const result = runPackageVersionBumped({ projectRoot: root });
    const rows = observedRows(result);

    expect(result.status).toBe('warning');
    expect(result.message).toContain('could not compare fixture-root, fixture-a against v1.0.0');
    expect(rows.map((row) => row.status)).toEqual(['unknown', 'unknown']);
    expect(spawnMock).toHaveBeenCalledTimes(4);
    expect(spawnMock.mock.calls[1]?.[1]).toEqual([
      '-C',
      root,
      'ls-tree',
      'v1.0.0',
      '--',
      'package.json'
    ]);
  });
});

describe('(render) mock-driven warnings keep the observed envelope shape', () => {
  it('when the tag list has no earlier release, should expose empty previousTag and packages', () => {
    // given: a root version 2.0.0 and a repository whose only tag is v2.0.0
    // when: runPackageVersionBumped looks for a lower release tag
    // then: observed has previousTag empty, tagsVisible 1 and packages empty
    writeManifest('package.json', 'fixture-root', '2.0.0');
    mockSpawnOnce({ error: undefined, status: 0, stdout: 'v2.0.0\n', stderr: '' });

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('warning');
    expect(result.message).toContain('no release tag below v2.0.0 is visible');
    expect(result.observed).toEqual({ previousTag: '', tagsVisible: 1, packages: [] });
  });
});

describe('(a11y) git failure guidance names git and the fetch remedy', () => {
  it('when git cannot be spawned, should keep the not-safe wording and remediation', () => {
    // given: a valid root manifest and a spawnSync error from git
    // when: runPackageVersionBumped reports the git failure
    // then: the message says NOT treated as safe and the remediation mentions git
    writeManifest('package.json', 'fixture-root', '1.0.1');
    mockSpawnOnce({ error: new Error('spawn git ENOENT'), status: null });

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.message).toContain('NOT treated as safe to publish');
    expect(result.remediation).toContain('git');
  });
});
