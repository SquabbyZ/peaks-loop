/**
 * tests/unit/skills/peaks-maker-skill-quality-baseline.test.ts
 *
 * The baseline is the gate, not a report: it snapshots existing score debt and
 * hard findings so a new regression fails a normal unit run. This file is the
 * non-regression arm that keeps the committed baseline honest against the real
 * tree — it deliberately does not write anything.
 *
 * Dimensions:
 *   - render:      the committed baseline document's schema and entry count
 *   - behavior:    omitted - the test asserts an invariant, not an input→return
 *                  branch; the per-flag behavior lives in the scorer test
 *   - integration: the real `--check` child process over the real skills tree
 *   - a11y:        omitted - the human-facing failure text is the scorer's own
 *                  report, covered in peaks-maker-skill-quality-scorer.test.ts
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-maker-skill-quality-baseline.test.ts',
  ['render', 'integration'],
  [
    {
      dim: 'behavior',
      reason:
        'the test asserts an invariant over the real tree; there is no input→return branch to exercise'
    },
    {
      dim: 'a11y',
      reason:
        "the human-facing failure text is the scorer's own report, covered in peaks-maker-skill-quality-scorer.test.ts"
    }
  ]
);

/** Resolve from this file, so a run from any working directory agrees. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(REPO_ROOT, 'skills', 'peaks-maker', 'scripts', 'score.mjs');
const BASELINE = join(REPO_ROOT, '.peaks', 'lint', 'skill-quality-baseline.json');
const EXPECTED_RUBRIC_VERSION = '2026-12-03';
const EXPECTED_SKILL_COUNT = 35;

interface CheckOutcome {
  status: number;
  stdout: string;
  stderr: string;
}

function runCheck(): CheckOutcome {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, '--all', 'skills', '--check'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'] as const,
      windowsHide: true
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failure.status ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? ''
    };
  }
}

describe('render - the committed baseline shape', () => {
  it('when the baseline is read, should describe every shipped skill under rubric 2026-12-03', () => {
    // given: the committed skill-quality baseline
    // when: its document is parsed
    // then: its schema version, rubric version, and skill count are the recorded ones
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as {
      version: number;
      rubricVersion: string;
      skills: Record<string, unknown>;
    };

    expect(baseline.version).toBe(1);
    expect(baseline.rubricVersion).toBe(EXPECTED_RUBRIC_VERSION);
    expect(Object.keys(baseline.skills)).toHaveLength(EXPECTED_SKILL_COUNT);
  });
});

describe('integration - the baseline is a real gate', () => {
  it('when the current tree is checked, should meet the baseline with exit zero', () => {
    // given: the scorer and the committed baseline
    // when: --check runs from the repository root
    // then: every skill is at or above its recorded score and exit is zero
    const outcome = runCheck();
    const output = `${outcome.stdout}\n${outcome.stderr}`;

    expect(outcome.status, output).toBe(0);
  });
});
