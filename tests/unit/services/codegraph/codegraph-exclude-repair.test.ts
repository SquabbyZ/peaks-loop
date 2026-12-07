// tests/unit/services/codegraph/codegraph-exclude-repair.test.ts
//
// 4-dimension unit test for `src/services/codegraph/codegraph-exclude-repair.ts`
// (slice S2 of rid-2026-09-12-codegraph-exclude-integrity).
//
// S1 proves WHICH rules are wrong; this file proves what happens when
// someone acts on that verdict. Three things must hold:
//   1. The pure plan is a subset operation — it never invents a rule,
//      and feeding the result back in changes nothing (idempotent).
//   2. The writer touches the project's `codegraph.json` ONLY when there is
//      something to remove, keeps every other key byte-identical, and
//      leaves a byte-exact `codegraph.json.bak` behind.
//   3. The end-to-end step reproduces the real defect from the REAL
//      upstream default template (`DEFAULT_CONFIG` from the pinned
//      `@colbymchenry/codegraph`), repairs it, and converges to zero
//      violations — proven in a real temp git work tree, because
//      "tracked" is the whole safety argument.
//
// The `before` on the integration path is deliberately the upstream
// default template, NOT this workspace's own `codegraph.json`: that
// file has already been repaired by hand, so reconciling against it
// returns zero violations and would make the fix look unnecessary.
//
// Dimensions covered:
//   - behavior:    pure plan (subset, order, idempotence, unknown rules)
//   - integration: real temp git work tree + real DEFAULT_CONFIG
//                  template + real fs writes through the adapters
//   - render:      resulting config bytes (keys preserved, indent kept,
//                  backup byte-exact) and the returned report shape
//   - a11y:        every degraded path names what went wrong in the
//                  `warning` field instead of failing silently
//
// Run with: pnpm vitest run tests/unit/services/codegraph/codegraph-exclude-repair.test.ts

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CODEGRAPH_CONFIG_BACKUP_SUFFIX,
  applyCodegraphConfigRepair,
  repairCodegraphExclude,
  repairCodegraphExcludeFromProject
} from '../../../../src/services/codegraph/codegraph-exclude-repair.js';
import { inspectCodegraphExcludeIntegrity } from '../../../../src/services/codegraph/codegraph-exclude-integrity.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import {
  FROZEN_UPSTREAM_TEMPLATE,
  HIT_DIRS,
  OFFENDER_RULES,
  configPathOf,
  makeFreshCloneFixture,
  makeProjectRoot,
  makeRepairFixture,
  readConfig,
  stubRunner
} from './_codegraph-exclude-repair-helpers.js';

