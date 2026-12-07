/**
 * tests/unit/scripts/test-changed-classify.test.ts
 *
 * rid `2026-10-10-gate-classifier-backstop-repair`. The push gate's leg 2
 * (`.husky/pre-push` → `pnpm test:changed` → `scripts/test-changed.mjs`) classifies the diff,
 * and the classification lives in `scripts/test-changed-classify.mjs` because the runner runs
 * its whole flow at import, so no arm could read a rule out of it.
 *
 * WHAT THIS FILE EXISTS TO KEEP TRUE — two structural rules. (1) The guard tier is an ADDITION to
 * a mapping: while it fed the mapping, `A README.md` and `A .github/**` selected 13 guard files
 * instead of the whole suite, so the `unmapped` arms below hold the backstop. (2) The tier rides
 * EVERY subset verdict. The trigger/generatedAt, tree-binding, runner-e2e and a11y arms live in
 * the sibling files this split created.
 *
 * Dimensions: `render` is omitted — the classifier renders nothing (its verdict is an object,
 * and its human-facing rendering is the runner's stderr, asserted under `a11y` in
 * `test-changed-classify-a11y.test.ts`). `integration` lives in its own two siblings.
 */

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  FILE_SET_CASES,
  MAPPED_CONTENT_ONLY,
  UNMAPPED_DIFFS,
  loadModule,
  tierOf
} from './_test-changed-classify-helpers.js';

declareDimensions(
  'tests/unit/scripts/test-changed-classify.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    {
      dim: 'integration',
      reason: 'fs/plant/e2e arms live in test-changed-classify-tree-binding and -runner'
    },
    {
      dim: 'a11y',
      reason: 'the runner stderr narration is asserted in test-changed-classify-a11y.test.ts'
    }
  ]
);

// ---------------------------------------------------------------------------
// behavior — the backstop: an unmapped diff is the whole suite, guards or no guards
// ---------------------------------------------------------------------------

describe('Scenario: behavior — a diff that reaches no mapping runs the whole suite', () => {
  it.each(UNMAPPED_DIFFS)(
    'when the diff reports %s for %s, should run the whole suite rather than the guard subset',
    async (status, path) => {
      // given: a §0 row — a diff that maps to no test file and no src area
      // when:  the pre-push classifier classifies it
      // then:  mode is full by the unmapped reason, and no guard list stands in for the suite
      const mod = await loadModule();
      const plan = mod.classifyChanged([{ status, path }]);

      expect(plan.mode, `${status} ${path} must not degrade to a guard subset`).toBe('full');
      expect(plan.code).toBe('unmapped');
      expect(plan.paths).toEqual([]);
      for (const guard of mod.GATE_GUARD_SUITES) {
        expect(plan.paths, `${guard} must not be substituted for the whole suite`).not.toContain(
          guard
        );
      }
    }
  );

  it('when a content-only diff reaches a mapped area, should still be a subset', async () => {
    // given: the §0 control shape, which must not regress into the guard-subset defect either
    // when:  the classifier classifies it
    // then:  the area mapping is the answer AND the whole-tree guards ride with it, unconditionally
    const mod = await loadModule();
    const plan = mod.classifyChanged([MAPPED_CONTENT_ONLY]);

    expect(plan.mode).toBe('subset');
    expect(plan.code).toBe('subset');
    expect(plan.paths).toContain('tests/unit/services');
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
  });
});

// ---------------------------------------------------------------------------
// behavior — the guards are an ADDITION to a mapping (R1 / R2 / R3)
// ---------------------------------------------------------------------------

