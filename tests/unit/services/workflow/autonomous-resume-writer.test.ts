// tests/unit/services/workflow/autonomous-resume-writer.test.ts
//
// Coverage for writeAutonomousResumeArtifacts: dry-run vs apply, the six
// rendered artifacts and their session-scoped paths, custom vs default clock,
// goal trimming and blank rejection, unsafe session id refusal, and the
// existing-file precondition.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { writeAutonomousResumeArtifacts } from '../../../../src/services/workflow/autonomous-resume-writer.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions('tests/unit/services/workflow/autonomous-resume-writer.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = 'sess-writer-1';
const FIXED_CLOCK = '2026-12-23T01:02:03.000Z';
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resume-writer-'));
  roots.push(root);
  return root;
}

function fileContent(
  files: ReadonlyArray<{ readonly path: string; readonly content: string }>,
  ...segments: string[]
): string {
  const suffix = join(...segments);
  const match = files.find((file) => file.path.endsWith(suffix));
  if (match === undefined) throw new Error(`missing artifact ending in ${suffix}`);
  return match.content;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('render — dry-run artifact bundle', () => {
  it('when apply is omitted, should return six rendered artifacts without writing them', async () => {
    // given: a temp project root, a padded goal, and a fixed clock
    // when: writeAutonomousResumeArtifacts runs without apply
    // then: applied is false, all six paths live under the session dir, and nothing is written
    const root = makeRoot();
    const scope = getSessionDir(root, SID);
    const result = await writeAutonomousResumeArtifacts({
      sessionId: SID,
      goal: '  Ship the resume writer  ',
      artifactWorkspacePath: root,
      clock: () => FIXED_CLOCK
    });

    expect(result.applied).toBe(false);
    expect(result.files.map((file) => file.path)).toEqual([
      join(scope, 'prd', 'autonomous-goal-package.json'),
      join(scope, 'rd', 'swarm', 'autonomous-rd-plan.json'),
      join(scope, 'rd', 'swarm', 'checkpoints', 'checkpoint-1.json'),
      join(scope, 'rd', 'swarm', 'evidence', 'unit-tests.md'),
      join(scope, 'rd', 'swarm', 'evidence', 'validation-report.md'),
      join(scope, 'rd', 'swarm', 'resume-instructions.md')
    ]);
    expect(existsSync(scope)).toBe(false);

    const goalPackage = JSON.parse(
      fileContent(result.files, 'autonomous-goal-package.json')
    ) as Record<string, unknown>;
    expect(goalPackage).toMatchObject({
      sessionId: SID,
      artifactType: 'goal-package',
      status: 'ready',
      goal: 'Ship the resume writer'
    });
    expect(goalPackage.doneCondition).toContain(SID);
    expect(goalPackage.resumeCondition).toContain(SID);
    expect(goalPackage.acceptanceCriteria).toHaveLength(4);

    const rdPlan = JSON.parse(fileContent(result.files, 'autonomous-rd-plan.json')) as Record<
      string,
      unknown
    >;
    expect(rdPlan).toMatchObject({
      sessionId: SID,
      artifactType: 'rd-plan',
      status: 'ready',
      workerQueueStatus: 'ready',
      taskCount: 1,
      reducerRequired: true
    });

    const checkpoint = JSON.parse(
      fileContent(result.files, 'checkpoints', 'checkpoint-1.json')
    ) as Record<string, unknown>;
    expect(checkpoint).toMatchObject({
      sessionId: SID,
      artifactType: 'checkpoint',
      status: 'ready',
      checkpointId: 'checkpoint-1',
      createdAt: FIXED_CLOCK,
      workerQueueState: {},
      validationRefs: ['unit-tests.md']
    });

    const report = fileContent(result.files, 'validation-report.md');
    expect(report).toContain(`sessionId: ${SID}`);
    expect(report).toContain('artifactType: validation-report');
    expect(report).toContain('status: passed');
    expect(report).toContain('Result: passed');
    expect(report).toContain('- unit-tests.md');

    const evidence = fileContent(result.files, 'evidence', 'unit-tests.md');
    expect(evidence).toContain(`# unit-tests evidence for ${SID}`);
    expect(evidence).toContain('Replace this stub');

    const instructions = fileContent(result.files, 'resume-instructions.md');
    expect(instructions).toContain(`sessionId: ${SID}`);
    expect(instructions).toContain('Resume steps:');
    expect(instructions).toContain('Preconditions:');
    expect(instructions).toContain('Blocked actions:');
    expect(instructions).toContain('Next actions:');
    expect(instructions).toContain(`--change-id ${SID}`);
  });

  it('when apply is explicitly false, should still return the dry-run bundle without writing', async () => {
    // given: a temp project root and apply set to false
    // when: writeAutonomousResumeArtifacts runs
    // then: applied is false and the session directory is never created
    const root = makeRoot();
    const result = await writeAutonomousResumeArtifacts({
      sessionId: SID,
      goal: 'goal',
      artifactWorkspacePath: root,
      apply: false,
      clock: () => FIXED_CLOCK
    });

    expect(result.applied).toBe(false);
    expect(result.files).toHaveLength(6);
    expect(existsSync(getSessionDir(root, SID))).toBe(false);
  });
});

describe('behavior — clock and goal validation', () => {
  it('when the clock is omitted, should stamp the checkpoint with the current ISO time', async () => {
    // given: a temp project root and no clock override
    // when: writeAutonomousResumeArtifacts runs between two timestamps
    // then: the checkpoint createdAt parses as an ISO date inside that window
    const root = makeRoot();
    const before = Date.now();
    const result = await writeAutonomousResumeArtifacts({
      sessionId: SID,
      goal: 'goal',
      artifactWorkspacePath: root
    });
    const after = Date.now();

    const checkpoint = JSON.parse(
      fileContent(result.files, 'checkpoints', 'checkpoint-1.json')
    ) as {
      createdAt: string;
    };
    const parsed = Date.parse(checkpoint.createdAt);
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed).toBeGreaterThanOrEqual(before - 1_000);
    expect(parsed).toBeLessThanOrEqual(after + 1_000);
  });

  it('when the goal is blank, should throw the non-empty goal error before writing', async () => {
    // given: empty, space-only, and tab/newline goals
    // when: writeAutonomousResumeArtifacts runs for each
    // then: every blank goal throws Goal must be non-empty and nothing is created
    for (const goal of ['', '   ', '\n\t']) {
      const root = makeRoot();
      await expect(
        writeAutonomousResumeArtifacts({
          sessionId: SID,
          goal,
          artifactWorkspacePath: root,
          apply: true
        })
      ).rejects.toThrow('Goal must be non-empty');
      expect(existsSync(getSessionDir(root, SID))).toBe(false);
    }
  });
});

