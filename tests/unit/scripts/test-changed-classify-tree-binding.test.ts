/**
 * tests/unit/scripts/test-changed-classify-tree-binding.test.ts
 *
 * THE RULES ARE BOUND TO THE TREE THEY CLASSIFY, and a plant can redden them. Split out of
 * `test-changed-classify.test.ts` when that file went over the 500-line tests cap; the arms are
 * moved verbatim, not rewritten.
 *
 * Each plant rewrites one anchor in a COPY of the shipped module and imports it. The copy THROWS
 * when the anchor is gone, so a refactor cannot silently disarm a plant and leave its arm green.
 *
 * Dimensions: `render` is omitted (the classifier renders nothing), `behavior` is omitted (the
 * pure-rule arms live in the entry file), and `a11y` is omitted (the runner narration is in
 * `test-changed-classify-a11y.test.ts`).
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  FILE_SIZE_SCOPE_DIRS,
  FILE_SIZE_SCOPE_EXTENSIONS
} from '../../../src/services/scan/file-size-policy.js';
import {
  BASELINE_PATH,
  REPO_ROOT as STANDARDS_SCAN_ROOT
} from '../standards/_file-size-cap-scan.js';
import {
  MODULE_REL,
  REPO_ROOT,
  loadModule,
  tierOf,
  type ClassifyModule
} from './_test-changed-classify-helpers.js';

declareDimensions(
  'tests/unit/scripts/test-changed-classify-tree-binding.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    { dim: 'behavior', reason: 'the pure-rule arms live in test-changed-classify.test.ts' },
    {
      dim: 'a11y',
      reason: 'the runner stderr narration is asserted in test-changed-classify-a11y.test.ts'
    }
  ]
);

// ---------------------------------------------------------------------------
// integration — the rules are bound to the tree they classify, and they can go red
// ---------------------------------------------------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), 'peaks-classify-'));

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

/** R1's guard condition, as the plant anchor spells it. */
const R1_ANCHOR = 'if (baselineTouched && baselineContentMoved) {';
/** R3's guard condition, likewise. */
const R3_ANCHOR = 'if (entries.some((entry) => entry.path === CENSUS_POLICY_REL)) {';
/** R2's guard condition, likewise. */
const R2_ANCHOR = 'if (population.length > 0) {';
/** The backstop itself — planting the pre-repair structure back in. */
const BACKSTOP_ANCHOR = 'if (mapped.size === 0) {';

/**
 * The shipped module's bytes with one anchor rewritten, imported from scratch. It THROWS when
 * the anchor is gone, so a refactor cannot silently disarm a plant and leave its arm green.
 */
async function loadPlanted(anchor: string, replacement = 'if (false) {'): Promise<ClassifyModule> {
  const source = readFileSync(join(REPO_ROOT, MODULE_REL), 'utf8');
  expect(source, `${MODULE_REL} no longer carries ${anchor}`).toContain(anchor);
  const root = mkdtempSync(join(SCRATCH, 'planted-'));
  const target = join(root, 'test-changed-classify.mjs');
  const planted = source.replace(anchor, replacement);
  expect(planted, 'the injection must really change the module').not.toBe(source);
  writeFileSync(target, planted, 'utf8');
  return (await import(pathToFileURL(target).href)) as ClassifyModule;
}