declareDimensions('tests/unit/services/codegraph/codegraph-exclude-repair.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

// ── behavior: the pure plan ──────────────────────────────────────────

describe('repairCodegraphExclude (pure plan)', () => {
  it('when nothing needs removing, should report changed:false and return the same list', () => {
    const exclude = ['**/node_modules/**', '**/dist/**'];

    const plan = repairCodegraphExclude({ exclude, rulesToRemove: [] });

    expect(plan.changed).toBe(false);
    expect(plan.removedRules).toEqual([]);
    expect(plan.exclude).toEqual(exclude);
  });

  it('should drop exactly the listed rules and keep the rest in config order', () => {
    const exclude = ['**/vendor/**', '**/node_modules/**', '**/artifacts/**', '**/dist/**'];

    const plan = repairCodegraphExclude({
      exclude,
      rulesToRemove: ['**/vendor/**', '**/artifacts/**']
    });

    expect(plan.changed).toBe(true);
    expect(plan.removedRules).toEqual(['**/vendor/**', '**/artifacts/**']);
    expect(plan.exclude).toEqual(['**/node_modules/**', '**/dist/**']);
  });

  it('should never invent a rule that is not already in the exclude list', () => {
    const plan = repairCodegraphExclude({
      exclude: ['**/dist/**'],
      rulesToRemove: ['**/vendor/**']
    });

    expect(plan.changed).toBe(false);
    expect(plan.exclude).toEqual(['**/dist/**']);
  });

  it('is idempotent — feeding the repaired list back in changes nothing', () => {
    const exclude = ['**/vendor/**', '**/dist/**'];
    const rulesToRemove = ['**/vendor/**'];

    const first = repairCodegraphExclude({ exclude, rulesToRemove });
    const second = repairCodegraphExclude({ exclude: first.exclude, rulesToRemove });

    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
    expect(second.exclude).toEqual(first.exclude);
  });
});

// ── render + a11y: the writer ────────────────────────────────────────

describe('applyCodegraphConfigRepair (config writer)', () => {
  it('when rulesToRemove is empty, should not touch the file at all (bytes and mtime identical)', () => {
    const projectRoot = makeProjectRoot('peaks-cg-s2-noop-');
    mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
    writeFileSync(configPathOf(projectRoot), '{"exclude":["**/dist/**"]}\n', 'utf8');
    const before = readFileSync(configPathOf(projectRoot), 'utf8');
    const mtimeBefore = statSync(configPathOf(projectRoot)).mtimeMs;

    const outcome = applyCodegraphConfigRepair(projectRoot, {
      rulesToRemove: []
    });

    expect(outcome.applied).toBe(false);
    expect(readFileSync(configPathOf(projectRoot), 'utf8')).toBe(before);
    expect(statSync(configPathOf(projectRoot)).mtimeMs).toBe(mtimeBefore);
    expect(existsSync(`${configPathOf(projectRoot)}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`)).toBe(false);
  });

  it('when there is work to do, should keep every other key byte-identical and back up the original exactly', () => {
    const projectRoot = makeProjectRoot('peaks-cg-s2-write-');
    mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
    const original = `${JSON.stringify(
      {
        version: 1,
        rootDir: '.',
        include: ['**/*.ts'],
        exclude: ['**/vendor/**', '**/dist/**', '**/artifacts/**'],
        languages: ['typescript'],
        frameworks: [],
        maxFileSize: 1048576,
        extractDocstrings: true,
        trackCallSites: false
      },
      null,
      2
    )}\n`;
    writeFileSync(configPathOf(projectRoot), original, 'utf8');

    const outcome = applyCodegraphConfigRepair(projectRoot, {
      rulesToRemove: ['**/vendor/**', '**/artifacts/**']
    });

    expect(outcome.applied).toBe(true);

    // byte-exact rollback copy
    expect(
      readFileSync(`${configPathOf(projectRoot)}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`, 'utf8')
    ).toBe(original);

    // Only the `exclude` array moved: everything before it and
    // everything after it must be byte-identical. Sliced textually
    // (rather than via a rebuilt expectation) so this cannot pass by
    // re-running the same serializer the implementation uses.
    const after = readFileSync(configPathOf(projectRoot), 'utf8');
    const sliceAroundExclude = (text: string): { prefix: string; suffix: string } => {
      const start = text.indexOf('"exclude"');
      const end = text.indexOf(']', start);
      return { prefix: text.slice(0, start), suffix: text.slice(end + 1) };
    };
    expect(sliceAroundExclude(after).prefix).toBe(sliceAroundExclude(original).prefix);
    expect(sliceAroundExclude(after).suffix).toBe(sliceAroundExclude(original).suffix);

    // and the parsed shape agrees
    const parsed = readConfig(projectRoot);
    expect(parsed.exclude).toEqual(['**/dist/**']);
    expect(parsed.include).toEqual(['**/*.ts']);
    expect(parsed.version).toBe(1);
    expect(Object.keys(parsed)).toEqual([
      'version',
      'rootDir',
      'include',
      'exclude',
      'languages',
      'frameworks',
      'maxFileSize',
      'extractDocstrings',
      'trackCallSites'
    ]);
  });

  it('should be a no-op the second time — the backup is not rewritten', () => {
    const projectRoot = makeProjectRoot('peaks-cg-s2-twice-');
    mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
    writeFileSync(configPathOf(projectRoot), '{"exclude":["**/vendor/**","**/dist/**"]}\n', 'utf8');

    expect(
      applyCodegraphConfigRepair(projectRoot, {
        rulesToRemove: ['**/vendor/**']
      }).applied
    ).toBe(true);
    const afterFirst = readFileSync(configPathOf(projectRoot), 'utf8');
    const backupAfterFirst = readFileSync(
      `${configPathOf(projectRoot)}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`,
      'utf8'
    );

    const second = applyCodegraphConfigRepair(projectRoot, {
      rulesToRemove: ['**/vendor/**']
    });

    expect(second.applied).toBe(false);
    expect(readFileSync(configPathOf(projectRoot), 'utf8')).toBe(afterFirst);
    expect(
      readFileSync(`${configPathOf(projectRoot)}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`, 'utf8')
    ).toBe(backupAfterFirst);
  });
});

// ── integration: the real defect, on the real template ───────────────

describe('repairCodegraphExcludeFromProject (fresh clone self-heal)', () => {
  // DELETED CASE: "the pinned upstream template really ships the five
  // offender rules". It existed to prove the fixture's five rules were
  // UPSTREAM's rather than this test's invention. There is no upstream
  // template left to prove that against — 1.6.2 ships none (see the frozen
  // fixture's note above) — and run against the frozen fixture it would
  // assert that a constant contains its own entries: always true, so it is
  // gone rather than left reading like a measurement. Nothing guards that
  // claim today and nothing can until the config-axis slice decides what
  // the exclude axis means under a template-less upstream.

  it(
    'reproduces the defect from the upstream template, then converges to zero violations',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const projectRoot = makeFreshCloneFixture();

      // before — upstream default template, untouched
      const before = inspectCodegraphExcludeIntegrity(projectRoot);
      expect(before.gap).toBe(true);
      expect(before.excludedTrackedCount).toBe(HIT_DIRS.length);
      expect([...before.rulesToRemove].sort()).toEqual([...OFFENDER_RULES].sort());

      const report = await repairCodegraphExcludeFromProject(projectRoot, stubRunner);

      expect(report.applied).toBe(true);
      expect(report.filesRecovered).toBe(HIT_DIRS.length);
      expect(report.reindexed).toBe(true);
      expect(report.warning).toBeNull();
      expect([...report.rulesRemoved].sort()).toEqual([...OFFENDER_RULES].sort());

      // after — idempotent and converged
      const after = inspectCodegraphExcludeIntegrity(projectRoot);
      expect(after.gap).toBe(false);
      expect(after.rulesToRemove).toEqual([]);
      expect(after.excludedTrackedCount).toBe(0);

      // the harmless default rules survived
      const excludeAfter = readConfig(projectRoot).exclude as string[];
      expect(excludeAfter).toContain('**/node_modules/**');
      expect(excludeAfter).toContain('**/target/release/**');
      expect(excludeAfter.length).toBe(
        FROZEN_UPSTREAM_TEMPLATE.exclude.length - OFFENDER_RULES.length
      );

      // second run has nothing left to do and writes nothing
      const second = await repairCodegraphExcludeFromProject(projectRoot, stubRunner);
      expect(second.applied).toBe(false);
      expect(second.warning).toBeNull();
    }
  );

  it('never counts — and never removes a rule for — an untracked file', () => {
    const projectRoot = makeFreshCloneFixture();

    // `vendor/untracked.ts` exists on disk but git does not track it, so
    // removing `**/vendor/**` must be justified by `vendor/vendor.ts` alone.
    const impact = inspectCodegraphExcludeIntegrity(projectRoot).ruleImpacts.find(
      (entry) => entry.rule === '**/vendor/**'
    );
    expect(impact?.blockedCount).toBe(1);

    expect(
      inspectCodegraphExcludeIntegrity(projectRoot).violations.map((v) => v.path)
    ).not.toContain('vendor/untracked.ts');
  });

  it('when the follow-up index fails, should still report the repair and carry a warning', async () => {
    const projectRoot = makeFreshCloneFixture();
    const failing = async () => ({ exitCode: 3, stdout: '', stderr: 'index blew up\n' });

    const report = await repairCodegraphExcludeFromProject(projectRoot, failing);

    expect(report.applied).toBe(true);
    expect(report.reindexed).toBe(false);
    expect(report.warning).toContain('follow-up index failed');
    // The config repair itself is durable — it is not rolled back.
    expect(inspectCodegraphExcludeIntegrity(projectRoot).gap).toBe(false);
  });

  it('when the project is not a git work tree, should return a warning instead of throwing', async () => {
    const projectRoot = makeProjectRoot('peaks-cg-s2-nogit-');
    mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
    writeFileSync(
      configPathOf(projectRoot),
      '{"include":["**/*.ts"],"exclude":["**/vendor/**"]}\n',
      'utf8'
    );

    const report = await repairCodegraphExcludeFromProject(projectRoot, stubRunner);

    expect(report.applied).toBe(false);
    expect(report.warning).toContain('reconcile skipped');
    // the config was NOT touched
    expect(readConfig(projectRoot).exclude).toEqual(['**/vendor/**']);
  });

  // DELETED CASE: "when the config is missing, should warn and leave the tree
  // alone". Its subject was the strict read underneath the repair — an absent
  // `<root>/codegraph.json` was an error the step degraded to a `reconcile
  // skipped` warning. Under 1.6.x an absent project config is upstream's own
  // zero-config default (nothing withheld, nothing forced in), so the read
  // succeeds, the reconcile finds no rule to remove and the step reports
  // `warning: null` instead of a warning. The assertion could only be kept
  // green by asserting the opposite of what the case was written to prove, so
  // the case is gone.

  it(
    'with reindex:false, should repair the config but leave the index rebuild to the caller',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // The pre-dispatch preflight and the post-slice autorefresh both run
      // `index` immediately after this step, so asking for a second rebuild
      // here would index the same tree twice (5-30 s each).
      const projectRoot = makeFreshCloneFixture();
      let runnerCalls = 0;
      const countingRunner = async () => {
        runnerCalls += 1;
        return { exitCode: 0, stdout: '', stderr: '' };
      };

      const report = await repairCodegraphExcludeFromProject(projectRoot, countingRunner, {
        reindex: false
      });

      expect(report.applied).toBe(true);
      expect(runnerCalls).toBe(0);
      expect(report.reindexed).toBe(false);
      // Not a degradation: nothing went wrong, so there is nothing to warn about.
      expect(report.warning).toBeNull();
      // The config repair itself still landed.
      expect(inspectCodegraphExcludeIntegrity(projectRoot).gap).toBe(false);
    }
  );
});

