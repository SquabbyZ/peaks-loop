// tests/unit/cli/commands/workflow-swarm-commands.test.ts
//
// Branch coverage for `registerWorkflowSwarmCommands`: swarm plan / swarm-plan
// wiring, the dispatch / verify / loop placeholders, and the `recommend`
// facade with explicit, configured and default language resolution. Sibling
// registrars and the planning action are mocked seams.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-swarm-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  runSwarmPlan: vi.fn(),
  readConfig: vi.fn(),
  registerAutonomous: vi.fn(),
  registerLifecycle: vi.fn()
}));

vi.mock('../../../../src/cli/commands/workflow-swarm-actions.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/workflow-swarm-actions.js')>();
  return { ...actual, runSwarmPlan: control.runSwarmPlan };
});

vi.mock('../../../../src/cli/commands/autonomous-swarm-commands.js', () => ({
  registerAutonomousSwarmCommands: (...args: unknown[]) => control.registerAutonomous(...args)
}));

vi.mock('../../../../src/cli/commands/workflow-lifecycle-commands.js', () => ({
  registerWorkflowLifecycleCommand: (...args: unknown[]) => control.registerLifecycle(...args)
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return { ...actual, readConfig: (...args: unknown[]) => control.readConfig(...args) };
});

import { registerWorkflowSwarmCommands } from '../../../../src/cli/commands/workflow-swarm-commands.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: string | number | null | undefined;

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

async function runCli(
  argv: readonly string[],
  register?: (program: Command, io: { stdout(s: string): void; stderr(s: string): void }) => void
): Promise<{
  captured: CapturedIo;
  exitCode: string | number | null | undefined;
  program: Command;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  if (register !== undefined) register(program, io);
  else registerWorkflowSwarmCommands(program, io);
  process.exitCode = 0;
  await program.parseAsync([...argv], { from: 'user' });
  return { captured, exitCode: process.exitCode, program };
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.runSwarmPlan.mockReset();
  control.runSwarmPlan.mockResolvedValue(undefined);
  control.readConfig.mockReset();
  control.readConfig.mockReturnValue({});
  control.registerAutonomous.mockReset();
  control.registerLifecycle.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(integration) registration and swarm plan wiring', () => {
  it('when registerWorkflowSwarmCommands runs, should register both sibling command groups', () => {
    // given: a fresh program and io capture
    // when: registerWorkflowSwarmCommands is called directly
    // then: the top-level commands exist and both sibling registrars receive the program and io
    const { io } = makeCapturedIo();
    const program = new Command();
    registerWorkflowSwarmCommands(program, io);

    const names = program.commands.map((command) => command.name());
    expect(names).toEqual(expect.arrayContaining(['swarm', 'swarm-plan', 'recommend']));
    expect(control.registerAutonomous).toHaveBeenCalledTimes(1);
    expect(control.registerLifecycle).toHaveBeenCalledTimes(1);
    expect(control.registerAutonomous.mock.calls[0]?.[0]).toBe(program);
    expect(control.registerAutonomous.mock.calls[0]?.[1]).toBe(io);
  });

  it('when `swarm plan` is parsed, should forward its options to runSwarmPlan', async () => {
    // given: the swarm command tree with a mocked planning action
    // when: swarm plan runs with skill, goal and json
    // then: runSwarmPlan receives the parsed options
    await runCli(['swarm', 'plan', '--skill', 'rd', '--goal', 'ship it', '--json']);

    expect(control.runSwarmPlan).toHaveBeenCalledTimes(1);
    expect(control.runSwarmPlan.mock.calls[0]?.[1]).toMatchObject({
      skill: 'rd',
      goal: 'ship it',
      maxWorkers: '40',
      dryRun: true,
      json: true
    });
  });

  it('when `swarm-plan` is parsed, should also forward to runSwarmPlan without a skill option', async () => {
    // given: the top-level swarm-plan alias
    // when: swarm-plan runs with a goal
    // then: runSwarmPlan is called with the goal and no skill key
    await runCli(['swarm-plan', '--goal', 'alias goal', '--json']);

    const options = control.runSwarmPlan.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(options['goal']).toBe('alias goal');
    expect(options['skill']).toBeUndefined();
  });
});

