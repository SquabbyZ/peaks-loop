// tests/unit/scripts/system-baseline.test.ts
//
// Living system baseline: pure budget evaluation/rendering from
// `scripts/system-baseline-lib.mjs`, plus real CLI runs of
// `scripts/system-baseline.mjs` for the read-only `--check` pass on this repo
// and the exit-1 refusal on a breached temporary project.
//
// Dimensions covered:
//   - behavior:    budget comparison, equality boundary, multi-breach, missing ceiling
//   - integration: real spawnSync of `--check` and `--write`/`--check` on a fixture
//   - render:      stable JSON and readable markdown output
//   - a11y:        human-visible breach message naming every exceeded metric

import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';

declareDimensions('tests/unit/scripts/system-baseline.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LIB_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'system-baseline-lib.mjs')).href;
const CLI = join(REPO_ROOT, 'scripts', 'system-baseline.mjs');

type BudgetRow = { metric: string; value: number; ceiling: number | null; status: string };
type BudgetBreach = { metric: string; value: number; ceiling: number | null };
type Evaluation = { ok: boolean; rows: BudgetRow[]; breaches: BudgetBreach[] };
type BaselineLib = {
  evaluateBudget(metrics: unknown, budget: unknown): Evaluation;
  formatBreaches(breaches: readonly BudgetBreach[]): string;
  renderBaselineJson(version: string, metrics: unknown, budget: unknown): string;
  renderBaselineMarkdown(version: string, metrics: unknown, budget: unknown): string;
};

async function loadLib(): Promise<BaselineLib> {
  return (await import(LIB_URL)) as BaselineLib;
}

function sampleMetrics(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    trackedFiles: 10,
    srcTsFiles: 4,
    testFiles: 2,
    skillTopLevel: 3,
    skillDocs: 3,
    referenceDocs: 5,
    backlogArchives: 1,
    adrFiles: 1,
    capabilities: { registered: 20, referenced: 15, unreferenced: 5 },
    concurrencySkills: 3,
    loopHygieneSkills: 3,
    browserEvidenceDocs: 1,
    ...overrides
  };
}

const BUDGET = {
  version: 1,
  note: 'fixture budget',
  ceilings: {
    capabilities: { registered: 400, unreferenced: 134 },
    skills: { topLevel: 30, skillDocs: 39, referenceDocs: 217 },
    docs: { backlogArchives: 28 }
  }
};

function runCli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', windowsHide: true });
}

/** A minimal temporary project whose only breach is capabilities.registered (5 > 1). */
function writeBreachProject(root: string): void {
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'fixture', version: '1.2.3' }),
    'utf8'
  );
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(
    join(root, 'scripts', 'audit-capability-usage.mjs'),
    [
      "console.log('registered: 5');",
      "console.log('referenced: 5');",
      "console.log('unreferenced: 0');",
      "console.log('matcher: OK (found sub-agent)');",
      ''
    ].join('\n'),
    'utf8'
  );
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'system-baseline-budget.json'),
    JSON.stringify({
      version: 1,
      note: 'fixture',
      ceilings: {
        capabilities: { registered: 1, unreferenced: 10 },
        skills: { topLevel: 10, skillDocs: 10, referenceDocs: 10 },
        docs: { backlogArchives: 10 }
      }
    }),
    'utf8'
  );
  execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'ignore', windowsHide: true });
}

describe('Scenario: behavior — budget evaluation compares each metric to its ceiling', () => {
  it('when every metric is within its ceiling, should report ok', async () => {
    // given: metrics below every ceiling
    // when:  the budget is evaluated
    // then:  ok is true, no breach is listed, and every row is ok
    const lib = await loadLib();
    const result = lib.evaluateBudget(sampleMetrics(), BUDGET);

    expect(result.ok).toBe(true);
    expect(result.breaches).toEqual([]);
    expect(result.rows.every((row) => row.status === 'ok')).toBe(true);
  });

  it('when a metric equals its ceiling, should still report ok', async () => {
    // given: two metrics sitting exactly on their ceilings
    // when:  the budget is evaluated
    // then:  only strictly-above values exceed, so the budget passes
    const lib = await loadLib();
    const result = lib.evaluateBudget(
      sampleMetrics({ skillTopLevel: 30, backlogArchives: 28 }),
      BUDGET
    );

    expect(result.ok).toBe(true);
    expect(result.breaches).toEqual([]);
  });

  it('when several metrics are above their ceilings, should name every one', async () => {
    // given: metrics above each budgeted ceiling
    // when:  the budget is evaluated
    // then:  every exceeded metric appears in breaches in budget order
    const lib = await loadLib();
    const metrics = sampleMetrics({
      skillTopLevel: 31,
      skillDocs: 40,
      referenceDocs: 218,
      backlogArchives: 29,
      capabilities: { registered: 401, referenced: 15, unreferenced: 135 }
    });
    const result = lib.evaluateBudget(metrics, BUDGET);

    expect(result.ok).toBe(false);
    expect(result.breaches.map((breach) => breach.metric)).toEqual([
      'capabilities.registered',
      'capabilities.unreferenced',
      'skills.topLevel',
      'skills.skillDocs',
      'skills.referenceDocs',
      'docs.backlogArchives'
    ]);
  });

  it('when a budget ceiling is missing, should fail closed as a breach', async () => {
    // given: a budget with no ceiling for capabilities.unreferenced
    // when:  the budget is evaluated
    // then:  the missing ceiling is refused rather than treated as unbounded
    const lib = await loadLib();
    const budget = {
      version: 1,
      ceilings: {
        capabilities: { registered: 400 },
        skills: BUDGET.ceilings.skills,
        docs: BUDGET.ceilings.docs
      }
    };
    const result = lib.evaluateBudget(sampleMetrics(), budget);

    expect(result.ok).toBe(false);
    expect(result.breaches).toEqual([
      { metric: 'capabilities.unreferenced', value: 5, ceiling: null }
    ]);
    expect(result.rows.find((row) => row.metric === 'capabilities.unreferenced')?.status).toBe(
      'invalid'
    );
  });
});

