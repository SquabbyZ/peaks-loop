// tests/unit/scripts/packages-build-missing.test.ts
//
// The BEHAVIOR half of the packages build prerequisite: a missing `dist/` is built exactly once,
// a stale one is refused rather than rebuilt, and a build that ran is held to the verdict it left
// behind. Split out of `packages-build-prerequisite.test.ts` when that file went over the
// 500-line tests cap; the arms are moved verbatim, with the BDD triple added.
//
// Dimensions: `render`, `integration` and `a11y` are omitted — the operator line, the real-tree
// walk and the refusal text are asserted in the entry file and the lock sibling.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ensurePackagesBuilt,
  evaluatePackages,
  PACKAGES_BUILD_COMMAND,
  PACKAGE_STAMP_RELATIVE_PATH,
  writePackageDistStamps
} from '../../../scripts/packages-build-prerequisite.mjs';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  BUILT,
  collectLog,
  fixture,
  recordingBuild,
  SOURCE_A,
  SOURCE_B,
  writeBuilt
} from '../_setup/packages-build-fixture.js';

declareDimensions(
  'tests/unit/scripts/packages-build-missing.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the operator-visible build line is asserted in the entry file' },
    { dim: 'integration', reason: 'the real-tree walk and the lock live in the entry file' },
    { dim: 'a11y', reason: 'the refusal text is asserted in the entry file' }
  ]
);