describe('Scenario: behavior — the population guards are added to a mapping', () => {
  it.each(FILE_SET_CASES)(
    'when the diff reports %s for a gated file, should select the population guards',
    async (status, path) => {
      // given: a diff entry whose STATUS changes the file population
      // when:  the pre-push classifier classifies it
      // then:  the whole-tree guards run alongside the area subset, never the whole suite
      const mod = await loadModule();
      const plan = mod.classifyChanged([{ status, path }]);

      expect(plan.mode, `${status} must not degrade to the whole suite`).toBe('subset');
      expect(plan.code).toBe('subset');
      expect(plan.paths, `${status} must reach the population guards`).toContain(
        mod.STANDARDS_GUARD_PATH
      );
      expect(plan.paths, `${status} must keep the area subset`).toContain('tests/unit/services');
    }
  );

  it('when the diff only changes file contents, should still run the population guards', async () => {
    // given: a content-only change (M) to a gated file — the shape that used to skip the guards
    // when:  the classifier classifies it
    // then:  the area subset runs AND the whole-tree guards run with it — see GATE_GUARD_SUITES
    const mod = await loadModule();
    const plan = mod.classifyChanged([MAPPED_CONTENT_ONLY]);

    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
    expect(plan.paths).toContain(mod.LINT_GUARD_PATH);
    expect(plan.paths).toContain('tests/unit/services');
  });

  it('when the baseline artifact moves content, should run both of its guard suites', async () => {
    // given: the gate artifact with content actually moved, and its guard suites named as a rule
    // when:  the classifier classifies it
    // then:  every member of GATE_GUARD_SUITES runs, asserted by membership — so broadening the
    //        constant cannot redden the arm that protects the broadening
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }]);

    expect(plan.mode).toBe('subset');
    expect(plan.code).toBe('r1-readers');
    expect(mod.GATE_GUARD_SUITES.length, 'one suite would mean R1 never covered the lint leg').toBe(
      2
    );
    for (const suite of mod.GATE_GUARD_SUITES) {
      expect(plan.paths, `${suite} guards the gate artifact and must run`).toContain(suite);
    }
  });

  it('when only the baseline generatedAt moved, should run zero tests and say so', async () => {
    // given: the runner's measurement — the artifact differs from its base blob by generatedAt alone
    // when:  the classifier is told so
    // then:  mode is none: 0 tests, said out loud, and no guard suite is paid for
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }], {
      baselineContentMoved: false
    });

    expect(plan.mode).toBe('none');
    expect(plan.code).toBe('baseline-inert');
    expect(plan.paths).toEqual([]);
    expect(plan.reasons.join(' ')).toMatch(/generatedAt/);
  });

  it('when the option is omitted, should fail closed and run the guard suites', async () => {
    // given: a caller that read the artifact but never passed the fact across
    // when:  the classifier is invoked with no options at all
    // then:  the safe reading wins — content moved — so a content change cannot cost 0 tests
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }]);

    expect(plan.mode, 'the omitted option must not select the 0-test verdict').toBe('subset');
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
  });

  it('when the artifact is inert or moved, should separate the 0-test path from the guard path', async () => {
    // given: the two readings of ONE artifact diff — the whole point of the runner's measurement
    // when:  both are classified
    // then:  an inert regeneration costs 0 tests and a content move costs the guard suites: the
    //        cheap path exists, and it cannot be reached by a content change
    const mod = await loadModule();
    const diff = [{ status: 'M', path: mod.BASELINE_REL }];
    const inert = mod.classifyChanged(diff, { baselineContentMoved: false });
    const moved = mod.classifyChanged(diff, { baselineContentMoved: true });

    expect(inert.mode).toBe('none');
    expect(inert.paths, 'an inert regeneration must select no test at all').toEqual([]);
    expect(moved.mode).toBe('subset');
    expect(moved.paths, 'a content move must run every gate guard suite').toEqual(tierOf(mod));
  });

  it('when the file that defines the population changes, should run the population guards', async () => {
    // given: R3's shape — an M-status edit to the file that DEFINES the censused population
    // when:  the classifier classifies it
    // then:  the guards run; R3 is told apart from R1 by its own reason line, not the lint path
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.CENSUS_POLICY_REL }]);

    expect(plan.mode).toBe('subset');
    expect(plan.code).toBe('subset');
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
    expect(plan.reasons.join(' '), 'R3 must be the rule that fired, and say so itself').toMatch(
      /DEFINES the censused population/
    );
  });
});

// ---------------------------------------------------------------------------
// behavior — mergeEntries unions statuses (AC6)
// ---------------------------------------------------------------------------

describe('Scenario: behavior — one path, two statuses, one order-independent answer', () => {
  const TWO_STATUS = 'src/services/distribution/index-then-deleted.ts';

  it('when a path is both M and D, should read as a file-set change whatever the order', async () => {
    // given: the runner's `[...staged, ...unstaged]` feed — the same path with two statuses
    // when:  both orders are classified
    // then:  the verdicts are identical, and both fire the population guards
    const mod = await loadModule();
    const stagedFirst = mod.classifyChanged([
      { status: 'M', path: TWO_STATUS },
      { status: 'D', path: TWO_STATUS }
    ]);
    const unstagedFirst = mod.classifyChanged([
      { status: 'D', path: TWO_STATUS },
      { status: 'M', path: TWO_STATUS }
    ]);

    expect(stagedFirst).toEqual(unstagedFirst);
    for (const plan of [stagedFirst, unstagedFirst]) {
      expect(plan.paths, 'a D hiding behind an M would skip R2').toContain(
        mod.STANDARDS_GUARD_PATH
      );
    }
  });

  it('when every occurrence of a path is M, should keep it a content change', async () => {
    // given: the inverse of the union rule — nothing in the diff changes the file set
    // when:  mergeEntries and the classifier read it
    // then:  the status stays content-only, so R2 does not fire. The guard tier still runs, so the
    //        path list can no longer witness R2 at all — the reason line is what must stay absent
    const mod = await loadModule();
    const merged = mod.mergeEntries([
      { status: 'M', path: TWO_STATUS },
      { status: 'M', path: TWO_STATUS }
    ]);

    expect(merged).toEqual([{ status: 'M', path: TWO_STATUS }]);
    const plan = mod.classifyChanged([{ status: 'M', path: TWO_STATUS }]);
    expect(plan.reasons.join(' '), 'an all-M diff is not a file-set change').not.toMatch(
      /file set changed/
    );
  });

  it('when an entry carries no readable status, should fail closed as a population change', async () => {
    // given: a status the parser could not read — the gate's unknown case
    // when:  it is classified
    // then:  it counts as a file-set change, so the guards run rather than being suppressed
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ path: TWO_STATUS }]);

    expect(mod.isPopulationChange(''), 'an unreadable status must not read as content-only').toBe(
      true
    );
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
  });

  it('when the status letter is readable, should key the population change on the letter', async () => {
    // given: the set the module publishes, and the statuses outside it
    // when:  each is asked
    // then:  exactly the file-set statuses read as population changes
    const mod = await loadModule();
    for (const status of mod.FILE_SET_STATUSES) {
      expect(mod.isPopulationChange(status), `${status} changes the file set`).toBe(true);
    }
    for (const status of ['M', 'T']) {
      expect(mod.isPopulationChange(status), `${status} changes contents, not the file set`).toBe(
        false
      );
    }
  });
});
