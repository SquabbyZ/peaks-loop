// tests/unit/scripts/packages-build-staleness.test.ts
//
// The staleness signal is the SOURCES' CONTENT, not their mtimes. Both directions are pinned,
// because they fail in opposite ways: a `touch` must NOT read as stale, and a content edit that
// preserves the mtime MUST. Split out of `packages-build-prerequisite.test.ts` when that file
// went over the 500-line tests cap; the arms are moved verbatim, with the BDD triple added.
//
// Dimensions: `render`, `integration` and `a11y` are omitted — the operator line, the real-tree
// walk and the refusal text are asserted in the entry file and the lock sibling.

import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ensurePackagesBuilt,
  evaluatePackages,
  writePackageDistStamps
} from '../../../scripts/packages-build-prerequisite.mjs';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  fixture,
  recordingBuild,
  SOURCE_A,
  SOURCE_B,
  writeBuilt
} from '../_setup/packages-build-fixture.js';

declareDimensions(
  'tests/unit/scripts/packages-build-staleness.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the operator-visible build line is asserted in the entry file' },
    { dim: 'integration', reason: 'the real-tree walk and the lock live in the entry file' },
    { dim: 'a11y', reason: 'the refusal text is asserted in the entry file' }
  ]
);

describe('Scenario: behavior — the staleness signal is content-derived', () => {
  // Why this arm exists at all, and why it is not optional on this axis:
  // `scripts/sync-version.mjs` rewrites
  // `packages/peaks-loop-shared/src/version.ts` on every `pretest`, so an
  // mtime rule would read that package as stale on every single run.
  it('should stay fresh when a source is touched but not changed', () => {
    // given: a fresh fixture whose source mtime is moved forward
    // when: evaluatePackages and ensurePackagesBuilt read it
    // then: it stays fresh and nothing is built

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);

    const far = Date.now() + 60_000;
    utimesSync(join(root, 'packages', 'a', 'src', 'index.ts'), far / 1000, far / 1000);

    expect(evaluatePackages(root).fresh).toEqual(['a']);
    expect(ensurePackagesBuilt(root, { runBuild: recordingBuild([]) }).built).toBe(false);
  });

  // The case an mtime rule CANNOT see: same length, same mtime, different
  // text. The test makes the contrast explicit rather than asserting it.
  it('should be stale when a source changes but its mtime is restored', () => {
    // given: a fresh fixture whose source content changes at the same mtime
    // when: evaluatePackages reads it
    // then: the package is stale

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);

    const source = join(root, 'packages', 'a', 'src', 'index.ts');
    const before = statSync(source);
    expect(SOURCE_A.length).toBe(SOURCE_B.length);
    writeFileSync(source, SOURCE_B, 'utf8');
    utimesSync(source, before.atime, before.mtime);
    expect(Math.abs(statSync(source).mtimeMs - before.mtimeMs)).toBeLessThan(1);

    expect(evaluatePackages(root).stale).toEqual(['a']);
  });

  it('should be stale when a package is added after the stamps were written', () => {
    // given: a fresh fixture and then a new package with no dist/
    // when: evaluatePackages reads it
    // then: the new package is missing and the old one stays fresh

    const root = fixture({ a: SOURCE_A });
    writeBuilt(root, 'a');
    writePackageDistStamps(root);
    expect(evaluatePackages(root).fresh).toEqual(['a']);

    const src = join(root, 'packages', 'b', 'src');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'index.ts'), SOURCE_A, 'utf8');

    // `b` has no dist/ yet, so it is missing; `a` is still provably fresh.
    expect(evaluatePackages(root)).toEqual({ missing: ['b'], stale: [], fresh: ['a'] });
  });
});
