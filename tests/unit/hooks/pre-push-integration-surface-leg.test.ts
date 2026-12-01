// tests/unit/hooks/pre-push-integration-surface-leg.test.ts
//
// The push gate's fourth leg is WIRED, and it runs last (rid-544).
//
// The leg itself is proven by `tests/unit/scripts/integration-surface-{select,smoke}.test.ts`.
// This file pins the wiring the hook owns: the smoke script is invoked, it runs
// AFTER `pnpm test:changed`, and the hook keeps the two behaviours the leg relies
// on — `set -e` (a red leg stops the push) and the `PEAKS_PUSH_REFS` export (a tag
// push is measured from the previous release tag).
//
// Omitting `render`: the hook renders no output shape of its own; its text IS the
// wiring and is asserted under `integration`.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/hooks/pre-push-integration-surface-leg.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'the hook has no structured output; its text is the wiring asserted under integration'
    }
  ]
);

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const HOOK_REL = join('.husky', 'pre-push');
const SMOKE_REL = join('scripts', 'integration-surface-smoke.mjs');
const CHANGED_LEG = 'pnpm test:changed -- origin/main';
const SMOKE_LEG = 'node scripts/integration-surface-smoke.mjs';

function hookText(): string {
  return readFileSync(join(REPO_ROOT, HOOK_REL), 'utf8');
}

describe('Scenario: behavior — the hook invokes the smoke leg exactly once', () => {
  it('when the hook is read, should contain the smoke invocation as a command line', () => {
    // given: the tracked pre-push hook
    // when: its command lines are inspected
    // then: the smoke leg appears once, as a bare command line (not only in prose)
    const text = hookText();
    const commandLines = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line === SMOKE_LEG);

    expect(commandLines).toHaveLength(1);
  });
});

describe('Scenario: integration — the leg runs after test:changed and its script exists', () => {
  it('when both legs are present, should run the smoke AFTER test:changed', () => {
    // given: the hook's changed-set leg and the smoke leg
    // when: their positions are compared
    // then: the smoke runs last, after the existing affected-tests leg
    const text = hookText();
    const changedAt = text.indexOf(CHANGED_LEG);
    const smokeAt = text.indexOf(SMOKE_LEG);

    expect(changedAt).toBeGreaterThanOrEqual(0);
    expect(smokeAt).toBeGreaterThan(changedAt);
  });

  it('when the hook is inspected, should keep set -e and the push-refs export', () => {
    // given: the hook the gate relies on
    // when: its failure and base-resolution behaviours are inspected
    // then: a red leg stops the push, and a tag push still gets its refs
    const text = hookText();

    expect(text).toContain('\nset -e\n');
    expect(text).toContain('export PEAKS_PUSH_REFS');
  });

  it('when the wiring names a script, should point at a file that exists', () => {
    // given: the smoke path the hook invokes
    // when: it is resolved against the repository
    // then: the file exists — a leg wired to a missing script is not a leg
    expect(existsSync(join(REPO_ROOT, SMOKE_REL))).toBe(true);
  });
});

describe('Scenario: a11y — the hook says what triggers the leg and why it exists', () => {
  it('when the leg is documented, should name the trigger and the surface string', () => {
    // given: the comment block above the smoke command
    // when: the reader looks for the trigger rule
    // then: both surface prefixes and the asserted literal are named
    const text = hookText();

    expect(text).toContain('src/cli/');
    expect(text).toContain('tests/integration/');
    expect(text).toContain('Usage: peaks');
  });

  it('when the leg is documented, should name the red-CI history it prevents', () => {
    // given: the comment block above the smoke command
    // when: the reader asks why the leg exists
    // then: the four consecutive red pushes are on the record
    const text = hookText();

    expect(text).toContain('5040a6b5');
    expect(text).toContain('74596d97');
  });
});
