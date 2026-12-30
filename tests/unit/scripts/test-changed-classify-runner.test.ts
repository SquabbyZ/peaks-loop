/**
 * tests/unit/scripts/test-changed-classify-runner.test.ts
 *
 * THE RUNNER MEASURES THE ARTIFACT AGAINST BOTH OBJECTS ITS DIFF READS. Split out of
 * `test-changed-classify.test.ts` when that file went over the 500-line tests cap; the arms and
 * the fixture they drive are moved verbatim, not rewritten.
 *
 * WHY THE RUNNER IS DRIVEN END TO END. `baselineContentMoved` is the one rule that lives in
 * `scripts/test-changed.mjs`, which runs its whole flow at import — no arm can call it and no
 * source-text pin would catch its return. QA reproduced its incoherence by hand (rid
 * `2026-10-10-gate-classifier-baseline-coverage`, F1): a staged move with a reverted worktree
 * printed `baseline-inert` — 0 test files, exit 0, vitest never spawned. So this file drives it.
 *
 * Dimensions: `render` is omitted (the classifier renders nothing), `behavior` is omitted (the
 * pure-rule arms live in the entry file), and `a11y` is omitted (the narration contract is in
 * `test-changed-classify-a11y.test.ts`).
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { createScratchGitRepo, type ScratchGitRepo } from '../_setup/scratch-git-repo.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import { REPO_ROOT, loadModule } from './_test-changed-classify-helpers.js';

declareDimensions(
  'tests/unit/scripts/test-changed-classify-runner.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'the classifier renders nothing — its verdict is an object' },
    { dim: 'behavior', reason: 'the pure-rule arms live in test-changed-classify.test.ts' },
    {
      dim: 'a11y',
      reason: 'the narration contract is asserted in test-changed-classify-a11y.test.ts'
    }
  ]
);

// ---------------------------------------------------------------------------
// integration — the runner measures the artifact against BOTH objects its diff reads
//
// WHY THE RUNNER IS DRIVEN END TO END. `baselineContentMoved` is the one rule that lives in
// `scripts/test-changed.mjs`, which runs its whole flow at import — no arm can call it and no
// source-text pin would catch its return. QA reproduced its incoherence by hand (rid
// `2026-10-10-gate-classifier-baseline-coverage`, F1): a staged move with a reverted worktree printed
// `baseline-inert` — 0 test files, exit 0, vitest never spawned. So this section drives the runner.
// ---------------------------------------------------------------------------

/** What the fixture's vitest entry prints, so "a suite process ran" is observable. */
const STUB_VITEST_MARKER = '[fixture-vitest] spawned';
/** The runner spawns a LOCAL vitest entry; this stub makes that spawn cheap and visible. */
const STUB_VITEST = `process.stderr.write('${STUB_VITEST_MARKER} ' + process.argv.slice(2).join(' ') + '\\n');\nprocess.exit(0);\n`;

/** The gate's own scripts — the runner and its classifier resolve them relative to themselves. */
const GATE_RUNNER = 'test-changed.mjs';
const GATE_SCRIPTS = [
  GATE_RUNNER,
  'test-changed-classify.mjs',
  'test-changed-root-tier.mjs',
  'git-hook-env.mjs'
] as const;
const HOOK_ENV_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'git-hook-env.mjs')).href;

/** A published-looking artifact body: the line a no-op regeneration rewrites, and one it does not. */
function artifactText(generatedAt: string, measuredFiles: number): string {
  return `{\n  "version": 3,\n  "generatedAt": "${generatedAt}",\n  "shadow": { "measuredFiles": ${measuredFiles} }\n}\n`;
}

/** The artifact committed at the fixture's base, plus the two variants an arm stages. */
const ARTIFACT_AT_BASE = artifactText('2026-10-09T17:48:26.698Z', 659);
const ARTIFACT_STAMP_ONLY = artifactText('2026-10-09T18:23:10.021Z', 659);
const ARTIFACT_CONTENT_MOVED = artifactText('2026-10-09T18:23:10.021Z', 657);

type GateFixture = {
  repo: ScratchGitRepo;
  env: NodeJS.ProcessEnv;
  artifactRel: string;
  skillQualityRel: string;
  guardSuites: readonly string[];
  skillQualityGuardSuites: readonly string[];
};

/**
 * git's hook context is what makes a fixture commit land in the HOST repository, so the fixture
 * uses the gate's own scrubber rather than a second copy of the variable list.
 */
async function scrubbedEnv(): Promise<NodeJS.ProcessEnv> {
  const mod = (await import(HOOK_ENV_URL)) as {
    scrubGitHookEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  };
  return mod.scrubGitHookEnv({ ...process.env });
}

/** Write the artifact at its published path, creating the directory it lives in. */
function writeArtifact(root: string, artifactRel: string, text: string): void {
  mkdirSync(dirname(join(root, artifactRel)), { recursive: true });
  writeFileSync(join(root, artifactRel), text, 'utf8');
}

