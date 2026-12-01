// tests/unit/scripts/integration-surface-select.test.ts
//
// The pure rule behind the push gate's CLI-surface integration smoke (rid-544).
// The leg exists because four consecutive main pushes went red in CI while every
// local push gate was green: the integration files that assert CLI usage strings
// only ran in CI. Running them on every push is too expensive, so the rule is
// "run the surface-asserting subset only when the diff touches the CLI surface".
//
// This file pins the rule, not the runner: no fs, no spawn, no network. The two
// real integration files are read once to prove the SELECTION against the tree it
// protects (the brief's historical-regression simulation, done without editing a
// tracked test).

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/scripts/integration-surface-select.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'the pure module renders no human-facing text; the runner owns every printed line'
    }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const MODULE_URL = pathToFileURL(join(REPO_ROOT, 'scripts', 'integration-surface-select.mjs')).href;

type IntegrationFile = { path: string; text: string };
type Selection = { selected: string[]; reason: string };

type SelectorModule = {
  SURFACE_ASSERTION: string;
  REASON_NO_SURFACE_CHANGE: string;
  REASON_SURFACE_CHANGE: string;
  REASON_NO_SURFACE_ASSERTING_FILE: string;
  isSurfaceChange(file: string): boolean;
  selectSurfaceTests(changedFiles: string[], files: IntegrationFile[]): Selection;
};

async function loadSelector(): Promise<SelectorModule> {
  return (await import(MODULE_URL)) as SelectorModule;
}

const SURFACE_FILE = 'tests/integration/dispatch-surface.test.ts';
const PLAIN_FILE = 'tests/integration/plain.test.ts';

function integrationFile(path: string, text: string): IntegrationFile {
  return { path, text };
}

const WITH_SURFACE = integrationFile(SURFACE_FILE, "expect(help).toContain('Usage: peaks share');");
const WITHOUT_SURFACE = integrationFile(PLAIN_FILE, 'expect(1).toBe(1);');

describe('Scenario: behavior — the trigger is the CLI surface and nothing else', () => {
  it('when the changed set is docs-only, should select nothing and name the reason', async () => {
    // given: a docs-only diff and an integration file that asserts the surface
    // when: the selector classifies the diff
    // then: nothing is selected, and the reason is the empty-trigger code
    const selector = await loadSelector();

    const selection = selector.selectSurfaceTests(['docs/guide.md', 'README.md'], [WITH_SURFACE]);

    expect(selection).toEqual({ selected: [], reason: 'no-surface-change' });
    expect(selector.REASON_NO_SURFACE_CHANGE).toBe('no-surface-change');
  });

  it('when a src/cli file changes, should trigger the surface subset', async () => {
    // given: a changed file under src/cli/ and one surface-asserting file
    // when: the selector classifies the diff
    // then: the surface file is selected under the surface-change reason
    const selector = await loadSelector();

    const selection = selector.selectSurfaceTests(
      ['src/cli/commands/share-command.ts'],
      [WITH_SURFACE, WITHOUT_SURFACE]
    );

    expect(selection.selected).toEqual([SURFACE_FILE]);
    expect(selection.reason).toBe('surface-change');
  });

  it('when a tests/integration file changes, should trigger the surface subset', async () => {
    // given: a changed integration test and two integration files, one asserting the surface
    // when: the selector classifies the diff
    // then: only the content-matching file is selected
    const selector = await loadSelector();

    const selection = selector.selectSurfaceTests(
      ['tests/integration/plain.test.ts'],
      [WITH_SURFACE, WITHOUT_SURFACE]
    );

    expect(selection.selected).toEqual([SURFACE_FILE]);
  });

  it('when the changed set is empty, should select nothing rather than guess', async () => {
    // given: an empty changed set and a surface-asserting file on disk
    // when: the selector classifies the diff
    // then: nothing is selected — an empty diff is not a surface change
    const selector = await loadSelector();

    expect(selector.selectSurfaceTests([], [WITH_SURFACE])).toEqual({
      selected: [],
      reason: 'no-surface-change'
    });
  });

  it('when a surface change finds no assertion file, should say so instead of running a suite', async () => {
    // given: a src/cli change and integration files that assert no surface string
    // when: the selector classifies the diff
    // then: the selection is empty and the reason is not "no surface change"
    const selector = await loadSelector();

    const selection = selector.selectSurfaceTests(['src/cli/index.ts'], [WITHOUT_SURFACE]);

    expect(selection.selected).toEqual([]);
    expect(selection.reason).toBe('no-surface-asserting-file');
    expect(selector.REASON_NO_SURFACE_ASSERTING_FILE).toBe('no-surface-asserting-file');
  });

  it('when a path merely shares a prefix, should not treat it as a surface change', async () => {
    // given: paths that start with the same letters but are not under src/cli/
    // when: each is classified
    // then: only the real directories trigger
    const selector = await loadSelector();

    expect(selector.isSurfaceChange('src/cli/commands/x.ts')).toBe(true);
    expect(selector.isSurfaceChange('tests/integration/x.test.ts')).toBe(true);
    expect(selector.isSurfaceChange('src/cli-other/x.ts')).toBe(false);
    expect(selector.isSurfaceChange('src/services/cli/x.ts')).toBe(false);
    expect(selector.isSurfaceChange('docs/src/cli/x.ts')).toBe(false);
  });
});

describe('Scenario: integration — the rule selects the two real surface-asserting files', () => {
  it('when src/cli changes, should select both real integration files that assert Usage: peaks', async () => {
    // given: the two integration files the repository actually has, read from disk
    // when: the selector is asked about a src/cli change
    // then: both are selected — the historical regression would have run them
    const selector = await loadSelector();
    const dispatchPath = 'tests/integration/adapter-dispatch-capability-e2e.test.ts';
    const hooksPath = 'tests/integration/adapter-hooks-statusline-e2e.test.ts';
    const files = [dispatchPath, hooksPath].map((path) => ({
      path,
      text: readFileSync(join(REPO_ROOT, path), 'utf8')
    }));

    const selection = selector.selectSurfaceTests(['src/cli/commands/example.ts'], files);

    expect(selection.selected).toEqual([
      'tests/integration/adapter-dispatch-capability-e2e.test.ts',
      'tests/integration/adapter-hooks-statusline-e2e.test.ts'
    ]);
  });
});

describe('Scenario: render — the reason codes are a stable log contract', () => {
  it('when a file is selected, should return POSIX paths in sorted order', async () => {
    // given: integration files supplied out of alphabetical order
    // when: the selector renders the selection
    // then: the returned paths are the git-relative POSIX forms, sorted
    const selector = await loadSelector();
    const files = [
      integrationFile('tests/integration/z.test.ts', 'Usage: peaks z'),
      integrationFile('tests/integration/a.test.ts', 'Usage: peaks a')
    ];

    expect(selector.selectSurfaceTests(['src/cli/x.ts'], files).selected).toEqual([
      'tests/integration/a.test.ts',
      'tests/integration/z.test.ts'
    ]);
    expect(selector.SURFACE_ASSERTION).toBe('Usage: peaks');
  });
});
