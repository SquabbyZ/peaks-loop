// tests/unit/services/codegraph/_codegraph-exclude-reconciler-helpers.ts
//
// Fixtures for the two `codegraph-exclude-reconciler` test files: the include
// list and the real upstream default rules, temp-project creation with per-file
// cleanup, the read-only-adapter fixtures, and the `reconcile` shorthand.
// Extracted when the original test file sat over the 500-line root-`tests/` cap;
// every fixture is unchanged.
//
// The `afterEach` cleanup hook is registered HERE, once per importing test file
// (vitest isolates modules per file). No `it()` lives here and the filename has
// no `.test.ts` suffix, so the unit collection ignores it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';

import { reconcileCodegraphExclude } from '../../../../src/services/codegraph/codegraph-exclude-reconciler.js';

// The include list upstream ships, trimmed to the extensions this repo
// actually uses. The reconciler must not care about the rest.
export const INCLUDE = ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'];

export const ARTIFACTS_RULE = `${'**'}/artifacts/${'**'}`;
export const RELEASE_RULE = `${'**'}/release/${'**'}`;
export const VENDOR_RULE = `${'**'}/vendor/${'**'}`;
export const BIN_RULE = `${'**'}/bin/${'**'}`;
export const PUBLISH_RULE = `${'**'}/publish/${'**'}`;

// Harmless defaults that must never be proposed for removal.
export const HARMLESS_EXCLUDES = [
  `${'**'}/node_modules/${'**'}`,
  `${'**'}/dist/${'**'}`,
  `${'**'}/coverage/${'**'}`
];

export const REAL_RULES: ReadonlyArray<{ rule: string; blockedFile: string }> = [
  { rule: ARTIFACTS_RULE, blockedFile: 'src/services/artifacts/artifact-service.ts' },
  { rule: RELEASE_RULE, blockedFile: 'src/services/release/release-state.ts' },
  {
    rule: VENDOR_RULE,
    blockedFile: 'packages/peaks-loop-internal-runtime/src/vendor/claude-adapter.ts'
  },
  { rule: BIN_RULE, blockedFile: 'bin/peaks.js' },
  { rule: PUBLISH_RULE, blockedFile: 'tests/unit/publish/lockstep-three-packages.test.ts' }
];

const tempProjects: string[] = [];

afterEach(() => {
  while (tempProjects.length > 0) {
    const project = tempProjects.pop();
    if (project) {
      rmSync(project, { recursive: true, force: true });
    }
  }
});

// ── fixtures ────────────────────────────────────────────────────────

/** A tracked temp directory with no git work tree, cleaned up after the test. */
export function makeBareProject(prefix: string): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  tempProjects.push(project);
  return project;
}

export function runGit(project: string, args: string[]): void {
  execFileSync('git', ['-C', project, ...args], {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
}

// Create a throwaway git work tree containing `files`, all committed.
export function createGitProject(files: readonly string[]): string {
  const project = makeBareProject('peaks-cg-reconciler-');

  for (const file of files) {
    const absolutePath = join(project, file);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, 'export const fixture = 1;\n', 'utf8');
  }

  runGit(project, ['init']);
  runGit(project, ['add', '-A']);
  runGit(project, [
    '-c',
    'user.email=rd@example.test',
    '-c',
    'user.name=rd-fixture',
    'commit',
    '-m',
    'fixture',
    '--no-verify'
  ]);

  return project;
}

// Write `codegraph.json` AFTER the commit so it stays untracked
// (it never appears in `git ls-files`, exactly as in a real checkout).
export function writeCodegraphConfig(
  project: string,
  include: readonly string[],
  exclude: readonly string[]
): void {
  mkdirSync(join(project, '.codegraph'), { recursive: true });
  writeFileSync(
    join(project, 'codegraph.json'),
    `${JSON.stringify({ version: 1, include, exclude }, null, 2)}\n`,
    'utf8'
  );
}

export function reconcile(trackedFiles: readonly string[], exclude: readonly string[]) {
  return reconcileCodegraphExclude({
    trackedFiles,
    include: INCLUDE,
    exclude,
    admissionModel: 'include-whitelist'
  });
}