describe('Scenario: integration — the rules are bound to the tree they classify', () => {
  it('when the classifier exempts a path, should be the baseline the standards scan reads', async () => {
    // given: the reader the 2026-09-23 search missed — BASELINE_PATH in the scan library
    // when:  it is compared with the path the exemption names
    // then:  they are the same file, and that file is on disk
    const mod = await loadModule();

    expect(BASELINE_PATH, 'the exemption must name the artifact a test actually reads').toBe(
      join(STANDARDS_SCAN_ROOT, mod.BASELINE_REL)
    );
    expect(existsSync(BASELINE_PATH), 'the reader reads a published artifact').toBe(true);
  });

  it('when R1 names its guard suites, should name directories that exist', async () => {
    // given: GATE_GUARD_SUITES, stated as the boundary "these suites guard the artifact"
    // when:  each member is looked for on disk
    // then:  every one resolves, so adding a suite elsewhere is a red arm rather than a
    //        silently-unrun guard, and the list is exactly the two measured suites
    const mod = await loadModule();

    expect([...mod.GATE_GUARD_SUITES]).toEqual([mod.STANDARDS_GUARD_PATH, mod.LINT_GUARD_PATH]);
    for (const suite of mod.GATE_GUARD_SUITES) {
      expect(existsSync(join(REPO_ROOT, suite)), `${suite} does not exist`).toBe(true);
    }
  });

  it('when R3 names the census policy, should name the file that defines the population', async () => {
    // given: CENSUS_POLICY_REL, which R3 relies on being the policy's one source of truth
    // when:  the path is resolved and the module's own exports are read
    // then:  the file is there — a MOVE is a red arm, not silent drift — and it really is the
    //        file holding the scope dirs and extensions the census consumes
    const mod = await loadModule();
    const policyPath = join(REPO_ROOT, mod.CENSUS_POLICY_REL);

    expect(existsSync(policyPath), `${mod.CENSUS_POLICY_REL} moved`).toBe(true);
    expect(FILE_SIZE_SCOPE_DIRS.length, 'the modules must be the same file').toBeGreaterThan(0);
    expect(FILE_SIZE_SCOPE_EXTENSIONS.length, 'the modules must be the same file').toBeGreaterThan(
      0
    );
  });

  it('when the baseline rule is planted away, should stop saying the artifact moved', async () => {
    // given: R1's guard removed from a copy of the module
    // when:  a content-moved baseline diff is classified by the planted copy
    // then:  R1's reason is gone: the path list cannot witness R1 now, only the reason line can
    const real = await loadModule();
    const moved = real.classifyChanged([{ status: 'M', path: real.BASELINE_REL }]);
    expect(moved.paths, 'control: the tier rides this subset').toEqual(tierOf(real));
    expect(moved.reasons.join(' '), 'control: R1 names why').toMatch(/the suites that guard it/);

    const planted = await loadPlanted(R1_ANCHOR);
    const plan = planted.classifyChanged([{ status: 'M', path: planted.BASELINE_REL }]);

    expect(plan.reasons.join(' '), 'R1 planted away').not.toMatch(/the suites that guard it/);
  });

  it('when the file-set rule is planted away, should stop saying the file set changed', async () => {
    // given: R2's guard removed from a copy of the module
    // when:  an added-file diff is classified by the planted copy
    // then:  R2's reason is gone. The area subset still runs — the mapping is untouched — and the
    //        tier still rides it, because `subset()` adds it unconditionally: as with R1, the
    //        reason line is the witness the plant can still redden
    const added = { status: 'A', path: 'src/services/distribution/added-runner.ts' };
    const real = await loadModule();
    const control = real.classifyChanged([added]);
    expect(control.paths, 'control: the area subset').toContain('tests/unit/services');
    expect(control.reasons.join(' '), 'control: R2 names it').toMatch(/file set changed/);

    const planted = await loadPlanted(R2_ANCHOR);
    const plan = planted.classifyChanged([added]);

    expect(plan.reasons.join(' '), 'R2 planted away').not.toMatch(/file set changed/);
    expect(plan.paths).toContain('tests/unit/services');
  });

  it('when the census-policy rule is planted away, should stop naming the population', async () => {
    // given: R3's guard removed from a copy of the module
    // when:  an M-only diff to the policy file is classified by the planted copy
    // then:  R3's reason is gone — the re-point R1/R2 needed too: the tier rides every subset
    const real = await loadModule();
    const moved = real.classifyChanged([{ status: 'M', path: real.CENSUS_POLICY_REL }]);
    expect(moved.reasons.join(' '), 'control: R3 names it').toMatch(
      /DEFINES the censused population/
    );

    const planted = await loadPlanted(R3_ANCHOR);
    const plan = planted.classifyChanged([{ status: 'M', path: planted.CENSUS_POLICY_REL }]);

    expect(plan.reasons.join(' '), 'R3 planted away').not.toMatch(
      /DEFINES the censused population/
    );
  });

  it('when the guards feed the mapping again, should show the backstop arms can go red', async () => {
    // given: the pre-repair structure planted back — the guards participate in the net
    // when:  a §0 row is classified by the planted copy
    // then:  the whole suite is replaced by the guard subset — the §0 defect reproduces, so every
    //        `unmapped` arm above is falsifiable. Membership: the tier is unconditional now
    const real = await loadModule();
    expect(real.classifyChanged([{ status: 'A', path: 'LICENSE' }]).mode, 'control').toBe('full');

    const planted = await loadPlanted(
      BACKSTOP_ANCHOR,
      'if (mapped.size === 0 && guards.length === 0) {'
    );
    const plan = planted.classifyChanged([{ status: 'A', path: '.changeset/config.json' }]);

    expect(plan.mode, 'with the guards in the net an unmapped diff is no longer full').toBe(
      'subset'
    );
    expect(plan.paths).toContain(planted.STANDARDS_GUARD_PATH);
  });
});