/** One git command in the fixture. A refusal THROWS — a fixture that did not run is never a pass. */
function gitIn(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv): void {
  const res = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, windowsHide: true });
  if (res.error !== undefined && res.error !== null) {
    throw new Error(
      `gate fixture: \`git ${args.join(' ')}\` did not run in ${cwd}: ${res.error.message}`
    );
  }
  if (res.status !== 0) {
    throw new Error(
      `gate fixture: \`git ${args.join(' ')}\` failed in ${cwd}: ${(res.stderr ?? '').trim()}`
    );
  }
}

/** A repository holding the gate's own scripts, with the artifact committed at its base content. */
async function buildGateFixture(): Promise<GateFixture> {
  const mod = await loadModule();
  const env = await scrubbedEnv();
  const repo = createScratchGitRepo('peaks-gate-fixture-');
  for (const name of GATE_SCRIPTS) {
    mkdirSync(join(repo.path, 'scripts'), { recursive: true });
    writeFileSync(
      join(repo.path, 'scripts', name),
      readFileSync(join(REPO_ROOT, 'scripts', name), 'utf8'),
      'utf8'
    );
  }
  // R1's two suites, on disk, so the guard subset resolves instead of falling back to the whole
  // suite (existence is the runner's own fs filter, not a classification rule).
  for (const suite of mod.GATE_GUARD_SUITES) mkdirSync(join(repo.path, suite), { recursive: true });
  for (const suite of mod.SKILL_QUALITY_GUARD_SUITES) {
    mkdirSync(dirname(join(repo.path, suite)), { recursive: true });
    writeFileSync(join(repo.path, suite), '// guard suite stub\n', 'utf8');
  }
  mkdirSync(join(repo.path, 'node_modules', 'vitest'), { recursive: true });
  writeFileSync(join(repo.path, 'node_modules', 'vitest', 'vitest.mjs'), STUB_VITEST, 'utf8');

  writeArtifact(repo.path, mod.BASELINE_REL, ARTIFACT_AT_BASE);
  writeArtifact(repo.path, mod.SKILL_QUALITY_BASELINE_REL, ARTIFACT_AT_BASE);
  gitIn(repo.path, ['add', mod.BASELINE_REL, mod.SKILL_QUALITY_BASELINE_REL], env);
  gitIn(repo.path, ['commit', '--quiet', '-m', 'gate artifacts at their base content'], env);
  return {
    repo,
    env,
    artifactRel: mod.BASELINE_REL,
    skillQualityRel: mod.SKILL_QUALITY_BASELINE_REL,
    guardSuites: [...mod.GATE_GUARD_SUITES],
    skillQualityGuardSuites: [...mod.SKILL_QUALITY_GUARD_SUITES]
  };
}

let gateFixturePromise: Promise<GateFixture> | undefined;

/** The one fixture this section drives, built on first use (its cost is real process spawns). */
function gateFixture(): Promise<GateFixture> {
  gateFixturePromise ??= buildGateFixture();
  return gateFixturePromise;
}

/**
 * Put the fixture in the state an arm needs. The INDEX and the WORKTREE are named separately
 * because the whole point of this section is that those two objects can disagree.
 */
function stageArtifact(
  fixture: GateFixture,
  indexText: string,
  worktreeText: string,
  rel: string = fixture.artifactRel
): void {
  writeArtifact(fixture.repo.path, rel, indexText);
  gitIn(fixture.repo.path, ['add', rel], fixture.env);
  writeArtifact(fixture.repo.path, rel, worktreeText);
}

/** Put both baselines at their base content in index and worktree, so an arm starts from no diff. */
function resetBaselines(fixture: GateFixture): void {
  stageArtifact(fixture, ARTIFACT_AT_BASE, ARTIFACT_AT_BASE);
  stageArtifact(fixture, ARTIFACT_AT_BASE, ARTIFACT_AT_BASE, fixture.skillQualityRel);
}

/** Run the gate's own runner in the fixture; return its exit code and everything it printed. */
function runGate(fixture: GateFixture): { status: number | null; stderr: string } {
  const res = spawnSync(
    process.execPath,
    [join(fixture.repo.path, 'scripts', GATE_RUNNER), '--', 'HEAD'],
    {
      cwd: fixture.repo.path,
      env: fixture.env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120_000
    }
  );
  if (res.error !== undefined && res.error !== null) {
    throw new Error(`the gate runner did not run: ${res.error.message}`);
  }
  return { status: res.status, stderr: res.stderr ?? '' };
}

