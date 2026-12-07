// tests/unit/scripts/packages-build-prerequisite.test.ts
//
// The build prerequisite of the test entry points: `packages/*/dist` must exist, and must have been
// built from the `packages/*/src` on disk. This entry file keeps the REAL-TREE integration arms,
// the operator-facing render arms and the refusal (a11y) arms. The behavior arms and the lock's
// wait/age/re-read arms live in the sibling files this split created; every arm moved verbatim,
// with the BDD triple added.
//
// The defect: `dist/` is gitignored, so a clean checkout has no package build output; all four
// workspace packages resolve through `node_modules` to built `dist/` and are deliberately NOT
// aliased to `src/`. The failure does not read as a missing build — measured on this tree, one
// unit file fails with `Failed to resolve entry for package "peaks-loop-internal-runtime"`, which
// blames `package.json` configuration. `package.json#scripts.pretest` built ONE of the four
// packages and every other entry point had no hook at all.
//
// Dimensions: all four have a `describe` here or in a sibling. `render` is a real surface — the
// module writes the line that tells the operator an implicit build happened.
//
// Pinned by `CONFIG_READER_MAP`: the "recursive filter" arm reads `pnpm-workspace.yaml` from
// `REPO_ROOT`, so that read must stay in THIS file (the map names it as the key's reader).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import setup from '../../_global-setup/packages-build.js';
import { REBUILD_COMMAND } from '../../../scripts/dist-freshness.mjs';
import {
  ensurePackagesBuilt,
  evaluatePackages,
  listPackageRoots,
  PACKAGES_BUILD_COMMAND,
  PACKAGE_STAMP_RELATIVE_PATH,
  staleMessage
} from '../../../scripts/packages-build-prerequisite.mjs';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  collectLog,
  fixture,
  packageNamesFromGit,
  packageNamesFromNodeModules,
  recordingBuild,
  REPO_ROOT,
  SOURCE_A,
  writeBuilt
} from '../_setup/packages-build-fixture.js';

declareDimensions(
  'tests/unit/scripts/packages-build-prerequisite.test.ts',
  ['integration', 'render', 'a11y'],
  [{ dim: 'behavior', reason: 'the missing/stale arms live in packages-build-missing.test.ts' }]
);

// ── integration: the real tree ───────────────────────────────────────

describe('Scenario: integration — the walk covers the real packages/*', () => {
  const walked = listPackageRoots(REPO_ROOT)
    .map((pkg) => pkg.name)
    .sort();

  // Set equality, not a count: a dropped subtree or a narrowed root breaks it,
  // and a NEW PACKAGE does not — both sides see it.
  it('should reach every package git reports under packages/', () => {
    // given: the real repository, and git's index as the enumeration
    // when: listPackageRoots walks the repository root
    // then: every package git reports under packages/ is reached, as a set equality

    expect(walked).toEqual(packageNamesFromGit());
  });

  it('should reach every package the tests can actually resolve through node_modules', () => {
    // given: the packages the tests resolve through node_modules
    // when: listPackageRoots walks the repository root
    // then: the same package set is reached

    expect(walked).toEqual(packageNamesFromNodeModules());
  });

  // State-independent, deliberately: this file must not pin whether the
  // working tree happens to be built right now. What it pins is that the
  // classification is total and disjoint, so no package can be silently
  // dropped from the verdict.
  it('should partition every package it walked into exactly one bucket', () => {
    // given: the real tree, whatever its build state
    // when: evaluatePackages classifies it
    // then: every walked package lands in exactly one of missing / stale / fresh

    const verdict = evaluatePackages(REPO_ROOT);
    const bucketed = [...verdict.missing, ...verdict.stale, ...verdict.fresh].sort();

    expect(bucketed).toEqual(walked);
    expect(new Set(bucketed).size).toBe(bucketed.length);
  });

  // The defect in `pretest` was `--filter peaks-loop-shared`, i.e. one of
  // four. `-r` plus the workspace glob is what makes the command topology-
  // correct without this slice restating the order; the glob is read from
  // `pnpm-workspace.yaml` rather than typed here, so the two cannot drift.
  it('should build with a recursive filter, so pnpm resolves the dependency order', () => {
    // given: the workspace glob and the build command
    // when: both are read
    // then: the command is recursive over ./packages/* and runs build

    const workspace = readFileSync(join(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toContain('./packages/*');
    expect(PACKAGES_BUILD_COMMAND).toContain('-r ');
    expect(PACKAGES_BUILD_COMMAND).toContain('./packages/*');
    expect(PACKAGES_BUILD_COMMAND).toContain('run build');
  });

  // Measured: `files: ["dist/**"]` ships anything inside `dist/`, and
  // `peaks-loop-internal-runtime` ships its whole `src/` because it declares
  // no `files` field at all. Neither may be given a new published file.
  it('should keep the stamps outside every package, so no tarball can carry them', () => {
    // given: the stamp path
    // when: it is inspected
    // then: it sits exactly two segments down, outside every dist/

    expect(PACKAGE_STAMP_RELATIVE_PATH.startsWith('packages/')).toBe(true);
    expect(PACKAGE_STAMP_RELATIVE_PATH.split('/')).toHaveLength(2);
  });

  // The recorded failure: `cd tests && vitest run --config ../vitest.config.ts
  // unit/cli/vendor-detect.test.ts` printed `[packages-build] 0 workspace
  // package(s) already built from their current src/` and exited 0, while
  // vitest's own root was the repository (`RUN v4.1.10 D:/peaks-loop`). The
  // setup was passing `process.cwd()` — `tests/` — and `tests/packages` does
  // not exist, so `listPackageRoots` answered `[]`, every verdict array was
  // empty, and the prerequisite checked nothing while reporting success. On a
  // clean checkout that is the un-guarded run the preflight exists to prevent.
  // The mutant this case pins is that one line: hand the setup
  // `process.cwd()` back and the line it writes reports 0 packages from a
  // subdirectory.
  //
  // The setup writes its line straight to `process.stdout` — it has no `io`
  // seam to inject the way the CLI does — so the line is read by capturing it.
  // What is called is the real entry point, not a helper: the property has to
  // hold for the thing vitest actually runs.
  it('should guard the repository when the runner is started in a subdirectory, because its root is not the cwd', () => {
    // given: the real setup run with process.cwd() inside tests/
    // when: the real setup entry point runs
    // then: it finds the repository's packages instead of reporting 0

    const cwd = process.cwd();
    const captured: string[] = [];
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      if (typeof chunk === 'string') captured.push(chunk);
      return true;
    });

    try {
      process.chdir(join(REPO_ROOT, 'tests'));
      expect(() => setup()).not.toThrow();
    } finally {
      stdout.mockRestore();
      process.chdir(cwd);
    }

    // The count is deliberately not pinned: this file must not depend on whether
    // the working tree is built right now, and what is pinned is that the guard
    // found the repository's packages instead of none.
    expect(captured.join('')).not.toContain('0 workspace package(s)');
  });
});

