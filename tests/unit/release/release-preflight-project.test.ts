// tests/unit/release/release-preflight-project.test.ts
//
// F39 (rid 2026-12-06-governance-batch-3): `pnpm release:preflight` names the
// repository it compares. `--project <path>` points at a repository from any
// working directory; without it the script asks git for the work tree that
// CONTAINS the current directory, so a subdirectory still compares the root. A
// directory outside every repository is a refusal with the reason — never a
// silent comparison of the wrong tree.
//
// The cases drive the REAL script through the same tsx entry point
// `package.json#scripts.release:preflight` uses, against real temp git
// repositories, so argument parsing and the root finder are exercised end to
// end rather than re-implemented by the test.
//
// Dimensions: behavior (which repository is compared), render (the manifest
// count in the output), integration (real git tags + the shipped script),
// a11y (the refusal names `--project`).

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

declareDimensions('tests/unit/release/release-preflight-project.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const TSX = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs');
const SCRIPT = join(process.cwd(), 'scripts/release-preflight.ts');

let roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function git(cwd: string, args: readonly string[]): void {
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { stdio: 'ignore', windowsHide: true }
  );
}

function writeManifest(path: string, name: string, version: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ name, version }), 'utf8');
}

/**
 * A repository at v1.0.0 (root + packages/a tagged), whose WORKING TREE is
 * already bumped to 1.0.1 / 0.0.2. The preflight compares the working manifests
 * against the tag, so this tree must exit 0 and name two manifests.
 */
function makeBumpedRepo(): string {
  const root = makeTempDir('peaks-f39-repo-');
  writeManifest(join(root, 'package.json'), 'fixture-root', '1.0.0');
  writeManifest(join(root, 'packages', 'a', 'package.json'), 'fixture-a', '0.0.1');
  git(root, ['init', '-q']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'release 1.0.0']);
  git(root, ['tag', 'v1.0.0']);
  writeManifest(join(root, 'package.json'), 'fixture-root', '1.0.1');
  writeManifest(join(root, 'packages', 'a', 'package.json'), 'fixture-a', '0.0.2');
  return root;
}

function runPreflight(cwd: string, args: readonly string[]) {
  return spawnSync(process.execPath, [TSX, SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, LC_ALL: 'C', LANG: 'C' }
  });
}

describe('(behavior) the repository is named, not assumed', () => {
  it(
    'when --project points at a repository, should compare that repository from an unrelated cwd',
    () => {
      // given: a bumped repo and a cwd outside it
      // when: --project names the repo
      // then: the run compares its two manifests and exits 0
      const repo = makeBumpedRepo();
      const elsewhere = makeTempDir('peaks-f39-cwd-');

      const result = runPreflight(elsewhere, ['--project', repo]);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('2 publishable manifest(s)');
      expect(result.stdout).toContain('release:preflight OK');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when run from a subdirectory, should find the enclosing git root by default',
    () => {
      // given: a bumped repo and a deep subdirectory inside it
      // when: the preflight runs with no --project
      // then: it compares the ROOT manifests, not the subdirectory
      const repo = makeBumpedRepo();
      const nested = join(repo, 'src', 'deep');
      mkdirSync(nested, { recursive: true });

      const result = runPreflight(nested, []);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('2 publishable manifest(s)');
      expect(result.stdout).toContain('release:preflight OK');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(render) the output names how many manifests were compared', () => {
  it(
    'when the explicit path resolves, should print the manifest count and the tag',
    () => {
      // given: a bumped repo compared from elsewhere
      // when: the preflight runs
      // then: the header counts the manifests and names the previous tag
      const repo = makeBumpedRepo();
      const elsewhere = makeTempDir('peaks-f39-render-');

      const result = runPreflight(elsewhere, [`--project=${repo}`]);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('release:preflight — 2 publishable manifest(s) vs v1.0.0');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('(a11y) a directory outside every repository is a refusal', () => {
  it(
    'when no git root contains the cwd, should refuse and name --project',
    () => {
      // given: a temp directory outside every repository
      // when: the preflight runs with no --project
      // then: it exits 1 with a message naming the missing work tree and the fix
      const elsewhere = makeTempDir('peaks-f39-nogit-');

      const result = runPreflight(elsewhere, []);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('no git work tree contains');
      expect(result.stderr).toContain('--project <path>');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when --project has no value, should refuse with a usage error',
    () => {
      // given: an invocation whose --project flag is incomplete
      // when: the preflight runs
      // then: it exits 1 and says the flag requires a path
      const elsewhere = makeTempDir('peaks-f39-flag-');

      const result = runPreflight(elsewhere, ['--project']);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('--project requires a repository path');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