describe('Scenario: integration — the runner measures the artifact against both objects its diff reads', () => {
  afterAll(async () => {
    if (gateFixturePromise === undefined) return;
    (await gateFixturePromise).repo.dispose();
  });

  it(
    'when the artifact is untouched in the index and the worktree, should leave the diff empty',
    async () => {
      // given: A1's inverse — the artifact at its base content in BOTH objects, so it is not in the diff
      // when:  the gate's own runner classifies that diff
      // then:  the ordinary empty-diff fallback holds: the coherence change must not turn an
      //        untouched artifact into a guard-suite run
      const fixture = await gateFixture();
      stageArtifact(fixture, ARTIFACT_AT_BASE, ARTIFACT_AT_BASE);
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr).toContain('verdict: empty-diff');
      expect(stderr, 'the whole suite is the unchanged answer here').toContain(STUB_VITEST_MARKER);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when only the generatedAt stamp moved, should select zero tests and start no suite',
    async () => {
      // given: the no-op regeneration the whole exemption exists for — index and worktree agree
      // when:  the gate's own runner classifies it
      // then:  0 test files, said out loud, and vitest is never spawned (request 003 A2)
      const fixture = await gateFixture();
      stageArtifact(fixture, ARTIFACT_STAMP_ONLY, ARTIFACT_STAMP_ONLY);
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr).toContain('verdict: baseline-inert');
      expect(stderr).toContain('0 test files selected');
      expect(stderr, 'the 0-test path must not pay for a suite process').not.toContain(
        STUB_VITEST_MARKER
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the artifact content moved in both the index and the worktree, should select the gate guard suites',
    async () => {
      // given: request 002 §4(b) — a real regeneration moved more than the stamp
      // when:  the gate's own runner classifies it
      // then:  R1's two guard suites are the selection, and the suite process is handed exactly them
      const fixture = await gateFixture();
      stageArtifact(fixture, ARTIFACT_CONTENT_MOVED, ARTIFACT_CONTENT_MOVED);
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr).toContain('verdict: r1-readers');
      for (const suite of fixture.guardSuites) expect(stderr).toContain(`* ${suite}`);
      expect(stderr, 'vitest must be handed both suites').toContain(
        `${STUB_VITEST_MARKER} run ${fixture.guardSuites.join(' ')}`
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a moved artifact is staged while the worktree holds the base content, should not read the diff as inert',
    async () => {
      // given: QA's reproduction — the index carries the move, the worktree was reverted to base
      // when:  the gate's own runner classifies that diff (`--cached` is what sees the change)
      // then:  the artifact IS in the diff, so the 0-test verdict is not available and the guard
      //        suites run. Measuring the worktree alone printed `baseline-inert`: 0 tests, exit 0,
      //        vitest never spawned (F1 of rid 2026-10-10-gate-classifier-baseline-coverage).
      const fixture = await gateFixture();
      stageArtifact(fixture, ARTIFACT_CONTENT_MOVED, ARTIFACT_AT_BASE);
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr, `the staged move must be in the diff: ${stderr}`).toContain(
        `- M ${fixture.artifactRel}`
      );
      expect(
        stderr,
        'a staged move with a reverted worktree is not an inert artifact'
      ).not.toContain('verdict: baseline-inert');
      expect(stderr).toContain('verdict: r1-readers');
      expect(stderr, 'and a suite process really ran').toContain(STUB_VITEST_MARKER);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the skill-quality baseline content moved, should select its guard suites',
    async () => {
      // given: the second exempt baseline moved, the gate baseline at its base content
      // when:  the gate's own runner classifies that diff
      // then:  the three skill-quality readers are the selection, as a subset — never the full suite
      const fixture = await gateFixture();
      resetBaselines(fixture);
      stageArtifact(
        fixture,
        ARTIFACT_CONTENT_MOVED,
        ARTIFACT_CONTENT_MOVED,
        fixture.skillQualityRel
      );
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr).toContain('verdict: r1-readers');
      for (const suite of fixture.skillQualityGuardSuites) {
        expect(stderr).toContain(`* ${suite}`);
      }
      expect(stderr, 'vitest must be handed the skill-quality guard suites').toContain(
        `${STUB_VITEST_MARKER} run ${fixture.skillQualityGuardSuites.join(' ')}`
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when only the skill-quality generatedAt moved, should select zero tests and start no suite',
    async () => {
      // given: the no-op regeneration of the second baseline — index and worktree agree
      // when:  the gate's own runner classifies it
      // then:  0 test files, said out loud, and vitest is never spawned
      const fixture = await gateFixture();
      resetBaselines(fixture);
      stageArtifact(fixture, ARTIFACT_STAMP_ONLY, ARTIFACT_STAMP_ONLY, fixture.skillQualityRel);
      const { status, stderr } = runGate(fixture);

      expect(status, stderr).toBe(0);
      expect(stderr).toContain('verdict: baseline-inert');
      expect(stderr).toContain('0 test files selected');
      expect(stderr, 'the 0-test path must not pay for a suite process').not.toContain(
        STUB_VITEST_MARKER
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