// ── render: what the operator sees ───────────────────────────────────

describe('Scenario: render — the run states whether it built', () => {
  // This line is the answer to "does an implicit build mask a missing CI
  // build step?" — the run cannot be silent about having built.
  it('should name the packages it is about to build, and the command it runs', () => {
    // given: a fixture with two unbuilt packages
    // when: ensurePackagesBuilt runs
    // then: the log names the packages, the command, and the artifact sentence

    const root = fixture({ a: SOURCE_A, b: SOURCE_A });
    const { lines, log } = collectLog();

    ensurePackagesBuilt(root, { log, runBuild: recordingBuild([]) });

    const text = lines.join('');
    expect(text).toContain('a, b');
    expect(text).toContain(PACKAGES_BUILD_COMMAND);
    expect(text).toContain('the tests below are running against these artifacts');
  });

  // The complementary half: a fresh tree produces no build chatter, so the
  // line above means something when it does appear.
  it('should write nothing when nothing needed building', () => {
    // given: a fixture that is already fresh
    // when: ensurePackagesBuilt runs
    // then: the result says not built and the log is empty

    const root = fixture({ a: SOURCE_A });
    ensurePackagesBuilt(root, { runBuild: recordingBuild([]) });
    const { lines, log } = collectLog();

    const result = ensurePackagesBuilt(root, { log, runBuild: recordingBuild([]) });

    expect(result.built).toBe(false);
    expect(lines).toEqual([]);
  });
});

// ── a11y: the refusal ────────────────────────────────────────────────

describe('Scenario: a11y — the refusal names the packages and the exact remedy', () => {
  it('should name every stale package and the exact remediation command', () => {
    // given: a list of stale packages
    // when: staleMessage renders
    // then: it names each dist/ path, the rebuild command and the refusal

    const message = staleMessage(['peaks-loop-shared', 'peaks-loop-mut']);

    expect(message).toContain('packages/peaks-loop-shared/dist');
    expect(message).toContain('packages/peaks-loop-mut/dist');
    expect(message).toContain(REBUILD_COMMAND);
    expect(message).toContain('refused to start');
  });

  // The reader has to know the suite did NOT rebuild for them, or the fix
  // reads as optional.
  it('should say the build is not silent, not that the packages are merely old', () => {
    // given: a stale package
    // when: staleMessage renders
    // then: it says the packages were not rebuilt silently

    expect(staleMessage(['peaks-loop-shared'])).toContain('not rebuilt silently');
  });

  it('should carry the same text out of a real refusal', () => {
    // given: a built fixture that is stale
    // when: ensurePackagesBuilt refuses
    // then: the thrown message names the package's dist/ and the rebuild command

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');

    let thrown: Error | undefined;
    try {
      ensurePackagesBuilt(root, { runBuild: recordingBuild([]) });
    } catch (error) {
      thrown = error as Error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown?.message).toContain('packages/a/dist');
    expect(thrown?.message).toContain(REBUILD_COMMAND);
  });
});
