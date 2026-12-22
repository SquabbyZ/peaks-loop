// tests/unit/cli/commands/user-touchpoint-commands.test.ts
//
// Top-level G4 commands: `gate-classify`, `user-touchpoints` and
// `commit-boundary-actions`. Covers known/unknown classifications, all three
// userShouldReview hint branches, counts, commit-boundary actions and both
// JSON and text output modes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

type OverrideClassification = {
  step: string;
  kind: 'business' | 'tech' | 'mode-selection' | 'commit-boundary' | 'commit-floor';
  description: string;
  fullAutoCanProceed: boolean;
  userShouldReview: 'always' | 'business-only' | 'never';
};

const control = vi.hoisted(() => ({
  classifyOverride: null as OverrideClassification | null
}));

vi.mock('../../../../src/services/code/user-touchpoint-classifier.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/code/user-touchpoint-classifier.js')
    >();
  return {
    ...actual,
    classifyGate: (step: string) => control.classifyOverride ?? actual.classifyGate(step)
  };
});

import { registerUserTouchpointCommands } from '../../../../src/cli/commands/user-touchpoint-commands.js';

declareDimensions('tests/unit/cli/commands/user-touchpoint-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.classifyOverride = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runTouch(args: readonly string[]): Promise<{
  captured: CapturedIo;
  envelope: Envelope | null;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerUserTouchpointCommands(program, io);
  await program.parseAsync(args, { from: 'user' });
  let envelope: Envelope | null = null;
  try {
    envelope = JSON.parse(captured.text()) as Envelope;
  } catch {
    envelope = null;
  }
  return {
    captured,
    envelope,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) gate-classify', () => {
  it('when a step is always reviewed by the user, should return the always hint', async () => {
    // given: the known step-1-mode-select gate
    // when: gate-classify runs with --json
    // then: the classification is returned with the always-review hint
    const { envelope } = await runTouch([
      'gate-classify',
      '--step',
      'step-1-mode-select',
      '--json'
    ]);
    const data = envelope?.data as { classification: Record<string, unknown> };
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('code.gate-classify');
    expect(data.classification).toMatchObject({
      step: 'step-1-mode-select',
      kind: 'mode-selection',
      userShouldReview: 'always'
    });
    expect(envelope?.nextActions).toEqual(['User must review this gate in all modes.']);
  });

  it('when a step is auto-decided by AI, should return the auto-decide hint', async () => {
    // given: the known tech gate step-2.5-session-title
    // when: gate-classify runs with --json
    // then: the classification is auto-decided with the never-review hint
    const { envelope } = await runTouch([
      'gate-classify',
      '--step',
      'step-2.5-session-title',
      '--json'
    ]);
    const data = envelope?.data as { classification: Record<string, unknown> };
    expect(data.classification).toMatchObject({
      step: 'step-2.5-session-title',
      kind: 'tech',
      fullAutoCanProceed: true,
      userShouldReview: 'never'
    });
    expect(envelope?.nextActions).toEqual([
      'AI auto-decides this gate in full-auto. User does not need to review.'
    ]);
  });

  it('when a classification is business-only, should return the business-only hint', async () => {
    // given: a classifier result whose userShouldReview is business-only
    // when: gate-classify runs with --json
    // then: the business-only hint sentence is emitted
    control.classifyOverride = {
      step: 'custom-business-gate',
      kind: 'business',
      description: 'custom',
      fullAutoCanProceed: false,
      userShouldReview: 'business-only'
    };
    const { envelope } = await runTouch([
      'gate-classify',
      '--step',
      'custom-business-gate',
      '--json'
    ]);
    expect(envelope?.ok).toBe(true);
    expect(envelope?.nextActions).toEqual([
      'User reviews this gate only when it surfaces a business decision.'
    ]);
  });

  it('when the step is unknown, should fail with UNKNOWN_STEP and list the known commands', async () => {
    // given: an unknown step id
    // when: gate-classify runs with --json
    // then: UNKNOWN_STEP is reported and no classification is present
    const { envelope, exitCode } = await runTouch([
      'gate-classify',
      '--step',
      'not-a-step',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.gate-classify',
      code: 'UNKNOWN_STEP',
      message: 'unknown step "not-a-step"'
    });
    expect(envelope?.nextActions).toEqual([
      'Run `peaks code user-touchpoints` to list all known steps.'
    ]);
    expect(envelope?.data).toEqual({});
  });
});

