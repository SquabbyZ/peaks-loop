/**
 * tests/unit/lint/capability-usage-ratchet-wiring.test.ts
 *
 * rid-545. The CI wiring of the capability-usage ratchet. `scripts/audit-capability-usage.mjs`
 * was report-only, so a command that landed with no skill reference and no triage row was
 * invisible until someone re-read the report. The ratchet is `--check`; a ratchet that no job
 * invokes is a report again, so the `test` job must run it and the baseline it reads must be
 * committed with the shape the script expects.
 *
 * WHY A NEGATIVE CONTROL. The predicate is driven over a block carrying each defect, so it
 * cannot pass by being unable to fail. The exact command is matched as a whole `run:` value, so
 * an argument that hands the script a baseline of someone's choosing is refused here.
 *
 * Dimensions: behavior and integration are covered; render is omitted because the subject is
 * workflow text, and a11y is omitted because the human-facing string IS the command asserted
 * under integration.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WORKFLOW_REL = join('.github', 'workflows', 'ci.yml');
const BASELINE_REL = join('.peaks', 'lint', 'capability-usage-baseline.json');
const JOB = 'test';
const SCRIPT = 'node scripts/audit-capability-usage.mjs';
const STEP = `${SCRIPT} --check`;
const CONTINUE_ON_ERROR = /^\s*continue-on-error\s*:/m;
const OR_TRUE = /^\s*run:[^\n]*\|\|\s*true\s*$/m;

declareDimensions(
  'tests/unit/lint/capability-usage-ratchet-wiring.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the subject is workflow and JSON text; nothing is rendered'
    },
    {
      dim: 'a11y',
      reason: 'the operator-facing string is the `run:` command itself, asserted under integration'
    }
  ]
);

/** One top-level job's block, from its key to the next top-level key; `null` when absent. */
function jobBlock(workflow: string, job: string): string | null {
  const lines = workflow.split('\n');
  const start = lines.indexOf(`  ${job}:`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}[A-Za-z0-9_-]+:$/.test(line));
  const block = (end < 0 ? rest : rest.slice(0, end)).join('\n');
  return block.trim() === '' ? null : block;
}

/** Every `run:` command in a block, trimmed. A `run: |` script block contributes its marker. */
function runCommands(block: string): string[] {
  return block
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('run:'))
    .map((line) => line.slice('run:'.length).trim());
}

/** Why this job block does not enforce the ratchet, as sentences. `[]` means it does. */
function wiringProblems(block: string): string[] {
  if (block.trim() === '') return ['the job has no steps, so the ratchet never runs'];
  const problems: string[] = [];
  const commands = runCommands(block);
  if (!commands.includes(STEP)) {
    problems.push(`the job never runs \`${STEP}\` as a whole command`);
  }
  const otherArguments = commands.filter(
    (command) => command.startsWith(SCRIPT) && command !== STEP
  );
  if (otherArguments.length > 0) {
    problems.push(
      `a step runs the ratchet with other arguments (${otherArguments.join(' | ')}), so the ` +
        'verdict reads a baseline the author chose rather than the committed one'
    );
  }
  if (CONTINUE_ON_ERROR.test(block)) {
    problems.push('the job sets continue-on-error, so its red is not a block');
  }
  if (OR_TRUE.test(block)) {
    problems.push('a step ends in `|| true`, which swallows its exit code');
  }
  return problems;
}

describe('Scenario: behavior — the predicate flags every way the step can look green', () => {
  const clean = [
    '    steps:',
    '      - name: Capability usage ratchet',
    `        run: ${STEP}`
  ].join('\n');

  it('when the block runs the check as a whole command, should report no problem', () => {
    // given: a job block that runs the ratchet exactly as CI should
    // when: the predicate is applied to it
    // then: nothing is reported, so the defect arms below are not passing vacuously
    expect(wiringProblems(clean)).toEqual([]);
  });

  it('when the block carries an injected defect, should report each one', () => {
    // given: blocks missing the step, narrowing it with arguments, or swallowing its exit
    // when: the same predicate is applied to each
    // then: every one is reported, so a defeated step cannot pass silently
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['never runs', '    steps:\n      - name: Other\n        run: echo hi'],
      ['other arguments', `${clean}\n        run: ${SCRIPT} --check --baseline /tmp/forged.json`],
      ['continue-on-error', `${clean}\n    continue-on-error: true`],
      ['|| true', `${clean}\n        run: ${STEP} || true`]
    ];
    for (const [needle, block] of cases) {
      const problems = wiringProblems(block);
      expect(problems.length, `no problem reported for ${needle}:\n${block}`).toBeGreaterThan(0);
      expect(problems.join(' ')).toContain(needle);
    }
  });

  it('when the block is empty, should report it rather than pass it vacuously', () => {
    // given: a job with no steps at all
    // when: the predicate is applied to it
    // then: it is reported as enforcing nothing
    expect(wiringProblems('')).toHaveLength(1);
  });
});

describe('Scenario: integration — the real workflow and the committed baseline enforce it', () => {
  it('when the real ci.yml is read, should run the check in the test job', () => {
    // given: the workflow this repository runs
    // when: the test job is sliced out and judged
    // then: it runs `--check` as a whole command and can fail
    const workflow = readFileSync(join(REPO_ROOT, WORKFLOW_REL), 'utf8');
    expect(workflow.length, 'ci.yml read as empty').toBeGreaterThan(1000);
    const block = jobBlock(workflow, JOB);
    expect(block, 'the `test` job is absent from ci.yml').not.toBeNull();
    const problems = wiringProblems(block ?? '');
    expect(
      problems,
      `the ${JOB} job does not enforce the ratchet:\n${problems.join('\n')}`
    ).toEqual([]);
  });

  it('when a workflow has no test job, should find nothing rather than skip', () => {
    // given: a workflow without the job
    // when: the job is sliced out
    // then: nothing is found — a rename is a red arm, not a silent skip
    expect(jobBlock('jobs:\n  other:\n    runs-on: ubuntu-latest\n', JOB)).toBeNull();
  });

  it('when the baseline is read, should carry version 1 and a non-empty sorted set', () => {
    // given: the baseline artifact CI compares against
    // when: it is read off disk
    // then: its shape is what `--check` consumes — version 1, a non-empty, sorted array
    const document = JSON.parse(readFileSync(join(REPO_ROOT, BASELINE_REL), 'utf8')) as {
      version: number;
      unreferenced: string[];
    };
    expect(document.version).toBe(1);
    expect(document.unreferenced.length).toBeGreaterThan(0);
    expect(document.unreferenced).toEqual([...document.unreferenced].sort());
  });
});
