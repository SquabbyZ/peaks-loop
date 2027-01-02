// tests/unit/standards/vitest-slow-lane.test.ts
//
// GUARD for the unit-suite fast lane. `config/vitest-slow-lane.json` names the
// 135 slow unit files selected by per-file total cost (module import + test
// duration >= 2.0 s) or module import >= 0.7 s from the 4-worker fast-lane
// profile; vitest.config.ts
// appends them to test.exclude when PEAKS_TEST_LANE=fast; and
// scripts/run-vitest-lane.mjs is the cross-platform entry that sets the lane.
//
// WHY THE LIST NEEDS A GUARD. A committed skip list that silently names a file
// which no longer exists, or that loses a file so the slow lane and fast lane no
// longer cover the whole suite, would make `pnpm test` either fail on an empty
// filter or skip a test nobody decided to skip. The partition arm proves every
// git-visible unit test file (tracked plus untracked-not-ignored, the same
// population `_vitest-worker-cap-scan.ts` uses) is in exactly one lane.
//
// WHY THE CONFIG IS LOADED THROUGH VITE. The lane decision is evaluated when the
// config bundle runs, so a static grep cannot prove the resolved exclude array.
// Loading through vite's own `loadConfigFromFile` is the path vitest takes; the
// positive control toggles the env and requires the resolved exclude to change,
// so a config that ignored the variable could not pass.
//
// Dimensions covered: behavior (list partition, runner decision), integration
// (real config load through vite, package.json and CI wiring). render is
// omitted because the guard prints nothing of its own; a11y is omitted because
// it surfaces no user-facing message (the runner line is asserted by the runner
// tests through the decision function).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import picomatch from 'picomatch';
import { loadConfigFromFile } from 'vite';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/standards/vitest-slow-lane.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the guard asserts on config, JSON and command text; it prints nothing of its own'
    },
    {
      dim: 'a11y',
      reason:
        'the user-facing runner line is produced by scripts/run-vitest-lane.mjs, whose pure decision function is driven here; no rendered text originates in this file'
    }
  ]
);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SLOW_LIST_REL = 'config/vitest-slow-lane.json';
const CONFIG_REL = 'vitest.config.ts';
const UNIT_INCLUDE = 'tests/unit/**/*.test.ts';
const BASE_EXCLUDES = [
  'tests/integration/**',
  'tests/e2e/**',
  'tests/unit/_samples/**',
  'node_modules/**'
];
const EXCLUDED_UNIT_PREFIXES = ['tests/unit/_samples/'];
const FAST_ALIASES = ['test', 'test:unit', 'test:dev', 'test:dev:cli', 'test:cli', 'test:workflow'];
const FULL_LANE_COMMANDS = [
  'test:changed',
  'test:ci',
  'test:coverage:vitest',
  'typecheck',
  'release:full'
];
const RATCHET_SCRIPTS = ['.husky/test-duration-ratchet.mjs', '.husky/coverage-ratchet.mjs'];

type SlowLaneDocument = {
  version: number;
  source: string;
  files: string[];
};

type UnitConfig = {
  test?: { exclude?: string[]; include?: string[] };
};

type LaneRunnerModule = {
  resolveLane(
    argv: readonly string[],
    options?: { existsFile?: (arg: string) => boolean }
  ): 'fast' | 'full';
  laneEnv(
    lane: 'fast' | 'full',
    baseEnv?: Record<string, string | undefined>
  ): Record<string, string | undefined>;
};

type PackageDocument = {
  scripts?: Record<string, string>;
};

const matchesUnitInclude = picomatch(UNIT_INCLUDE);

function readSlowList(): SlowLaneDocument {
  return JSON.parse(readFileSync(join(REPO_ROOT, SLOW_LIST_REL), 'utf8')) as SlowLaneDocument;
}

function readPackageJson(): PackageDocument {
  return JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as PackageDocument;
}

/**
 * Files under tests/unit that git sees: tracked plus untracked-not-ignored.
 * The index-only form omits an untracked test sitting on disk, which is the
 * gap the sibling scan (`_vitest-worker-cap-scan.ts`) already closed.
 */
function gitUnitFiles(): string[] {
  const out = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'tests/unit'],
    { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }
  );
  return out.split('\n').filter((line) => line !== '');
}