describe('(behavior) placeholder subcommands', () => {
  it('when swarm dispatch omits --speculative, should return the placeholder envelope with the acknowledgement hint', async () => {
    // given: a dispatch invocation without the speculative flag
    // when: swarm dispatch runs in JSON mode
    // then: speculative is false and the hint asks for --speculative
    const { captured, exitCode } = await runCli([
      'swarm',
      'dispatch',
      '--project',
      '/proj',
      '--json'
    ]);

    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'swarm.dispatch',
      data: { project: '/proj', speculative: false, status: 'placeholder' },
      nextActions: ['Pass --speculative to acknowledge speculative mode (no-op for now).']
    });
    expect(exitCode).toBe(0);
  });

  it('when swarm dispatch passes --speculative, should acknowledge speculative mode', async () => {
    // given: a dispatch invocation with the speculative flag
    // when: swarm dispatch runs in JSON mode
    // then: speculative is true and the hint points at sub-agent dispatch
    const { captured } = await runCli([
      'swarm',
      'dispatch',
      '--project',
      '/proj',
      '--speculative',
      '--json'
    ]);

    expect(envelopeOf(captured)).toMatchObject({
      data: { speculative: true, status: 'placeholder' },
      nextActions: [
        'Speculative mode acknowledged; for now use peaks sub-agent dispatch for parallel sub-tasks.'
      ]
    });
  });

  it('when swarm verify receives a positive skeptic count, should record that many passing iterations', async () => {
    // given: a verify invocation with three skeptics
    // when: swarm verify runs in JSON mode
    // then: three history entries are recorded with 1/3, 2/3, 3/3 details
    const { captured } = await runCli([
      'swarm',
      'verify',
      '--project',
      '/proj',
      '--skeptics',
      '3',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    const data = envelope.data as unknown as {
      iterations: number;
      history: Array<{ iteration: number; ok: boolean; detail: string }>;
    };
    expect(data.iterations).toBe(3);
    expect(data.history).toHaveLength(3);
    expect(data.history[0]).toEqual({
      iteration: 1,
      ok: true,
      detail: 'iter 1/3: re-scan invoked; future slice will run adversarial here'
    });
    expect(data.history[2]?.detail).toBe(
      'iter 3/3: re-scan invoked; future slice will run adversarial here'
    );
    expect(envelope.nextActions[0]).toContain('3 skeptic iteration(s) recorded');
  });

  it('when swarm verify receives zero skeptics, should fall back to one iteration', async () => {
    // given: a verify invocation with --skeptics 0
    // when: swarm verify runs in JSON mode
    // then: iterations and history length are both 1
    const { captured } = await runCli([
      'swarm',
      'verify',
      '--project',
      '/proj',
      '--skeptics',
      '0',
      '--json'
    ]);

    const data = envelopeOf(captured).data as unknown as {
      iterations: number;
      history: unknown[];
    };
    expect(data.iterations).toBe(1);
    expect(data.history).toHaveLength(1);
  });

  it('when swarm verify receives a non-numeric skeptic count, should fall back to one iteration', async () => {
    // given: a verify invocation with --skeptics abc
    // when: swarm verify runs in JSON mode
    // then: the parsed NaN is treated as non-positive and iterations becomes 1
    const { captured } = await runCli([
      'swarm',
      'verify',
      '--project',
      '/proj',
      '--skeptics',
      'abc',
      '--json'
    ]);

    const data = envelopeOf(captured).data as unknown as { iterations: number };
    expect(data.iterations).toBe(1);
  });

  it('when swarm loop runs, should stop after the second dry iteration', async () => {
    // given: the loop placeholder with the fixed dry count
    // when: swarm loop runs in JSON mode
    // then: it records two iterations and reports status dry
    const { captured } = await runCli(['swarm', 'loop', '--project', '/proj', '--json']);

    const envelope = envelopeOf(captured);
    const data = envelope.data as unknown as {
      iterations: number;
      status: string;
      history: Array<{ iteration: number; failCount: number; status: string }>;
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('swarm.loop');
    expect(data.iterations).toBe(2);
    expect(data.status).toBe('dry');
    expect(data.history).toEqual([
      { iteration: 1, failCount: 0, status: 'dry' },
      { iteration: 2, failCount: 0, status: 'dry' }
    ]);
    expect(envelope.nextActions[0]).toBe('loop ran 2 iteration(s); status: dry');
  });
});

describe('(behavior) recommend facade language resolution', () => {
  it('when the workflow is unsupported, should reject before building a plan', async () => {
    // given: an unknown workflow name
    // when: recommend runs in JSON mode
    // then: UNSUPPORTED_RECOMMENDATION_WORKFLOW is emitted and exit code is 1
    const { captured, exitCode } = await runCli(['recommend', '--workflow', 'nope', '--json']);

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'recommend',
      code: 'UNSUPPORTED_RECOMMENDATION_WORKFLOW',
      message: 'Unsupported recommendation workflow nope',
      data: {},
      nextActions: ['Use --workflow code-refactor, product-refactor, or frontend-design']
    });
    expect(exitCode).toBe(1);
  });

  it('when an explicit language is passed, should use it and skip reading config', async () => {
    // given: config returns a different language
    // when: recommend runs with --language zh-CN
    // then: the plan presentation uses zh-CN and readConfig is not called
    control.readConfig.mockReturnValue({ language: 'fr' });
    const { captured } = await runCli([
      'recommend',
      '--workflow',
      'code-refactor',
      '--language',
      'zh-CN',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('recommend');
    const presentation = envelope.data['presentation'] as { language: string; summary: string };
    expect(presentation.language).toBe('zh-CN');
    expect(control.readConfig).not.toHaveBeenCalled();
  });

  it('when no language is passed and config names one, should use the configured language', async () => {
    // given: config declares language fr
    // when: recommend runs without --language
    // then: readConfig is consulted and the plan presentation uses fr
    control.readConfig.mockReturnValue({ language: 'fr' });
    const { captured } = await runCli(['recommend', '--workflow', 'product-refactor', '--json']);

    expect(control.readConfig).toHaveBeenCalled();
    const presentation = envelopeOf(captured).data['presentation'] as { language: string };
    expect(presentation.language).toBe('fr');
  });

  it('when no language is passed and config has none, should default to en', async () => {
    // given: config has no language field
    // when: recommend runs for frontend-design without --language
    // then: the plan presentation language falls back to en
    control.readConfig.mockReturnValue({});
    const { captured } = await runCli(['recommend', '--workflow', 'frontend-design', '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    const presentation = envelope.data['presentation'] as { language: string };
    expect(presentation.language).toBe('en');
  });
});

describe('(render) human-readable placeholder output', () => {
  it('when swarm dispatch passes --speculative without --json, should print data then the next hint', async () => {
    // given: a speculative dispatch invocation
    // when: swarm dispatch runs without --json
    // then: stdout carries the data JSON and the acknowledgement next line
    const { captured } = await runCli(['swarm', 'dispatch', '--project', '/proj', '--speculative']);

    expect(JSON.parse(captured.stdout[0] ?? '{}')).toMatchObject({
      project: '/proj',
      speculative: true,
      status: 'placeholder'
    });
    expect(captured.stdout[1]).toBe(
      'next: Speculative mode acknowledged; for now use peaks sub-agent dispatch for parallel sub-tasks.'
    );
  });
});

describe('(a11y) human-readable recommend refusal', () => {
  it('when the workflow is unsupported without --json, should explain the refusal on stderr', async () => {
    // given: an unknown workflow name
    // when: recommend runs without --json
    // then: stdout stays empty and stderr names the code and recovery options
    const { captured, exitCode } = await runCli(['recommend', '--workflow', 'nope']);

    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'UNSUPPORTED_RECOMMENDATION_WORKFLOW: Unsupported recommendation workflow nope'
    );
    expect(captured.stderr.join('\n')).toContain(
      '- Use --workflow code-refactor, product-refactor, or frontend-design'
    );
    expect(exitCode).toBe(1);
  });
});
