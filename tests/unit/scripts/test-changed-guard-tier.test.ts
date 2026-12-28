/**
 * tests/unit/scripts/test-changed-guard-tier.test.ts
 *
 * THE GUARD TIER IS DIFF-TRIGGERED, NOT UNCONDITIONAL (slice v0.3, 2026-12-28, owner
 * decision: commit and push are diff-related incremental checks; the full check runs once
 * at release via `pnpm release:full`).
 *
 * `scripts/test-changed-classify.mjs` no longer unions `tests/unit/standards/`,
 * `tests/unit/lint/` or the root selector `tests/unit/*.test.ts` into every `subset` verdict.
 * The tier is selected only where the diff genuinely reaches it:
 *   - R1: the baseline artifact's CONTENT moved  → tests/unit/lint/ + tests/unit/standards/
 *   - R2: any A/D/R/C (the file set changed)      → tests/unit/standards/
 *   - R3: an edit to the census policy            → tests/unit/standards/
 * An ordinary M-only edit under `src/<area>/` therefore selects only `tests/unit/<area>/**`.
 * Root-tier files run when a diff edits them directly (a changed test file is its own
 * selection) or on the full-suite fallback; `scripts/test-changed-root-tier.mjs` keeps the
 * selector expansion rule and its fail-closed reconciliation, armed below directly.
 *
 * THE PLANT IS THE REQUIREMENT. `loadPlantedUnion` plants the old unconditional union back
 * into a copy of the classifier, `loadPlantedR2`/`loadPlantedR1` delete the corresponding
 * trigger; the arms are re-asked against the copies, so a guard that stays green when its
 * mechanism is changed is vacuous.
 *
 * Dimensions: `render` is omitted (the classifier renders nothing — its verdict is an object)
 * and `a11y` is omitted (no human-facing text here; runner narration lives in the
 * `test-changed-classify-a11y` / `-nul-e2e` siblings).
 */

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/scripts/test-changed-guard-tier.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    {
      dim: 'a11y',
      reason: 'no human-facing text; runner narration lives in test-changed-classify-a11y.test.ts'
    }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const MODULE_REL = 'scripts/test-changed-classify.mjs';
const MODULE_URL = pathToFileURL(join(REPO_ROOT, MODULE_REL)).href;
const ROOT_TIER_REL = 'scripts/test-changed-root-tier.mjs';
const ROOT_TIER_URL = pathToFileURL(join(REPO_ROOT, ROOT_TIER_REL)).href;
const UNIT_ROOT = join(REPO_ROOT, 'tests', 'unit');

type Entry = { status?: string; path?: string };
type Plan = { mode: 'full' | 'none' | 'subset'; paths: string[]; code: string; reasons: string[] };
type ClassifyModule = {
  BASELINE_REL: string;
  CENSUS_POLICY_REL: string;
  LINT_GUARD_PATH: string;
  ROOT_TIER_SELECTOR: string;
  STANDARDS_GUARD_PATH: string;
  GATE_GUARD_SUITES: readonly string[];
  UNREACHABLE_UNIT_DIRS: ReadonlyArray<{ dir: string; reason: string }>;
  classifyChanged(entries: readonly Entry[], options?: { baselineContentMoved?: boolean }): Plan;
};
type RootTierModule = {
  expandRootTier(paths: readonly string[], rootListing: readonly string[]): string[];
};

const SCRATCH = mkdtempSync(join(tmpdir(), 'peaks-guard-tier-'));
const FILE_SET_CASES: ReadonlyArray<readonly [string, string]> = [
  ['A', 'src/services/distribution/added-runner.ts'],
  ['D', 'src/services/distribution/deleted-runner.ts'],
  ['R', 'src/services/distribution/renamed-runner.ts'],
  ['C', 'src/services/distribution/copied-runner.ts']
];

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

async function loadModule(): Promise<ClassifyModule> {
  return (await import(MODULE_URL)) as ClassifyModule;
}

async function loadRootTier(): Promise<RootTierModule> {
  return (await import(ROOT_TIER_URL)) as RootTierModule;
}

/** The root's entries, read off the disk exactly as the runner reads them. */
function rootListing(): string[] {
  return readdirSync(UNIT_ROOT);
}

/** The root's own `*.test.ts` files as PATHS — read off the disk, never typed into an arm. */
function rootTierFiles(): string[] {
  return rootListing()
    .filter((name) => name.endsWith('.test.ts'))
    .map((name) => `tests/unit/${name}`);
}