// ── A1 + A4 (`2026-09-17-codegraph-msg-and-refresh`) ──────────────────
//
// `makeRepairFixture` lives in `_codegraph-exclude-repair-helpers.ts`; the A4
// cases below are its only callers here.

describe('A4 — the rollback copy carries the original config mode', () => {
  it('should publish the backup at the config mode instead of the process umask', async () => {
    // given: a config with a mode the process umask would not produce
    const projectRoot = makeRepairFixture();
    const configPath = configPathOf(projectRoot);
    chmodSync(configPath, 0o640);
    const modeBefore = statSync(configPath).mode & 0o777;

    // when: the config is repaired
    const report = await repairCodegraphExcludeFromProject(projectRoot, stubRunner, {
      reindex: false
    });

    // then: the rollback copy restores the permission the project granted,
    //       not the one this process happens to run under
    expect(report.applied).toBe(true);
    const backupPath = `${configPath}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`;
    expect(statSync(backupPath).mode & 0o777).toBe(modeBefore);
  });

  it('should replace a read-only previous backup rather than failing on it', async () => {
    // Regression on the mechanism the case above relies on: with the mode
    // preserved, a read-only config makes the backup read-only too — and
    // Windows cannot REPLACE a read-only destination (`renameSync` throws
    // EPERM, measured), so the SECOND repair would fail on its own artifact.
    // given: a read-only `.bak` left by an earlier repair
    const projectRoot = makeRepairFixture();
    const configPath = configPathOf(projectRoot);
    const backupPath = `${configPath}${CODEGRAPH_CONFIG_BACKUP_SUFFIX}`;
    writeFileSync(backupPath, '{"stale":true}\n', 'utf8');
    chmodSync(backupPath, 0o444);
    const modeBefore = statSync(configPath).mode & 0o777;

    // when: the repair runs over it
    const report = await repairCodegraphExcludeFromProject(projectRoot, stubRunner, {
      reindex: false
    });

    // then: it replaced the previous backup in one go, with no warning …
    expect(report.applied).toBe(true);
    expect(report.warning).toBeNull();
    expect(readFileSync(backupPath, 'utf8')).not.toContain('stale');
    // … and the replacement carries the config's mode, not the 0o444 it had
    expect(statSync(backupPath).mode & 0o777).toBe(modeBefore);

    // cleanup: leave the fixture removable on Windows
    chmodSync(backupPath, 0o666);
  });
});
