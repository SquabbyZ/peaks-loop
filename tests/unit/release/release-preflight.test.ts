// tests/unit/release/release-preflight.test.ts
//
// F35 (rid 2026-12-05-governance-batch-2): `pnpm release:preflight` runs BEFORE
// `pnpm build` and compares the root package plus every `packages/*/package.json`
// against the previous release tag, through the SAME layer the release precheck
// runs (`runPackageVersionBumped`). Its four row states — bumped / not-bumped /
// new / unknown — and the exit codes are pinned here.
//
// Dimensions: behavior (verdict + exit code), render (every unbumped name is
// listed), integration (real git tags, real manifests), a11y (unknown is never
// reported as safe).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { runReleasePreflight } from '../../../src/services/release/release-preflight.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/release/release-preflight.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const GITLINK_SHA = '1111111111111111111111111111111111111111';

let root: string;

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-release-preflight-'));
  git(['init', '-q']);
});

function git(args: readonly string[]): void {
  execFileSync(
    'git',
    ['-C', root, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { stdio: 'ignore', windowsHide: true }
  );
}

function writeManifest(path: string, name: string, version: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), JSON.stringify({ name, version }));
}

/** Write the manifests and tag them as one release. */
function release(version: string, manifests: readonly [string, string][]): void {
  writeManifest('package.json', 'fixture-root', version);
  for (const [path, packageVersion] of manifests) {
    writeManifest(path, `fixture-${path.split('/')[1]}`, packageVersion);
  }
  git(['add', '-A']);
  git(['commit', '-m', `release ${version}`]);
  git(['tag', `v${version}`]);
}

describe('(behavior) the verdict maps every row state to an exit code', () => {
  it(
    'when every manifest moved past the tag, should be ok and exit 0',
    () => {
      // given: v1.0.0, then v1.0.1 bumping root and the subpackage
      // when: the preflight runs
      // then: it is ok and every row is bumped
      release('1.0.0', [['packages/a/package.json', '0.0.1']]);
      release('1.0.1', [['packages/a/package.json', '0.0.2']]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.ok).toBe(true);
      expect(verdict.exitCode).toBe(0);
      expect(verdict.status).toBe('ok');
      expect(verdict.packages.map((row) => row.status)).toEqual(['bumped', 'bumped']);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a subpackage keeps its previous version, should block and exit 1',
    () => {
      // given: v1.0.1 bumped only the root
      // when: the preflight runs
      // then: it blocks, exits 1, and names the stale subpackage
      release('1.0.0', [['packages/a/package.json', '0.0.1']]);
      release('1.0.1', [['packages/a/package.json', '0.0.1']]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.ok).toBe(false);
      expect(verdict.exitCode).toBe(1);
      expect(verdict.status).toBe('blocker');
      expect(verdict.notBumped.map((row) => row.name)).toEqual(['fixture-a']);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a package did not exist at the tag, should treat it as new and stay ok',
    () => {
      // given: v1.0.0 had no packages/b
      // when: v1.0.1 introduces it while bumping everything else
      // then: the new row is not a failure
      release('1.0.0', [['packages/a/package.json', '0.0.1']]);
      release('1.0.1', [
        ['packages/a/package.json', '0.0.2'],
        ['packages/b/package.json', '0.0.1']
      ]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.ok).toBe(true);
      expect(verdict.exitCode).toBe(0);
      expect(verdict.packages.find((row) => row.name === 'fixture-b')?.status).toBe('new');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a manifest cannot be read at the tag, should be unknown and exit 1',
    () => {
      // given: packages/b/package.json is a gitlink at v1.0.0
      // when: v1.0.1 turns it into a real manifest
      // then: the row is unknown, the verdict is not ok, and the exit is 1
      writeManifest('package.json', 'fixture-root', '1.0.0');
      writeManifest('packages/a/package.json', 'fixture-a', '0.0.1');
      git(['add', '-A']);
      git([
        'update-index',
        '--add',
        '--cacheinfo',
        `160000,${GITLINK_SHA},packages/b/package.json`
      ]);
      git(['commit', '-m', 'release 1.0.0']);
      git(['tag', 'v1.0.0']);
      release('1.0.1', [
        ['packages/a/package.json', '0.0.2'],
        ['packages/b/package.json', '0.0.1']
      ]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.unknown.map((row) => row.name)).toEqual(['fixture-b']);
      expect(verdict.ok).toBe(false);
      expect(verdict.exitCode).toBe(1);
      expect(verdict.status).toBe('warning');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(render) every unbumped package is listed, not just the first', () => {
  it(
    'when two packages are stale, should name both in notBumped',
    () => {
      // given: v1.0.1 bumped the root and left a and b on their old versions
      // when: the preflight runs
      // then: both names are present in one verdict
      release('1.0.0', [
        ['packages/a/package.json', '0.0.1'],
        ['packages/b/package.json', '0.0.1']
      ]);
      release('1.0.1', [
        ['packages/a/package.json', '0.0.1'],
        ['packages/b/package.json', '0.0.1']
      ]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.notBumped.map((row) => row.name).sort()).toEqual(['fixture-a', 'fixture-b']);
      expect(verdict.message).toContain('fixture-a');
      expect(verdict.message).toContain('fixture-b');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(a11y) an unprovable comparison is never reported as safe', () => {
  it(
    'when no earlier tag is visible, should exit 1 instead of passing silently',
    () => {
      // given: the only tag equals the current version, as a shallow clone leaves it
      // when: the preflight runs
      // then: it is a warning, not ok, and exits 1
      release('1.0.0', [['packages/a/package.json', '0.0.1']]);

      const verdict = runReleasePreflight({ projectRoot: root });

      expect(verdict.status).toBe('warning');
      expect(verdict.ok).toBe(false);
      expect(verdict.exitCode).toBe(1);
      expect(verdict.previousTag).toBe('');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(integration) the script is wired as a pre-build step', () => {
  it(
    'when package.json is read, should expose release:preflight through tsx',
    () => {
      // given: the shipped package.json
      // when: the release:preflight entry is inspected
      // then: it runs the TS entry point through the repo's tsx resolver
      const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      };

      expect(pkg.scripts['release:preflight']).toBe(
        'node node_modules/tsx/dist/cli.mjs scripts/release-preflight.ts'
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
