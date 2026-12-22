// tests/unit/services/release/version-precheck-layer-bumped.test.ts
//
// Behaviour-focused coverage for version-precheck-layer-bumped.ts: semver
// ordering (including prerelease and build metadata), git tag selection,
// manifest inspection at the previous tag, summary states and failure paths.
// All git work happens in a throwaway temp repository.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  compareSemver,
  runPackageVersionBumped,
  type BumpedObserved
} from '../../../../src/services/release/version-precheck-layer-bumped.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/services/release/version-precheck-layer-bumped.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-precheck-bumped-edges-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function git(args: readonly string[]): void {
  execFileSync(
    'git',
    ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { stdio: 'ignore', windowsHide: true }
  );
}

function writeRaw(relativePath: string, content: string): void {
  const file = join(root, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeManifest(relativePath: string, name: string, version: string): void {
  writeRaw(relativePath, JSON.stringify({ name, version }));
}

function commit(message: string): void {
  git(['add', '-A']);
  git(['commit', '-m', message]);
}

function observedRows(result: { observed?: Readonly<Record<string, unknown>> }): BumpedObserved[] {
  return (result.observed?.['packages'] ?? []) as BumpedObserved[];
}

describe('(behavior) compareSemver orders versions by core and prerelease', () => {
  it('when cores and build metadata are identical, should return zero', () => {
    // given: two versions with the same numeric core and different build metadata
    // when: compareSemver compares them
    // then: both compare equal
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
    expect(compareSemver('1.2.3+aaa', '1.2.3+bbb')).toBe(0);
  });

  it('when a core component differs or is omitted, should compare numerically with missing parts as zero', () => {
    // given: pairs differing at major, minor, patch, and missing trailing parts
    // when: compareSemver compares each pair
    // then: the sign follows the first differing core component
    expect(compareSemver('2.0.0', '1.0.0')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '2.0.0')).toBeLessThan(0);
    expect(compareSemver('1.2.0', '1.1.0')).toBeGreaterThan(0);
    expect(compareSemver('1.0.2', '1.0.1')).toBeGreaterThan(0);
    expect(compareSemver('1.2', '1.2.0')).toBe(0);
    expect(compareSemver('1', '1.0.0')).toBe(0);
  });

  it('when prerelease tags exist, should sort prerelease before release and compare tags lexically', () => {
    // given: prerelease and release pairs with and without build metadata
    // when: compareSemver compares them
    // then: release sorts above prerelease and prerelease tags order lexically
    expect(compareSemver('1.0.0', '1.0.0-alpha')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-alpha', '1.0.0')).toBeLessThan(0);
    expect(compareSemver('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0);
    expect(compareSemver('1.0.0-beta', '1.0.0-alpha')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-beta+1', '1.0.0-beta+2')).toBe(0);
  });
});

describe('(render) the layer result carries the previous tag and observed rows', () => {
  it(
    'when only the root manifest moved, should report ok with the observed row shape',
    () => {
      // given: v1.0.0 tagged root 1.0.0 and the working tree now holds root 1.0.1
      // when: runPackageVersionBumped compares the working tree against the tag
      // then: the result is ok and exposes previousTag and the bumped package row
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      commit('release 1.0.0');
      git(['tag', 'v1.0.0']);
      writeManifest('package.json', 'fixture-root', '1.0.1');

      const result = runPackageVersionBumped({ projectRoot: root });

      expect(result.status).toBe('ok');
      expect(result.message).toBe('1 package(s) bumped above v1.0.0');
      expect(result.observed).toEqual({
        previousTag: 'v1.0.0',
        packages: [
          {
            name: 'fixture-root',
            manifest: 'package.json',
            previousVersion: '1.0.0',
            version: '1.0.1',
            status: 'bumped'
          }
        ]
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(integration) runPackageVersionBumped reads manifests and git tags', () => {
  it(
    'when the directory is not a git repository, should warn that git tag listing failed',
    () => {
      // given: a valid package.json in a plain directory with no git metadata
      // when: the layer asks git for its tags
      // then: it returns a warning with empty observed data rather than throwing
      writeManifest('package.json', 'fixture-root', '2.0.0');

      const result = runPackageVersionBumped({ projectRoot: root });

      expect(result.status).toBe('warning');
      expect(result.message).toContain('git tag --list failed');
      expect(result.message).toContain('NOT treated as safe to publish');
      expect(result.observed).toEqual({ previousTag: '', tagsVisible: 0, packages: [] });
      expect(result.remediation).toContain('git');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when tags include non-release, equal and higher tags, should pick the highest earlier release tag',
    () => {
      // given: tags v1.0.0, v1.5.0, v2.0.0, v9.0.0 and release-notes over a root now at 2.0.0
      // when: the layer chooses the previous tag and compares packages/a
      // then: v1.5.0 is selected, not-a-version is ignored and the bumped package passes
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.1');
      commit('initial');
      for (const tag of ['v1.0.0', 'v1.5.0', 'v2.0.0', 'v9.0.0', 'release-notes']) {
        git(['tag', tag]);
      }
      writeManifest('package.json', 'fixture-root', '2.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.2');

      const result = runPackageVersionBumped({ projectRoot: root });

      expect(result.status).toBe('ok');
      expect(result.observed?.['previousTag']).toBe('v1.5.0');
      expect(result.message).toContain('above v1.5.0');
      expect(observedRows(result).find((row) => row.name === 'fixture-a')?.status).toBe('bumped');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a manifest is new since the previous tag, should mark it new and mention it',
    () => {
      // given: v1.0.0 has only packages/a while the working tree adds packages/b and bumps a
      // when: the layer compares both manifests against the tag
      // then: packages/b is new with an empty previousVersion and the summary names it
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.1');
      commit('release 1.0.0');
      git(['tag', 'v1.0.0']);
      writeManifest('package.json', 'fixture-root', '1.0.1');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.2');
      writeManifest('packages/b/package.json', 'fixture-b', '0.0.1');

      const result = runPackageVersionBumped({ projectRoot: root });
      const fresh = observedRows(result).find((row) => row.name === 'fixture-b');

      expect(result.status).toBe('ok');
      expect(fresh).toEqual({
        name: 'fixture-b',
        manifest: 'packages/b/package.json',
        previousVersion: '',
        version: '0.0.1',
        status: 'new'
      });
      expect(result.message).toContain('fixture-b did not exist yet');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a manifest moved backwards or stayed equal, should block and name both versions',
    () => {
      // given: v1.0.0 had packages/a at 0.0.2 and the working tree leaves it at 0.0.2
      // when: the layer compares the package against the tag
      // then: it is not-bumped and the blocker names the unchanged version
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.2');
      commit('release 1.0.0');
      git(['tag', 'v1.0.0']);
      writeManifest('package.json', 'fixture-root', '1.0.1');

      const result = runPackageVersionBumped({ projectRoot: root });
      const row = observedRows(result).find((entry) => entry.name === 'fixture-a');

      expect(result.status).toBe('blocker');
      expect(result.message).toContain('fixture-a 0.0.2 -> 0.0.2 (not bumped)');
      expect(row?.status).toBe('not-bumped');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when manifests at the tag are not JSON or not clean semver, should warn and not call them new',
    () => {
      // given: at v1.0.0 packages/b is malformed JSON and packages/c has version 1.0
      // when: the working tree fixes both manifests and bumps the root
      // then: both rows are unknown with empty previousVersion and the layer warns
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.1');
      writeRaw('packages/b/package.json', 'not-json');
      writeManifest('packages/c/package.json', 'fixture-c', '1.0');
      commit('release 1.0.0');
      git(['tag', 'v1.0.0']);
      writeManifest('package.json', 'fixture-root', '1.0.1');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.2');
      writeManifest('packages/b/package.json', 'fixture-b', '0.0.1');
      writeManifest('packages/c/package.json', 'fixture-c', '0.0.1');

      const result = runPackageVersionBumped({ projectRoot: root });
      const rows = observedRows(result);

      expect(result.status).toBe('warning');
      expect(result.message).toContain('could not compare fixture-b, fixture-c against v1.0.0');
      expect(rows.find((row) => row.name === 'fixture-b')?.status).toBe('unknown');
      expect(rows.find((row) => row.name === 'fixture-b')?.previousVersion).toBe('');
      expect(rows.find((row) => row.name === 'fixture-c')?.status).toBe('unknown');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the current working manifest has a non-semver version, should report it unknown with the tag version',
    () => {
      // given: v1.0.0 shipped packages/a at 0.0.1 and the working tree rewrites it as v0.0.2
      // when: the layer compares the current invalid version to the tag
      // then: the row is unknown but still records the previous version from the tag
      git(['init', '-q']);
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.1');
      commit('release 1.0.0');
      git(['tag', 'v1.0.0']);
      writeManifest('package.json', 'fixture-root', '1.0.1');
      writeManifest('packages/a/package.json', 'fixture-a', 'v0.0.2');

      const result = runPackageVersionBumped({ projectRoot: root });
      const row = observedRows(result).find((entry) => entry.name === 'fixture-a');

      expect(result.status).toBe('warning');
      expect(row).toMatchObject({
        previousVersion: '0.0.1',
        version: 'v0.0.2',
        status: 'unknown'
      });
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(a11y) failure messages are actionable', () => {
  it('when the root manifest is missing, should block and name the missing label', () => {
    // given: an empty temp directory with no package.json
    // when: the layer tries to read the root version
    // then: it blocks with a message and remediation naming the root manifest
    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('blocker');
    expect(result.message).toContain('root package.json is missing or unreadable');
    expect(result.remediation).toContain('peaks release precheck');
  });

  it('when the root version is not clean semver, should block and quote the invalid value', () => {
    // given: a root package.json whose version is "not-semver"
    // when: the layer reads the root version
    // then: it blocks and names the invalid value
    writeManifest('package.json', 'fixture-root', 'not-semver');

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('blocker');
    expect(result.message).toBe('invalid root package.json#version: "not-semver"');
    expect(result.remediation).toContain('clean semver');
  });

  it('when a subpackage manifest is invalid JSON, should block and name that manifest', () => {
    // given: a valid root package.json and malformed packages/a/package.json
    // when: the layer enumerates publishable packages
    // then: it blocks naming the broken manifest path
    writeManifest('package.json', 'fixture-root', '2.0.0');
    writeRaw('packages/a/package.json', '{broken');

    const result = runPackageVersionBumped({ projectRoot: root });

    expect(result.status).toBe('blocker');
    expect(result.message).toContain('packages/a/package.json');
    expect(result.message).toContain('is not valid JSON');
    expect(result.remediation).toContain('peaks release precheck');
  });
});