/**
 * What the lane partition violates: a population file in neither lane, a lane
 * file outside the population, or a file in both lanes. Pure, so the positive
 * control can plant an omission and watch the checker fail.
 */
function lanePartitionProblems(
  population: readonly string[],
  slow: readonly string[],
  fast: readonly string[]
): string[] {
  const slowSet = new Set(slow);
  const fastSet = new Set(fast);
  const populationSet = new Set(population);
  const problems: string[] = [];
  for (const file of population) {
    if (!slowSet.has(file) && !fastSet.has(file)) problems.push(`uncovered: ${file}`);
  }
  for (const file of new Set([...slow, ...fast])) {
    if (!populationSet.has(file)) problems.push(`outside population: ${file}`);
  }
  for (const file of slow) {
    if (fastSet.has(file)) problems.push(`in both lanes: ${file}`);
  }
  return problems;
}

function isExcludedUnitFile(file: string): boolean {
  return EXCLUDED_UNIT_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/** Load the real vitest config the way vitest loads it (esbuild bundle + eval). */
async function loadResolvedConfig(): Promise<UnitConfig | undefined> {
  const env: unknown = { command: 'test', mode: 'test', isPreview: false };
  const loaded: unknown = await loadConfigFromFile(
    env as Parameters<typeof loadConfigFromFile>[0],
    join(REPO_ROOT, CONFIG_REL)
  );
  if (typeof loaded !== 'object' || loaded === null) return undefined;
  return (loaded as { config?: UnitConfig }).config;
}

/** Resolve test.exclude under one lane env value, restoring the env afterwards. */
async function resolveExclude(lane: string | undefined): Promise<string[]> {
  const previous = process.env.PEAKS_TEST_LANE;
  if (lane === undefined) delete process.env.PEAKS_TEST_LANE;
  else process.env.PEAKS_TEST_LANE = lane;
  try {
    const config = await loadResolvedConfig();
    return config?.test?.exclude ?? [];
  } finally {
    if (previous === undefined) delete process.env.PEAKS_TEST_LANE;
    else process.env.PEAKS_TEST_LANE = previous;
  }
}

const runnerUrl = pathToFileURL(join(REPO_ROOT, 'scripts', 'run-vitest-lane.mjs')).href;
let cachedRunner: LaneRunnerModule | undefined;

async function loadRunner(): Promise<LaneRunnerModule> {
  if (cachedRunner === undefined) {
    cachedRunner = (await import(runnerUrl)) as unknown as LaneRunnerModule;
  }
  return cachedRunner;
}

/** One top-level job block of ci.yml, or null when the job key is absent. */
function ciJobBlock(workflow: string, job: string): string | null {
  const lines = workflow.split('\n');
  const start = lines.indexOf(`  ${job}:`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:$/.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

describe('Scenario: behavior — the slow lane list is a clean partition of the unit suite', () => {
  it('when the slow list is loaded, should carry versioned sorted unique unit test files', () => {
    // given: the committed slow lane document
    // when:  its shape and every entry are cross-checked against git and disk
    // then:  each entry is a unique git-visible file under tests/unit matching the include glob
    const document = readSlowList();
    expect(document.version).toBe(1);
    expect(typeof document.source).toBe('string');
    expect(document.source).not.toBe('');
    expect(Array.isArray(document.files)).toBe(true);
    expect(document.files.length).toBeGreaterThan(0);
    expect([...document.files].sort()).toEqual(document.files);
    expect(new Set(document.files).size).toBe(document.files.length);
    const available = new Set(gitUnitFiles());
    for (const entry of document.files) {
      expect(entry.startsWith('tests/unit/'), entry).toBe(true);
      expect(matchesUnitInclude(entry), entry).toBe(true);
      expect(isExcludedUnitFile(entry), entry).toBe(false);
      expect(available.has(entry), `${entry} is not visible to git`).toBe(true);
      expect(existsSync(join(REPO_ROOT, entry)), `${entry} is missing on disk`).toBe(true);
    }
  });

  it('when git-visible unit test files are partitioned, should leave a disjoint fast set whose union is the suite', () => {
    // given: every tracked or untracked-not-ignored file under tests/unit matching the include glob
    // when:  the slow list is removed from that population
    // then:  slow and fast are disjoint and their union covers every git-visible unit test file
    const slow = readSlowList().files;
    const slowSet = new Set(slow);
    const unitTests = gitUnitFiles().filter(
      (file) => matchesUnitInclude(file) && !isExcludedUnitFile(file)
    );
    expect(unitTests.length).toBeGreaterThan(slow.length);
    expect(unitTests).toContain('tests/unit/standards/vitest-slow-lane.test.ts');
    expect(slow.filter((file) => !unitTests.includes(file))).toEqual([]);
    const fast = unitTests.filter((file) => !slowSet.has(file));
    expect(lanePartitionProblems(unitTests, slow, fast)).toEqual([]);
    expect(fast.filter((file) => slowSet.has(file))).toEqual([]);
    expect([...slow, ...fast].sort()).toEqual([...unitTests].sort());
    expect(new Set([...slow, ...fast]).size).toBe(unitTests.length);
  });

  it('when a git-visible unit test file is missing from both lanes, should report it as uncovered', () => {
    // given: three unit test files and a fast set that omits one of them
    // when:  the partition checker runs on the planted omission
    // then:  the omitted file is named, while the balanced partition returns no problems
    const population = ['tests/unit/a.test.ts', 'tests/unit/b.test.ts', 'tests/unit/c.test.ts'];
    expect(
      lanePartitionProblems(population, ['tests/unit/a.test.ts'], ['tests/unit/b.test.ts'])
    ).toEqual(['uncovered: tests/unit/c.test.ts']);
    expect(
      lanePartitionProblems(
        population,
        ['tests/unit/a.test.ts'],
        ['tests/unit/b.test.ts', 'tests/unit/c.test.ts']
      )
    ).toEqual([]);
  });
});

describe('Scenario: integration — vitest.config.ts resolves the lane from PEAKS_TEST_LANE', () => {
  it('when PEAKS_TEST_LANE is fast, should exclude every slow file and keep the base excludes', async () => {
    // given: the committed slow list and the base excludes
    // when:  vitest.config.ts is loaded through vite with PEAKS_TEST_LANE=fast
    // then:  test.exclude carries every slow file after the unchanged base excludes
    const slow = readSlowList().files;
    const exclude = await resolveExclude('fast');
    for (const file of slow) expect(exclude, file).toContain(file);
    expect(exclude).toEqual([...BASE_EXCLUDES, ...slow]);
  });

  it('when PEAKS_TEST_LANE is unset or full, should keep the existing excludes and add no slow path', async () => {
    // given: the committed slow list
    // when:  vitest.config.ts is loaded through vite with the env unset and with full
    // then:  test.exclude equals the base excludes and never names a slow file
    const slow = new Set(readSlowList().files);
    const unset = await resolveExclude(undefined);
    const full = await resolveExclude('full');
    expect(unset).toEqual(BASE_EXCLUDES);
    expect(full).toEqual(BASE_EXCLUDES);
    expect(unset.some((entry) => slow.has(entry))).toBe(false);
    expect(full.some((entry) => slow.has(entry))).toBe(false);
  });

  it('when the lane env toggles between fast and unset, should change the resolved exclude', async () => {
    // given: the same vitest.config.ts loaded under both env states
    // when:  the two resolved exclude arrays are compared
    // then:  only the fast load adds the slow paths, so the variable is read and not decorative
    const withoutLane = await resolveExclude(undefined);
    const withFastLane = await resolveExclude('fast');
    expect(withFastLane.length).toBeGreaterThan(withoutLane.length);
    expect(withFastLane).not.toEqual(withoutLane);
    expect(withFastLane.slice(0, BASE_EXCLUDES.length)).toEqual(BASE_EXCLUDES);
  });
});

describe('Scenario: behavior — the runner decides the lane without spawning', () => {
  it('when an explicit existing file is named, should choose the full lane', async () => {
    // given: a probe that reports one slow-listed test file as existing
    // when:  the lane decision receives a fast lane with that positional file
    // then:  the result is full, so a directly named slow file still runs
    const { resolveLane } = await loadRunner();
    const file = 'tests/unit/slice/slice-check-service.test.ts';
    const existsFile = (arg: string): boolean => arg === file;
    expect(resolveLane(['fast', file], { existsFile })).toBe('full');
    expect(resolveLane(['fast', '--reporter=json', file], { existsFile })).toBe('full');
  });

  it('when a directory, no args, or flags only are named, should choose the fast lane', async () => {
    // given: a probe where only .test.ts paths are existing files
    // when:  the lane decision receives directories, no args, flag-only args, or full
    // then:  the result stays fast for the fast shapes and full for the explicit full token
    const { resolveLane } = await loadRunner();
    const existsFile = (arg: string): boolean => arg.endsWith('.test.ts');
    expect(resolveLane(['fast', 'tests/unit'], { existsFile })).toBe('fast');
    expect(resolveLane(['fast'], { existsFile })).toBe('fast');
    expect(resolveLane(['fast', '--reporter=json', '--maxWorkers=8'], { existsFile })).toBe('fast');
    expect(resolveLane([], { existsFile })).toBe('fast');
    expect(resolveLane(['full', 'tests/unit/some.test.ts'], { existsFile })).toBe('full');
  });

  it('when a lane is mapped to the child environment, should set PEAKS_TEST_LANE to fast or full', async () => {
    // given: a base environment without the lane variable
    // when:  each lane is passed through the env mapping
    // then:  PEAKS_TEST_LANE equals the lane and the base environment is not mutated
    const { laneEnv } = await loadRunner();
    const base = { PATH: '/keep' };
    expect(laneEnv('fast', base)).toEqual({ PATH: '/keep', PEAKS_TEST_LANE: 'fast' });
    expect(laneEnv('full', base)).toEqual({ PATH: '/keep', PEAKS_TEST_LANE: 'full' });
    expect(base).toEqual({ PATH: '/keep' });
  });
});

describe('Scenario: integration — package.json and CI wire the lanes', () => {
  it('when package.json scripts are read, should route test and the dev aliases through the fast lane', () => {
    // given: the committed package.json scripts
    // when:  the unit test entry points are inspected
    // then:  test and every dev alias invoke run-vitest-lane.mjs with fast and never full
    const scripts = readPackageJson().scripts ?? {};
    for (const name of FAST_ALIASES) {
      const command = scripts[name] ?? '';
      expect(command, name).toMatch(/^node scripts\/run-vitest-lane\.mjs fast(\s|$)/);
      expect(command, name).not.toContain('run-vitest-lane.mjs full');
    }
  });

  it('when package.json test:full is read, should run pretest, the full lane, and the package tests', () => {
    // given: the committed package.json scripts
    // when:  the test:full and pretest entries are inspected
    // then:  test:full chains the pretest build, the full lane and the workspace package tests
    const scripts = readPackageJson().scripts ?? {};
    const full = scripts['test:full'] ?? '';
    expect(scripts.pretest ?? '').toContain('sync-version.mjs');
    expect(full).toContain('pnpm pretest');
    expect(full).toContain('node scripts/run-vitest-lane.mjs full');
    expect(full).toContain('pnpm -r --filter "./packages/*" run test');
  });

  it('when the CI Test job and the gate commands are read, should keep the full lane', () => {
    // given: .github/workflows/ci.yml, package.json and the ratchet scripts
    // when:  the Test job block and the gate commands are inspected for a fast-lane override
    // then:  none of them sets PEAKS_TEST_LANE=fast, and the Test step still runs vitest run
    const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    const testJob = ciJobBlock(workflow, 'test');
    expect(testJob, 'the CI test job must exist').not.toBeNull();
    expect(testJob ?? '').toContain(
      'pnpm exec vitest run --reporter=default --reporter=github-actions'
    );
    expect(workflow).not.toContain('PEAKS_TEST_LANE');
    const scripts = readPackageJson().scripts ?? {};
    for (const name of FULL_LANE_COMMANDS) {
      expect(scripts[name] ?? '', name).not.toContain('PEAKS_TEST_LANE=fast');
    }
    for (const rel of RATCHET_SCRIPTS) {
      expect(readFileSync(join(REPO_ROOT, rel), 'utf8'), rel).not.toContain('PEAKS_TEST_LANE');
    }
  });
});