describe('Scenario: integration — the CLI measures the repository and fails closed', () => {
  it(
    'when --check runs on this repository, should exit 0',
    () => {
      // given: the committed baseline artifacts and the current tree
      // when:  the CLI runs --check from the repository
      // then:  it exits 0 and reports the check passed
      const result = runCli(['--check']);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('system baseline: check passed');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  const ws = withTmpWorkspacePerTest('peaks-system-baseline-');

  it(
    'when a metric is above its ceiling, should exit 1 and write nothing',
    () => {
      // given: a temporary project whose registered capability count exceeds its ceiling
      // when:  --write is invoked against it
      // then:  it exits 1, names the metric, and creates no baseline artifact
      writeBreachProject(ws().path);
      const result = runCli(['--write', '--project', ws().path]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('capabilities.registered');
      expect(result.stderr).toContain('exceeds ceiling 1');
      expect(existsSync(join(ws().path, '.peaks', 'docs', 'system-baseline.json'))).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when --check runs against a breached project, should exit 1 naming the metric',
    () => {
      // given: a temporary project whose registered capability count exceeds its ceiling
      // when:  --check is invoked against it
      // then:  it exits 1 and stderr names the exceeded metric
      writeBreachProject(ws().path);
      const result = runCli(['--check', '--project', ws().path]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('capabilities.registered');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('Scenario: render — the generated files are stable, readable views', () => {
  it('when JSON is rendered, should produce stable pretty JSON without timestamps', async () => {
    // given: version, metrics and budget
    // when:  the JSON view is rendered twice
    // then:  the output is byte-identical and carries version, metrics and budget usage
    const lib = await loadLib();
    const first = lib.renderBaselineJson('5.1.39', sampleMetrics(), BUDGET);
    const second = lib.renderBaselineJson('5.1.39', sampleMetrics(), BUDGET);
    const parsed = JSON.parse(first);

    expect(first).toBe(second);
    expect(first.endsWith('\n')).toBe(true);
    expect(parsed.version).toBe('5.1.39');
    expect(parsed.metrics.trackedFiles).toBe(10);
    expect(parsed.metrics.capabilities.unreferenced).toBe(5);
    expect(parsed.budget.usage).toHaveLength(6);
    expect(first).not.toMatch(/20\d\d-\d\d-\d\dT/);
  });

  it('when markdown is rendered, should carry version, metrics, budget usage and the note', async () => {
    // given: version, metrics and budget
    // when:  the markdown view is rendered
    // then:  it has the version line, both tables and the tracked-population note
    const lib = await loadLib();
    const markdown = lib.renderBaselineMarkdown('5.1.39', sampleMetrics(), BUDGET);

    expect(markdown).toContain('# peaks-loop system baseline');
    expect(markdown).toContain('Version: `5.1.39`');
    expect(markdown).toContain('| trackedFiles | 10 |');
    expect(markdown).toContain('| capabilities.unreferenced | 5 | 134 | ok |');
    expect(markdown).toContain('git ls-files');
    expect(markdown).toContain('git add -N');
  });
});

describe('Scenario: a11y — failures name every exceeded metric', () => {
  it('when breaches are formatted, should name each metric with value and ceiling', async () => {
    // given: two breaches, one numeric and one with a missing ceiling
    // when:  the breach text is formatted
    // then:  both metric names, the values and the ceilings are visible
    const lib = await loadLib();
    const text = lib.formatBreaches([
      { metric: 'skills.topLevel', value: 31, ceiling: 30 },
      { metric: 'docs.backlogArchives', value: 29, ceiling: null }
    ]);

    expect(text).toContain('skills.topLevel: 31 exceeds ceiling 30 (by 1)');
    expect(text).toContain('docs.backlogArchives: no numeric ceiling');
  });
});