async function expandPlan(plan: Plan): Promise<string[]> {
  const root = await loadRootTier();
  return root.expandRootTier(plan.paths, rootListing());
}

/** Content-only edits reach a subset through the area rule or the test-file rule. */
const CONTENT_ONLY_SHAPES: ReadonlyArray<readonly [string, Entry, string]> = [
  [
    'a content-only edit in a mapped area',
    { status: 'M', path: 'src/cli/commands/example.ts' },
    'tests/unit/cli'
  ],
  [
    'a content-only edit to a test file',
    { status: 'M', path: 'tests/unit/services/x.test.ts' },
    'tests/unit/services/x.test.ts'
  ]
];

// ---------------------------------------------------------------------------
// behavior — an ordinary content edit selects only its mapping (no guard tier)
// ---------------------------------------------------------------------------

describe('Scenario: behavior — the guard tier is diff-triggered, not unconditional', () => {
  it.each(CONTENT_ONLY_SHAPES)(
    'when the diff is %s, should select its mapping and no guard directory or root-tier file',
    async (_shape, entry, mapped) => {
      // given: one content-only route to `mode: 'subset'`, with the baseline read as moved
      // when:  the pre-push classifier classifies it
      // then:  only the mapping is selected; the guard tier is NOT unioned into every subset
      const mod = await loadModule();
      const plan = mod.classifyChanged([entry], { baselineContentMoved: true });

      expect(plan.mode).toBe('subset');
      expect(plan.code).toBe('subset');
      expect(plan.paths).toContain(mapped);
      expect(plan.paths).not.toContain(mod.STANDARDS_GUARD_PATH);
      expect(plan.paths).not.toContain(mod.LINT_GUARD_PATH);
      expect(plan.paths).not.toContain(mod.ROOT_TIER_SELECTOR);

      const selected = await expandPlan(plan);
      for (const file of rootTierFiles()) {
        expect(selected, `${file} must not ride an M-only subset`).not.toContain(file);
      }
    }
  );

  it.each(FILE_SET_CASES)(
    'when the diff reports %s (file set changed), should select tests/unit/standards/ and not the lint or root tier',
    async (status, path) => {
      // given: a diff entry whose STATUS changes the file population (R2)
      // when:  the pre-push classifier classifies it
      // then:  the population guards in tests/unit/standards/ run with the area subset; the
      //        lint guard and the root tier stay out
      const mod = await loadModule();
      const plan = mod.classifyChanged([{ status, path }]);

      expect(plan.mode).toBe('subset');
      expect(plan.code).toBe('subset');
      expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
      expect(plan.paths).toContain('tests/unit/services');
      expect(plan.paths).not.toContain(mod.LINT_GUARD_PATH);
      expect(plan.paths).not.toContain(mod.ROOT_TIER_SELECTOR);
    }
  );

  it('when the baseline artifact moves content, should select both guard directories', async () => {
    // given: R1's shape — the artifact differs from its base blob by more than generatedAt
    // when:  the classifier classifies it
    // then:  both members of GATE_GUARD_SUITES run, exactly once each, and no root selector
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.BASELINE_REL }]);

    expect(plan.mode).toBe('subset');
    expect(plan.code).toBe('r1-readers');
    expect(plan.paths).toEqual([...mod.GATE_GUARD_SUITES]);
    expect(plan.paths).not.toContain(mod.ROOT_TIER_SELECTOR);
  });

  it('when the census policy is edited, should select tests/unit/standards/ (R3)', async () => {
    // given: R3's shape — an M-only edit to the file that DEFINES the censused population
    // when:  the classifier classifies it
    // then:  the standards population guards run; the lint and root tier do not
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: mod.CENSUS_POLICY_REL }]);

    expect(plan.mode).toBe('subset');
    expect(plan.paths).toContain(mod.STANDARDS_GUARD_PATH);
    expect(plan.paths).not.toContain(mod.LINT_GUARD_PATH);
    expect(plan.paths).not.toContain(mod.ROOT_TIER_SELECTOR);
  });

  it('when only the baseline generatedAt moved, should run zero tests and say so', async () => {
    // given: the runner's measurement — only the stamp differs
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

  it('when a root test file is edited directly, should select that file', async () => {
    // given: a direct edit to a root-tier file (the one route that reaches it without full suite)
    // when:  the classifier classifies it
    // then:  that exact file is selected — the root tier is no longer unioned, only mapped
    const mod = await loadModule();
    const rootFile = rootTierFiles()[0] as string;
    const plan = mod.classifyChanged([{ status: 'M', path: rootFile }]);

    expect(plan.mode).toBe('subset');
    expect(plan.paths).toContain(rootFile);
    expect(plan.paths).not.toContain(mod.STANDARDS_GUARD_PATH);
  });

  it('when the guard paths are selected by two rules at once, should carry each exactly once', async () => {
    // given: R1 + R2 both naming the standards guard (baseline M + an added file)
    // when:  the plan's path list is read
    // then:  the union dedupes, so a rule firing adds a REASON rather than a second copy
    const mod = await loadModule();
    const plan = mod.classifyChanged([
      { status: 'M', path: mod.BASELINE_REL },
      { status: 'A', path: 'src/services/distribution/added-runner.ts' }
    ]);

    for (const suite of mod.GATE_GUARD_SUITES) {
      expect(plan.paths.filter((path) => path === suite).length, `${suite} duplication`).toBe(1);
    }
  });

  it('when a diff maps to nothing, should still be the whole suite and no guard subset', async () => {
    // given: the backstop — an unmapped path
    // when:  it is classified
    // then:  `full` with no paths, so the backstop stays intact (guards never feed the net)
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'A', path: '.changeset/config.json' }]);

    expect(plan.mode).toBe('full');
    expect(plan.code).toBe('unmapped');
    expect(plan.paths).toEqual([]);
  });

  it('when a config trigger is in the diff, should still be the whole suite', async () => {
    // given: a full-suite trigger
    // when:  it is classified
    // then:  `full` coded as trigger, naming no files
    const mod = await loadModule();
    const plan = mod.classifyChanged([{ status: 'M', path: 'package.json' }]);

    expect(plan.mode).toBe('full');
    expect(plan.code).toBe('trigger');
    expect(plan.paths).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// behavior — the ROOT of `tests/unit/`, expanded by rule (kept selector machinery)
// ---------------------------------------------------------------------------

describe('Scenario: behavior — the root selector expansion rule stays bounded', () => {
  it('when the expansion is driven with a synthetic listing, should select a name no arm typed', async () => {
    // given: a listing from a FUTURE slice — an unknown root name, a directory, and a nested path
    // when:  the shipped expansion is driven with it
    // then:  the unknown name IS expanded, the directory and nested paths are not
    const root = await loadRootTier();
    const mod = await loadModule();
    const selected = root.expandRootTier(
      [mod.ROOT_TIER_SELECTOR],
      ['zz-guard-added-in-a-future-slice.test.ts', 'services', 'sub/nested.test.ts']
    );

    expect(selected).toContain('tests/unit/zz-guard-added-in-a-future-slice.test.ts');
    expect(selected).not.toContain('tests/unit/services');
    expect(selected).not.toContain('tests/unit/sub/nested.test.ts');
  });

  it('when the root is expanded, should contribute its own files and nothing wider', async () => {
    // given: the bound — `tests/unit/` is a substring of every test file under it
    // when:  the selector is expanded against the real listing
    // then:  the root contributes EXACTLY its own `*.test.ts` files, never the bare directory
    const mod = await loadModule();
    const root = await loadRootTier();
    const selected = root.expandRootTier([mod.ROOT_TIER_SELECTOR], rootListing());

    expect([...selected].sort()).toEqual([...rootTierFiles()].sort());
    expect(selected).not.toContain('tests/unit');
    expect(selected).not.toContain('tests/unit/');
  });

  it('when a selector no rule recognizes reaches the expansion, should refuse loudly', async () => {
    // given: the fail-CLOSED direction — a root-level pattern this rule does not know
    // when:  the expansion is driven with it
    // then:  it THROWS instead of passing the selector through to be silently dropped
    const root = await loadRootTier();

    expect(() => root.expandRootTier(['tests/unit/*.spec.ts'], [])).toThrow(/no rule/);
  });

  it('when a REAL path contains a `*`, should pass it through rather than block the push', async () => {
    // given: `*` is a legal POSIX file name and the classifier copies diff paths verbatim
    // when:  such a path reaches the expansion
    // then:  it is passed through UNCHANGED
    const root = await loadRootTier();
    const real = ['tests/unit/scripts/wild*card.test.ts', 'tests/unit/wild*card.test.ts'];
    const selected = root.expandRootTier(real, ['a.test.ts']);

    expect(selected).toContain(real[0]);
    expect(selected).toContain(real[1]);
  });
});

// ---------------------------------------------------------------------------
// integration — plants proving the new contract's arms can go red
// ---------------------------------------------------------------------------

async function loadPlanted(anchor: string, replacement: string): Promise<ClassifyModule> {
  const source = readFileSync(join(REPO_ROOT, MODULE_REL), 'utf8');
  expect(source, `${MODULE_REL} no longer carries ${anchor}`).toContain(anchor);
  const planted = source.replace(anchor, replacement);
  expect(planted, 'the injection must really change the module').not.toBe(source);
  const target = join(mkdtempSync(join(SCRATCH, 'planted-')), 'test-changed-classify.mjs');
  writeFileSync(target, planted, 'utf8');
  return (await import(pathToFileURL(target).href)) as ClassifyModule;
}

const SUBSET_PATHS_ANCHOR = 'paths: [...new Set(paths)]';

describe('Scenario: integration — the triggers are what select the tier, and removing them reddens the arms', () => {
  it('when the old unconditional union is planted back, should show the no-guard arm can go red', async () => {
    // given: the shipped classifier and a copy with the pre-v0.3 union restored
    // when:  a content-only mapped diff is classified by both
    // then:  the shipped plan has no guard tier, the planted one carries every member — so the
    //        "M-only selects no guard" arms are falsifiable rather than vacuous
    const real = await loadModule();
    const entry = { status: 'M', path: 'src/cli/commands/example.ts' };
    expect(real.classifyChanged([entry]).paths).not.toContain(real.STANDARDS_GUARD_PATH);

    const planted = await loadPlanted(
      SUBSET_PATHS_ANCHOR,
      'paths: [...new Set([...paths, ...GATE_GUARD_SUITES, ROOT_TIER_SELECTOR])]'
    );
    const plan = planted.classifyChanged([entry]);
    expect(plan.paths).toContain(planted.STANDARDS_GUARD_PATH);
    expect(plan.paths).toContain(planted.LINT_GUARD_PATH);
    expect(plan.paths).toContain(planted.ROOT_TIER_SELECTOR);
  });

  it('when R2 is planted away, should stop selecting tests/unit/standards/ for an A diff', async () => {
    // given: the shipped classifier (control) and a copy with R2's trigger disabled
    // when:  an added-file diff is classified by both
    // then:  the shipped plan has the standards guard, the planted one does not
    const real = await loadModule();
    const added = { status: 'A', path: 'src/services/distribution/added-runner.ts' };
    expect(real.classifyChanged([added]).paths).toContain(real.STANDARDS_GUARD_PATH);

    const planted = await loadPlanted('if (population.length > 0) {', 'if (false) {');
    const plan = planted.classifyChanged([added]);
    expect(plan.mode).toBe('subset');
    expect(plan.paths).toContain('tests/unit/services');
    expect(plan.paths).not.toContain(planted.STANDARDS_GUARD_PATH);
  });

  it('when R1 is planted away, should stop selecting both guard directories for a moved baseline', async () => {
    // given: the shipped classifier (control) and a copy with R1's trigger disabled
    // when:  a content-moved baseline diff is classified by both
    // then:  the shipped plan equals GATE_GUARD_SUITES, the planted one selects neither
    const real = await loadModule();
    const diff = [{ status: 'M', path: real.BASELINE_REL }];
    expect(real.classifyChanged(diff).paths).toEqual([...real.GATE_GUARD_SUITES]);

    const planted = await loadPlanted(
      'if (baselineTouched && baselineContentMoved) {',
      'if (false) {'
    );
    const plan = planted.classifyChanged(diff);
    expect(plan.paths).not.toContain(planted.STANDARDS_GUARD_PATH);
    expect(plan.paths).not.toContain(planted.LINT_GUARD_PATH);
  });
});

// ---------------------------------------------------------------------------
// behavior — the AREA rule reaches a nested `src/**/<segment>/` layout
// ---------------------------------------------------------------------------

/** Direct children of `tests/unit/` — the population every area rule must account for. */
const unitDirectories = (): string[] =>
  readdirSync(UNIT_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

/** Every directory NAME anywhere under `src/` — the segments the area rule can reach. */
function srcDirNames(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(join(REPO_ROOT, 'src'), { recursive: true })) {
    for (const name of String(file).split(/[/\\]/).slice(0, -1)) names.add(name);
  }
  return names;
}

/** True when `rel` holds a `*.test.ts` anywhere below it — a directory that is a SUITE. */
const holdsTests = (rel: string): boolean =>
  readdirSync(join(REPO_ROOT, rel), { recursive: true }).some((name) =>
    String(name).endsWith('.test.ts')
  );

/** The paths the RUNNER keeps: a candidate only runs when it exists on disk (its fs fact). */
const keptByRunner = (plan: Plan): string[] =>
  plan.paths.filter((path) => existsSync(join(REPO_ROOT, path)));

/** Every unit directory the area rule reaches, asked through the classifier rather than re-derived. */
async function reachedUnitDirs(mod: ClassifyModule): Promise<Set<string>> {
  const names = srcDirNames();
  const reached = new Set<string>();
  for (const dir of unitDirectories()) {
    if (!names.has(dir)) continue;
    const plan = mod.classifyChanged([{ status: 'M', path: `src/services/${dir}/probe.ts` }]);
    if (keptByRunner(plan).includes(`tests/unit/${dir}`)) reached.add(dir);
  }
  return reached;
}

/** Unit directories neither reached by a rule nor RECORDED with a reason. */
function unrecordedUnitDirs(
  dirs: readonly string[],
  reached: ReadonlySet<string>,
  recorded: ReadonlyArray<{ dir: string; reason: string }>
): string[] {
  const exempt = new Set(recorded.map((entry) => entry.dir));
  return dirs.filter((dir) => !reached.has(dir) && !exempt.has(dir));
}

describe('Scenario: behavior — a nested `src` layout reaches its own `tests/unit` area', () => {
  it.each([
    ['src/services/workflow/probe.ts', 'workflow', 'services'],
    ['src/cli/commands/doctor/probe.ts', 'doctor', 'cli'],
    ['src/cli/probe.ts', 'cli', 'cli']
  ])('when %s changes, should select tests/unit/%s', async (path, nested, top) => {
    // given: a source path whose area lives at a nested segment
    // when:  the classifier's output goes through the runner's existence filter
    // then:  the nested area is selected, and the top-level rule is UNIONED rather than replaced
    const kept = keptByRunner((await loadModule()).classifyChanged([{ status: 'M', path }]));
    expect(kept, 'the nested area must be reachable by rule').toContain(`tests/unit/${nested}`);
    expect(kept, 'the top-level rule is unioned, never replaced').toContain(`tests/unit/${top}`);
  });
});

describe('Scenario: integration — every unit directory is reached by a rule or recorded', () => {
  it('when the tree is asked, should leave exactly the recorded residual', async () => {
    // given: the unit tree as it is, and the classifier as it ships
    // when:  every directory is asked for by name
    // then:  nothing is unaccounted for, the record is EXACTLY the uncovered set, each entry has
    //        a reason, and every directory is a suite — so a new orphan or a helper-only
    //        directory reddens here rather than becoming a silent selection target
    const mod = await loadModule();
    const dirs = unitDirectories();
    const reached = await reachedUnitDirs(mod);
    const exempt = new Set(mod.UNREACHABLE_UNIT_DIRS.map((entry) => entry.dir));

    expect(unrecordedUnitDirs(dirs, reached, mod.UNREACHABLE_UNIT_DIRS)).toEqual([]);
    expect([...exempt].sort()).toEqual(dirs.filter((dir) => !reached.has(dir)));
    expect(reached.size, 'reaching nothing would make the arm vacuous').toBeGreaterThan(0);
    for (const dir of dirs) {
      expect(holdsTests(`tests/unit/${dir}`), `${dir} is not a suite`).toBe(true);
    }
    for (const entry of mod.UNREACHABLE_UNIT_DIRS) {
      expect(entry.reason.trim().length, `${entry.dir} carries no reason`).toBeGreaterThan(0);
    }
    // the list cannot grow back: a name no rule reaches is reported even beside the live set
    expect(
      unrecordedUnitDirs([...dirs, 'brand-new-area'], reached, mod.UNREACHABLE_UNIT_DIRS)
    ).toEqual(['brand-new-area']);
  });
});