describe('integration — apply and filesystem preconditions', () => {
  it('when apply is true, should write all six artifacts with the returned contents', async () => {
    // given: an empty temp project root
    // when: writeAutonomousResumeArtifacts runs with apply true
    // then: applied is true and every returned file exists with identical content
    const root = makeRoot();
    const result = await writeAutonomousResumeArtifacts({
      sessionId: SID,
      goal: 'apply the plan',
      artifactWorkspacePath: root,
      apply: true,
      clock: () => FIXED_CLOCK
    });

    expect(result.applied).toBe(true);
    expect(result.files).toHaveLength(6);
    for (const file of result.files) {
      expect(existsSync(file.path)).toBe(true);
      expect(readFileSync(file.path, 'utf8')).toBe(file.content);
    }
  });

  it('when any target artifact already exists, should refuse and leave existing content untouched', async () => {
    // given: a pre-existing goal-package file under the session directory
    // when: writeAutonomousResumeArtifacts runs with apply true
    // then: it refuses naming the existing path and writes no other artifact
    const root = makeRoot();
    const scope = getSessionDir(root, SID);
    const existingPath = join(scope, 'prd', 'autonomous-goal-package.json');
    mkdirSync(join(scope, 'prd'), { recursive: true });
    writeFileSync(existingPath, 'existing-content', 'utf8');

    await expect(
      writeAutonomousResumeArtifacts({
        sessionId: SID,
        goal: 'goal',
        artifactWorkspacePath: root,
        apply: true,
        clock: () => FIXED_CLOCK
      })
    ).rejects.toThrow(
      `Refusing to write: ${existingPath} already exists. Remove it before re-running peaks autonomous resume init --apply.`
    );
    expect(readFileSync(existingPath, 'utf8')).toBe('existing-content');
    expect(existsSync(join(scope, 'rd', 'swarm', 'autonomous-rd-plan.json'))).toBe(false);
  });
});

describe('a11y — refusal messages', () => {
  it('when the session id is unsafe, should refuse with a clear message before checking the goal', async () => {
    // given: path-traversal, absolute, backslash, drive, empty and dot session ids with an empty goal
    // when: writeAutonomousResumeArtifacts runs for each
    // then: each throws the unsafe-session refusal rather than the goal error
    const root = makeRoot();
    const unsafeIds = ['../escape', '/abs/session', 'a\\b', 'C:sess', '', '.', '..'];

    for (const sessionId of unsafeIds) {
      await expect(
        writeAutonomousResumeArtifacts({
          sessionId,
          goal: '',
          artifactWorkspacePath: root,
          apply: true
        })
      ).rejects.toThrow(new RegExp(`Refusing to write: session id .* is unsafe`));
    }

    await expect(
      writeAutonomousResumeArtifacts({
        sessionId: '../escape',
        goal: 'goal',
        artifactWorkspacePath: root
      })
    ).rejects.toThrow(
      "Refusing to write: session id '../escape' is unsafe (path-traversal, absolute, or otherwise malformed)."
    );
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});
