/**
 * tests/unit/scripts/capability-usage-compare.test.ts
 *
 * rid-545. The pure comparison behind the capability-usage ratchet: `--check` reads a committed
 * baseline of unreferenced command names and fails on a name that is unreferenced now but absent
 * from it. The rule lives in `scripts/capability-usage-compare.mjs` because
 * `scripts/audit-capability-usage.mjs` runs its scan at import — importing the script walks the
 * tree and exits, so no arm could read the rule out of it.
 *
 * The module is loaded through `pathToFileURL` + a local type, the idiom
 * `tests/unit/scripts/test-changed-classify.test.ts` uses for its sibling `scripts/*.mjs`.
 *
 * Dimensions: behavior and render are covered; integration is omitted because the module is pure
 * (no fs, process, env or clock), and a11y is omitted because it renders no human-facing text —
 * the exit codes live in the script that owns the I/O.
 */

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const MODULE_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'capability-usage-compare.mjs')).href;

type CompareResult = { added: string[]; removed: string[] };
type CompareModule = {
  compareUnreferenced(
    baselineNames: readonly string[],
    currentNames: readonly string[]
  ): CompareResult;
};

async function loadModule(): Promise<CompareModule> {
  return (await import(MODULE_URL)) as CompareModule;
}

declareDimensions(
  'tests/unit/scripts/capability-usage-compare.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the module is pure — there is no fs, process, env or clock boundary to cross'
    },
    {
      dim: 'a11y',
      reason:
        'the module renders no human-facing text; the exit codes and messages belong to the script that owns the I/O'
    }
  ]
);

describe('Scenario: behavior — set semantics, not multiset arithmetic', () => {
  it('when a name is unreferenced now but absent from the baseline, should report it as added', async () => {
    // given: a baseline that never held `brand-new`
    // when: the current measurement carries it
    // then: it is the one added name, and nothing is removed
    const mod = await loadModule();
    expect(mod.compareUnreferenced(['keep'], ['brand-new', 'keep'])).toEqual({
      added: ['brand-new'],
      removed: []
    });
  });

  it('when a baseline name is no longer unreferenced, should report it as removed', async () => {
    // given: a baseline holding `wired` and a measurement without it
    // when: the two sets are compared
    // then: it is the one removed name — information, not a failure
    const mod = await loadModule();
    expect(mod.compareUnreferenced(['keep', 'wired'], ['keep'])).toEqual({
      added: [],
      removed: ['wired']
    });
  });

  it('when both sets moved in opposite directions, should report each side once', async () => {
    // given: a baseline missing one name and holding another the measurement lost
    // when: the two sets are compared
    // then: the new name is added and the gone name is removed, in one answer
    const mod = await loadModule();
    expect(mod.compareUnreferenced(['old'], ['new'])).toEqual({ added: ['new'], removed: ['old'] });
  });

  it('when both sets are empty, should return two empty lists', async () => {
    // given: no names on either side
    // when: the comparison runs
    // then: nothing is added and nothing is removed — the empty diff is not a regression
    const mod = await loadModule();
    expect(mod.compareUnreferenced([], [])).toEqual({ added: [], removed: [] });
  });

  it('when either input repeats a name, should collapse the duplicate', async () => {
    // given: repeated names in both inputs
    // when: the sets are compared
    // then: each name appears once, and set membership decides its side
    const mod = await loadModule();
    expect(mod.compareUnreferenced(['alpha', 'alpha', 'beta'], ['beta', 'gamma', 'gamma'])).toEqual(
      {
        added: ['gamma'],
        removed: ['alpha']
      }
    );
  });
});

describe('Scenario: render — the returned shape is the ratchet contract', () => {
  it('when the comparison returns, should carry exactly the added and removed arrays', async () => {
    // given: any two name sets
    // when: the result is read
    // then: its keys are exactly `added` and `removed`, both arrays
    const mod = await loadModule();
    const result = mod.compareUnreferenced(['a'], ['b']);
    expect(Object.keys(result).sort()).toEqual(['added', 'removed']);
    expect(Array.isArray(result.added)).toBe(true);
    expect(Array.isArray(result.removed)).toBe(true);
  });

  it('when the inputs arrive unsorted, should print both lists sorted', async () => {
    // given: unsorted names with several differences on each side
    // when: the comparison runs
    // then: both lists are sorted, so a run's output does not depend on input order
    const mod = await loadModule();
    expect(
      mod.compareUnreferenced(['mike', 'alpha', 'zeta'], ['zulu', 'beta', 'alpha', 'mike', 'beta'])
    ).toEqual({ added: ['beta', 'zulu'], removed: ['zeta'] });
  });
});
