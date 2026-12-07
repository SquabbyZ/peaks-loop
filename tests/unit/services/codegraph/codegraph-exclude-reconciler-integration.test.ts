// tests/unit/services/codegraph/codegraph-exclude-reconciler-integration.test.ts
//
// The read-only ADAPTER half of `codegraph-exclude-reconciler.test.ts`, split
// out when the original file sat over the 500-line root-`tests/` cap. Every case
// here goes through a real temp git work tree and a real `codegraph.json`; the
// pure core (`matchesCodegraphGlob`, `reconcileCodegraphExclude`) and the
// failure-text cases stay in the original file.
//
// Dimensions covered:
//   - integration: real temp git work tree + real `codegraph.json` through the
//                  read-only adapters; git-absent throws
//   - render:      OMITTED — every result here is the adapter's own return or a
//                  throw; the result-object shape is asserted in the original
//   - behavior:    OMITTED — the read-only adapter's verdicts are the integration
//                  boundary itself, asserted below
//   - a11y:        OMITTED — the config-error messages are asserted in the original

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  readCodegraphConfigFrom,
  readCodegraphExcludeConfig,
  readTrackedFiles,
  reconcileCodegraphExcludeFromProject
} from '../../../../src/services/codegraph/codegraph-exclude-reconciler.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import {
  ARTIFACTS_RULE,
  BIN_RULE,
  HARMLESS_EXCLUDES,
  INCLUDE,
  PUBLISH_RULE,
  RELEASE_RULE,
  VENDOR_RULE,
  createGitProject,
  makeBareProject,
  writeCodegraphConfig
} from './_codegraph-exclude-reconciler-helpers.js';

declareDimensions(
  'tests/unit/services/codegraph/codegraph-exclude-reconciler-integration.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'result-object shape is asserted in the original test file' },
    { dim: 'behavior', reason: 'the read-only adapter verdicts ARE the integration boundary' },
    { dim: 'a11y', reason: 'config-error messages are asserted in the original test file' }
  ]
);

// ── integration ─────────────────────────────────────────────────────

describe('Scenario: integration — read-only adapters against a real git work tree', () => {
  it(
    'reads tracked files from git and ignores untracked ones',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const project = createGitProject([
        'src/services/artifacts/artifact-service.ts',
        'bin/peaks.js'
      ]);
      writeFileSync(join(project, 'untracked.ts'), 'export const x = 1;\n', 'utf8');

      expect([...readTrackedFiles(project)].sort()).toEqual([
        'bin/peaks.js',
        'src/services/artifacts/artifact-service.ts'
      ]);
    }
  );

  it(
    'reconciles a real project from disk and is idempotent end to end',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const project = createGitProject([
        'src/services/artifacts/artifact-service.ts',
        'src/services/release/release-state.ts',
        'bin/peaks.js',
        'src/index.ts'
      ]);
      const exclude = [ARTIFACTS_RULE, RELEASE_RULE, BIN_RULE, ...HARMLESS_EXCLUDES];
      writeCodegraphConfig(project, INCLUDE, exclude);

      const readBack = readCodegraphExcludeConfig(project);
      expect(readBack.include).toEqual(INCLUDE);
      expect(readBack.exclude).toEqual(exclude);

      const first = reconcileCodegraphExcludeFromProject(project);
      expect(first.trackedSourceCount).toBe(4);
      expect(first.excludedTrackedCount).toBe(3);
      expect(first.rulesToRemove).toEqual([ARTIFACTS_RULE, RELEASE_RULE, BIN_RULE]);

      writeCodegraphConfig(
        project,
        INCLUDE,
        exclude.filter((rule) => !first.rulesToRemove.includes(rule))
      );
      const second = reconcileCodegraphExcludeFromProject(project);
      expect(second.rulesToRemove).toEqual([]);
      expect(second.excludedTrackedCount).toBe(0);
    }
  );

  it(
    'reports the real upstream default template as the source of the defect',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // A fresh clone gets the full 99-entry default template back because
      // `.codegraph/` is gitignored — this is the scenario the reconciler
      // exists to catch. The five offending rules are represented here by
      // their real strings.
      const project = createGitProject(['src/services/artifacts/artifact-service.ts']);
      writeCodegraphConfig(project, INCLUDE, [
        ...HARMLESS_EXCLUDES,
        ARTIFACTS_RULE,
        RELEASE_RULE,
        VENDOR_RULE,
        BIN_RULE,
        PUBLISH_RULE
      ]);

      const result = reconcileCodegraphExcludeFromProject(project);

      expect(result.violations.map((violation) => violation.matchedRule)).toEqual([ARTIFACTS_RULE]);
      expect(result.rulesToRemove).toEqual([ARTIFACTS_RULE]);
    }
  );

  it(
    'throws (never silently returns []) when the project is not a git work tree',
    () => {
      const project = makeBareProject('peaks-cg-nogit-');

      expect(() => readTrackedFiles(project)).toThrow();
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'reads an absent force-include config as upstream does — the zero-config default',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // 1.6.x ships the shape this models: a missing `codegraph.json` is the
      // documented default, not a failure. Throwing here is what made every
      // freshly initialised project report `not-evaluated` and exit 76.
      const project = createGitProject(['src/index.ts']);

      const config = readCodegraphConfigFrom(project, 'force-include');

      expect(config.present).toBe(false);
      expect(config.include).toEqual([]);
      expect(config.exclude).toEqual([]);
      expect(config.configPath).toBe(join(project, 'codegraph.json'));
    }
  );

  it(
    'throws when a whitelist-model config is absent, because the withholding list is unknown',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // The paired control for the case above: the other model's absence is
      // still fatal, so the non-throwing read cannot pass by the reader having
      // stopped checking presence at all.
      const project = createGitProject(['src/index.ts']);

      expect(() => readCodegraphConfigFrom(project, 'include-whitelist')).toThrow();
    }
  );
});