describe('Scenario: behavior — a missing dist/ is built, exactly once', () => {
  it('should build every package and report that it was the builder', () => {
    // given: a fixture whose packages have no dist/
    // when: ensurePackagesBuilt runs with a recording build
    // then: the build is called once, the result says built, and every package is fresh

    const root = fixture({ a: SOURCE_A, b: SOURCE_A });
    const calls: string[] = [];
    const { lines, log } = collectLog();

    const result = ensurePackagesBuilt(root, { log, runBuild: recordingBuild(calls) });

    expect(calls).toEqual([root]);
    expect(result.built).toBe(true);
    expect([...result.fresh]).toEqual(['a', 'b']);
    expect(evaluatePackages(root).missing).toEqual([]);
    expect(lines.join('')).toContain(PACKAGES_BUILD_COMMAND);
  });

  // `pnpm -r --filter "./packages/*" run build` SKIPS a package that does not
  // declare a `build` script and exits 0 (measured: `None of the selected
  // packages has a "zz-no-such-script" script`, EXIT=0), so a package added
  // with a `src/` and no `build` script gets here with no `dist/` at all. The
  // stub is the shape this case exists for: every other missing-dist case is
  // given `recordingBuild`, which really emits, so those cases only ever pin
  // the STUB's effect. A case about the module's own post-build verdict has to
  // be given a build that does not emit.
  it('should refuse when the build it ran produced no dist/ at all, instead of reporting the tree as built', () => {
    // given: a package whose build stub emits nothing
    // when: ensurePackagesBuilt runs
    // then: it refuses, the build leg was reached, and no line claims artifacts exist

    const root = fixture({ 'probe-pkg': SOURCE_A });
    const { lines, log } = collectLog();

    expect(() => ensurePackagesBuilt(root, { runBuild: () => {}, log })).toThrowError(
      /refused to start[\s\S]*packages\/probe-pkg\/dist[\s\S]*pnpm build/
    );

    // The control half: the build leg was really reached — the log line below is
    // written before the build runs — and it left no `dist/` to vouch for.
    expect(lines.join('')).toContain('building:');
    expect(existsSync(join(root, 'packages', 'probe-pkg', 'dist'))).toBe(false);
    // And the sentence that made this a silent green is gone: nothing may claim
    // the tests below run against artifacts that do not exist.
    expect(lines.join('')).not.toContain('running against these artifacts');
  });

  // The same assertion, other bucket. `dist/` exists here, so the package is
  // not `missing` — the build simply did not emit everything `src/` requires,
  // which is the shape `scripts/sync-version.mjs` produces on every `predev` /
  // `pretest` / `build` by deleting one emitted file. Exit 0, `stale`
  // non-empty, no assertion, and the suite dies one level in with
  // `Cannot find package …` instead of here.
  it('should refuse when the build leaves an incomplete emit, instead of counting it built', () => {
    // given: a package whose build emits only some of the artifacts src/ requires
    // when: ensurePackagesBuilt runs
    // then: it refuses with the incomplete emit named

    const root = fixture({ a: SOURCE_A });
    // Written before the build runs, so the stamps taken afterwards cover it:
    // the only thing wrong with this tree is that the artifact is absent.
    writeFileSync(join(root, 'packages', 'a', 'src', 'extra.ts'), SOURCE_A, 'utf8');

    expect(() =>
      // Emits `index.js` and nothing else — the build did not finish the job.
      ensurePackagesBuilt(root, { runBuild: (stubRoot: string) => writeBuilt(stubRoot, 'a') })
    ).toThrowError(/refused to start[\s\S]*packages\/a\/dist[\s\S]*pnpm build/);

    // Control: the build did emit — so this is not the `missing` bucket — and
    // the absent artifact is the whole difference.
    expect(existsSync(join(root, 'packages', 'a', 'dist', 'index.js'))).toBe(true);
    expect(existsSync(join(root, 'packages', 'a', 'dist', 'extra.js'))).toBe(false);
  });

  // The generalisation, and the amplifier behind the cwd defect below: for ANY
  // absent `packages/` the verdict is all-empty by construction —
  // `listPackageRoots` answers `[]` for a directory it cannot read — and an
  // empty verdict is exactly what a wrong root looks like from inside the
  // module. A no-op that reports success is the class this module exists to
  // remove, so the entry point refuses instead of vouching.
  it('should refuse a root with no package to check, instead of returning a verdict it did not establish', () => {
    // given: a fixture with no packages at all
    // when: the classifier and the entry point read it
    // then: the classifier is empty and the entry point refuses to vouch

    const root = fixture({});

    // Control half: the CLASSIFIER's answer for this tree is empty, and that is
    // the right answer for a classifier — it reports what it saw. Refusing to
    // vouch for that reading is the entry point's job, so it is pinned there.
    expect(evaluatePackages(root)).toEqual({ missing: [], stale: [], fresh: [] });
    expect(() => ensurePackagesBuilt(root, { runBuild: () => {} })).toThrowError(
      /refused to start[\s\S]*packages/
    );
  });

  it('should not build a second time — the second call sees the first call’s artifacts', () => {
    // given: one fixture built by the first call
    // when: the second call runs
    // then: the build stub is called once and the second result says not built

    const root = fixture({ a: SOURCE_A });
    const calls: string[] = [];
    const options = { runBuild: recordingBuild(calls) };

    expect(ensurePackagesBuilt(root, options).built).toBe(true);
    const second = ensurePackagesBuilt(root, options);

    expect(calls).toHaveLength(1);
    expect(second.built).toBe(false);
    expect([...second.fresh]).toEqual(['a']);
  });

  it('should refuse a stale dist/ instead of rebuilding it', () => {
    // given: a built fixture whose source moved on
    // when: ensurePackagesBuilt runs
    // then: it refuses and the build stub was never called

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);
    // The source moves on after the build.
    writeFileSync(join(root, 'packages', 'a', 'src', 'index.ts'), SOURCE_B, 'utf8');

    const calls: string[] = [];
    expect(() => ensurePackagesBuilt(root, { runBuild: recordingBuild(calls) })).toThrowError(
      /refused to start/
    );
    // The policy is "fail fast", not "silently rebuild" — so the build stub must
    // NOT have been called.
    expect(calls).toEqual([]);
  });

  // "We cannot prove this was built from these sources" and "it is fresh" are
  // not the same sentence. This is also the state of every tree built before
  // this prerequisite existed, so it is the first run's real experience.
  it('should treat a dist/ with no recorded digest as stale rather than guessing it is fresh', () => {
    // given: a built fixture with no stamps
    // when: evaluatePackages reads it
    // then: the package is stale

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');

    expect(evaluatePackages(root).stale).toEqual(['a']);
  });

  // The defect this arm exists for, measured on the real repository:
  // `scripts/sync-version.mjs` deletes `packages/peaks-loop-shared/dist/
  // version.js` on every `predev` / `pretest` / `build`, and because the
  // digest reads `src/` — whose `version.ts` was byte-identical — every
  // package read `fresh` over a tree that could not resolve its own export.
  // A `fresh` verdict has to mean "the artifacts are here", or the suite
  // reports a module-resolution error two minutes later instead of this.
  it('should refuse a dist/ that is missing an emitted file, rather than vouching for it', () => {
    // given: a fresh fixture whose emitted artifact is then deleted
    // when: evaluatePackages and ensurePackagesBuilt read it
    // then: the package is stale and the entry point refuses without building

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    // The source is written BEFORE the digest is taken, so the stamp covers it:
    // the only thing wrong with this tree is that the artifact for it is absent.
    // (Taken in the other order this case passes for the DIGEST's reason, not
    // the artifact's — which is not what it is here to pin.)
    writeFileSync(join(root, 'packages', 'a', 'src', 'version.ts'), SOURCE_A, 'utf8');
    writePackageDistStamps(root);

    // The control half, so the assertion below cannot be about the sources: the
    // same tree WITH the artifact is fresh.
    const artifact = join(root, 'packages', 'a', 'dist', 'version.js');
    writeFileSync(artifact, BUILT, 'utf8');
    expect(evaluatePackages(root).fresh).toEqual(['a']);

    // Now the deletion — the same file, on the same tree, that
    // `scripts/sync-version.mjs` performs on every `predev` / `pretest` /
    // `build`.
    rmSync(artifact, { force: true });

    expect(evaluatePackages(root).fresh).toEqual([]);
    expect(evaluatePackages(root).stale).toEqual(['a']);

    // And the refusal is the one the operator gets: named package, named fix,
    // and no build, so the tree is not repaired behind their back.
    const calls: string[] = [];
    expect(() => ensurePackagesBuilt(root, { runBuild: recordingBuild(calls) })).toThrowError(
      /refused to start/
    );
    expect(calls).toEqual([]);
  });

  // The other half of the rule above, and the half a deleted predicate takes
  // with it. A top-level `src/*.d.ts` is an INPUT to tsc that produces no
  // `.js` of its own — measured on this repository with both probes in
  // `packages/peaks-loop-mut/src` at once, so it cannot be a statement about
  // tsc not having run: the `.ts` probe emitted `.d.ts` + `.d.ts.map` + `.js`,
  // the `.d.ts` probe emitted NOTHING. Read as a source whose artifact is
  // missing, a package holding one is `stale` FOREVER — and because
  // `scripts/check-build-integrity.mjs` applies the same carve-out, it exits
  // 0 on this tree, so the refusal names `pnpm build` as the remedy and no
  // build can ever clear it.
  it('should not expect a dist artifact for a pure .d.ts source, which tsc emits nothing for', () => {
    // given: a package holding a top-level .d.ts source
    // when: evaluatePackages and ensurePackagesBuilt read it
    // then: the package is fresh and the entry point does not build

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    // Written BEFORE the stamp, so the digest covers it: nothing here is stale
    // for the digest's reason, and the only question left is the emit rule.
    writeFileSync(
      join(root, 'packages', 'a', 'src', 'decl-only.d.ts'),
      'declare const d: number;\n',
      'utf8'
    );
    writePackageDistStamps(root);

    expect(evaluatePackages(root)).toEqual({ missing: [], stale: [], fresh: ['a'] });

    // The functional half: the suite proceeds. With the carve-out gone this
    // throws the refusal instead, over a tree the build pipeline calls OK.
    expect(ensurePackagesBuilt(root, { runBuild: recordingBuild([]) }).built).toBe(false);
  });

  // The stamp's `version` is the digest's input definition. A stamp from
  // another one is exactly as unusable as no stamp at all, and the verdict may
  // not depend on the file merely existing — that is what would silently
  // vouch for a digest this module no longer computes.
  it('should not take a stamp written by a different stamp version', () => {
    // given: a fresh package whose stamp version is bumped
    // when: evaluatePackages reads it
    // then: the package is stale

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);
    expect(evaluatePackages(root).fresh).toEqual(['a']);

    const stampsPath = join(root, PACKAGE_STAMP_RELATIVE_PATH);
    const parsed = JSON.parse(readFileSync(stampsPath, 'utf8')) as { version: number };
    writeFileSync(stampsPath, JSON.stringify({ ...parsed, version: parsed.version + 1 }), 'utf8');

    expect(evaluatePackages(root).stale).toEqual(['a']);
  });

  // `hasBuild` is the `.js` filter, and it is the whole difference between
  // this verdict and the one above: a `dist/` holding declarations only is not
  // a build. Counting any file there would judge the package on a digest that
  // cannot correspond to an artifact.
  it('should report a dist/ with no JavaScript as missing, not built', () => {
    // given: a dist/ holding declarations only
    // when: evaluatePackages reads it
    // then: the package is missing

    const root = fixture({ a: SOURCE_A });
    const dist = join(root, 'packages', 'a', 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'index.d.ts'), 'export declare const a: 1;\n', 'utf8');
    // The digest matches; the emit is what is absent.
    writePackageDistStamps(root);

    expect(evaluatePackages(root)).toEqual({ missing: ['a'], stale: [], fresh: [] });
  });

  it('should report a package with no build output as missing, not stale', () => {
    // given: one built package and one with no output
    // when: evaluatePackages reads both
    // then: the unbuilt one is missing and the built one is fresh

    const root = fixture({ a: SOURCE_A, b: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);

    expect(evaluatePackages(root)).toEqual({ missing: ['b'], stale: [], fresh: ['a'] });
  });
});