describe('(render) user-touchpoints and commit-boundary-actions', () => {
  it('when user-touchpoints runs as JSON, should report both gate groups and counts', async () => {
    // given: the real gate classification table
    // when: user-touchpoints runs with --json
    // then: the data splits must-review and auto-decided gates with matching counts
    const { envelope } = await runTouch(['user-touchpoints', '--json']);
    const data = envelope?.data as {
      userMustReview: Array<Record<string, unknown>>;
      aiAutoDecides: Array<Record<string, unknown>>;
      counts: { userMustReview: number; aiAutoDecides: number };
    };
    expect(envelope?.ok).toBe(true);
    expect(data.userMustReview.length).toBeGreaterThan(0);
    expect(data.aiAutoDecides.length).toBeGreaterThan(0);
    expect(data.userMustReview.every((gate) => gate['userShouldReview'] !== 'never')).toBe(true);
    expect(data.aiAutoDecides.every((gate) => gate['fullAutoCanProceed'] === true)).toBe(true);
    expect(data.counts).toEqual({
      userMustReview: data.userMustReview.length,
      aiAutoDecides: data.aiAutoDecides.length
    });
    expect(envelope?.nextActions[0]).toContain('User reviews');
  });

  it('when commit-boundary-actions runs as JSON, should list the five hard-floor actions', async () => {
    // given: the registered commit-boundary-actions command
    // when: it runs with --json
    // then: five actions are returned, including git-push and npm-publish
    const { envelope } = await runTouch(['commit-boundary-actions', '--json']);
    const data = envelope?.data as { actions: Array<{ id: string }> };
    expect(envelope?.ok).toBe(true);
    expect(envelope?.command).toBe('code.commit-boundary-actions');
    expect(data.actions).toHaveLength(5);
    expect(data.actions.map((action) => action.id)).toContain('git-push');
    expect(data.actions.map((action) => action.id)).toContain('npm-publish');
    expect(envelope?.nextActions).toEqual([
      'Even in full-auto, the user must explicitly confirm these actions.'
    ]);
  });

  it('when --json is omitted, should print plain data and next-action lines for all three commands', async () => {
    // given: JSON mode disabled for each top-level G4 command
    // when: gate-classify, user-touchpoints and commit-boundary-actions run
    // then: each stdout begins with the data object followed by a next line
    const classify = await runTouch(['gate-classify', '--step', 'step-2.5-session-title']);
    expect(JSON.parse(classify.captured.stdout[0] ?? '{}')).toMatchObject({
      classification: { step: 'step-2.5-session-title' }
    });
    expect(classify.captured.stdout[1]).toContain('next: AI auto-decides');

    const touchpoints = await runTouch(['user-touchpoints']);
    const touchData = JSON.parse(touchpoints.captured.stdout[0] ?? '{}') as {
      counts: { userMustReview: number };
    };
    expect(touchData.counts.userMustReview).toBeGreaterThan(0);
    expect(touchpoints.captured.stdout[1]).toContain('next: User reviews');

    const boundary = await runTouch(['commit-boundary-actions']);
    expect(JSON.parse(boundary.captured.stdout[0] ?? '{}')).toHaveProperty('actions');
    expect(boundary.captured.stdout[1]).toContain('next: Even in full-auto');
  });
});

describe('(integration) command registration', () => {
  it('when the G4 commands are registered, should expose three top-level commands', () => {
    // given: a fresh Commander program
    // when: registerUserTouchpointCommands runs
    // then: exactly the three documented top-level commands are attached
    const program = new Command();
    const { io } = makeCapturedIo();
    registerUserTouchpointCommands(program, io);
    expect(program.commands.map((command) => command.name())).toEqual([
      'gate-classify',
      'user-touchpoints',
      'commit-boundary-actions'
    ]);
  });
});

describe('(a11y) failure text rendering', () => {
  it('when gate-classify gets an unknown step without --json, should write to stderr and exit 1', async () => {
    // given: an unknown step id and no --json flag
    // when: gate-classify runs
    // then: stdout is empty, stderr names UNKNOWN_STEP and the exit code is 1
    const { captured, exitCode } = await runTouch(['gate-classify', '--step', 'bogus-step']);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('UNKNOWN_STEP: unknown step "bogus-step"');
    expect(captured.stderrText()).toContain(
      '- Run `peaks code user-touchpoints` to list all known steps.'
    );
  });
});
