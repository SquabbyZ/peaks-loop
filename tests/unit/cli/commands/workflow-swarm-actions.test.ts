// tests/unit/cli/commands/workflow-swarm-actions.test.ts
//
// `peaks swarm plan` / `peaks swarm-plan` handler and option builder:
// skill/dry-run/max-workers gating, workspace/context/config wiring, error
// mapping and JSON vs text rendering.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/workflow-swarm-actions.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  planCalls: [] as unknown[],
  planResult: {} as unknown,
  planError: null as unknown,
  config: {} as Record<string, unknown>,
  sessionId: null as string | null,
  workspaceContext: {} as Record<string, unknown>,
  contextCalls: [] as unknown[],
  contextError: null as unknown
}));

vi.mock('../../../../src/services/rd/rd-service.js', () => ({
  createRdSwarmPlan: (request: unknown) => {
    control.planCalls.push(request);
    if (control.planError !== null) throw control.planError;
    return control.planResult;
  }
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return { ...actual, readConfig: () => control.config };
});

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return { ...actual, getSessionId: () => control.sessionId };
});

vi.mock('../../../../src/cli/commands/workflow-plan-helpers.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/workflow-plan-helpers.js')>();
  return {
    ...actual,
    getWorkflowWorkspaceContext: () => control.workspaceContext,
    ensureContextForRd: async (...args: unknown[]) => {
      control.contextCalls.push(args);
      if (control.contextError !== null) throw control.contextError;
    }
  };
});

import {
  addSwarmPlanOptions,
  runSwarmPlan
} from '../../../../src/cli/commands/workflow-swarm-actions.js';
import type { SwarmPlanOptions } from '../../../../src/cli/commands/workflow-plan-helpers.js';
import { ProviderNotConfiguredError } from '../../../../src/services/config/model-routing.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let savedExitCode: string | number | null | undefined;

async function runSwarm(
  options: SwarmPlanOptions
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  try {
    await runSwarmPlan(io, options);
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { captured, exitCode };
  } finally {
    process.exitCode = savedExitCode;
  }
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.planCalls.length = 0;
  control.contextCalls.length = 0;
  control.planError = null;
  control.contextError = null;
  control.planResult = { available: true, behavior: 'preview', gateStatus: {} };
  control.config = { economyMode: false, model: 'test-model', swarmMode: false };
  control.sessionId = null;
  control.workspaceContext = { projectRoot: '/wf' };
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

describe('(behavior) swarm plan gating', () => {
  it('when skill is not rd, should reject UNSUPPORTED_SWARM_SKILL before planning', async () => {
    // given: a swarm plan request with a non-rd skill
    // when: runSwarmPlan runs in JSON mode
    // then: UNSUPPORTED_SWARM_SKILL is emitted and no service is called
    const { captured, exitCode } = await runSwarm({
      skill: 'design',
      goal: 'ship',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'swarm.plan',
      code: 'UNSUPPORTED_SWARM_SKILL',
      message: 'Unsupported skill design',
      nextActions: ['Use --skill rd']
    });
    expect(control.planCalls).toHaveLength(0);
    expect(control.contextCalls).toHaveLength(0);
  });

  it('when --no-dry-run is requested, should reject UNSUPPORTED_NON_DRY_RUN', async () => {
    // given: a swarm plan request with dryRun false
    // when: runSwarmPlan runs in JSON mode
    // then: UNSUPPORTED_NON_DRY_RUN is emitted and planning is skipped
    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '4',
      dryRun: false,
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'UNSUPPORTED_NON_DRY_RUN',
      message: 'Only dry-run planning is supported',
      nextActions: ['Rerun with --dry-run or omit --no-dry-run']
    });
    expect(control.planCalls).toHaveLength(0);
  });

  it('when max-workers is invalid, should reject INVALID_MAX_WORKERS before planning', async () => {
    // given: a swarm plan request with max-workers zero
    // when: runSwarmPlan runs in JSON mode
    // then: INVALID_MAX_WORKERS is emitted and planning is skipped
    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '0',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'INVALID_MAX_WORKERS',
      message: 'max-workers must be a positive integer',
      nextActions: ['Use --max-workers with a positive integer value']
    });
    expect(control.planCalls).toHaveLength(0);
    expect(control.contextCalls).toHaveLength(0);
  });

  it('when the goal is empty, should map to INVALID_GOAL without calling the planner', async () => {
    // given: a whitespace-only goal
    // when: runSwarmPlan runs in JSON mode
    // then: INVALID_GOAL is emitted and no context or plan is built
    const { captured, exitCode } = await runSwarm({
      goal: '   ',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'INVALID_GOAL',
      message: 'Goal must be non-empty',
      nextActions: ['Use a non-empty goal']
    });
    expect(control.planCalls).toHaveLength(0);
    expect(control.contextCalls).toHaveLength(0);
  });
});

describe('(integration) swarm plan service wiring', () => {
  it('when skill is omitted, should default to rd and pass workspace and ad-hoc session', async () => {
    // given: a workspace context with a root, no session id and a false swarm mode
    // when: runSwarmPlan runs with only goal and max-workers
    // then: context and plan requests carry the resolved values with no strict flag
    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(0);
    expect(control.contextCalls).toEqual([['ship', '/wf', 'ad-hoc']]);
    expect(control.planCalls[0]).toEqual({
      skill: 'rd',
      sessionId: '',
      goal: 'ship',
      maxWorkers: 4,
      dryRun: true,
      swarmMode: false,
      executionModelId: 'test-model',
      projectRoot: '/wf'
    });
    const request = control.planCalls[0] as Record<string, unknown>;
    expect('strictStandards' in request).toBe(false);
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'swarm.plan',
      data: { available: true, behavior: 'preview' }
    });
    expect(captured.stderr).toEqual([]);
  });

  it('when strict standards and an empty workspace context are used, should fall back to cwd', async () => {
    // given: an empty workspace context, a session id and no swarmMode in config
    // when: runSwarmPlan runs with strictStandards and explicit rd skill
    // then: it falls back to cwd, defaults swarmMode true and forwards strictStandards
    control.workspaceContext = {};
    control.sessionId = 'sess-1';
    control.config = { economyMode: false, model: 'm-1' };

    const { captured, exitCode } = await runSwarm({
      skill: 'rd',
      goal: 'g',
      maxWorkers: '2',
      strictStandards: true,
      json: true
    });

    expect(exitCode).toBe(0);
    expect(control.contextCalls).toEqual([['g', process.cwd(), 'sess-1']]);
    expect(control.planCalls[0]).toEqual({
      skill: 'rd',
      sessionId: '',
      goal: 'g',
      maxWorkers: 2,
      dryRun: true,
      swarmMode: true,
      executionModelId: 'm-1',
      strictStandards: true
    });
    expect(envelopeOf(captured).ok).toBe(true);
  });

  it('when the plan reports missing standards, should print ok but exit 1', async () => {
    // given: a plan result whose gateStatus carries EPEAKS_NO_STANDARDS
    // when: runSwarmPlan runs in JSON mode
    // then: the ok envelope is still printed while process.exitCode becomes 1
    control.planResult = {
      available: true,
      gateStatus: { standardsErrorCode: 'EPEAKS_NO_STANDARDS' }
    };

    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'swarm.plan',
      data: { available: true }
    });
    expect(control.planCalls).toHaveLength(1);
  });

  it('when the planner throws a provider error, should map INVALID_PROVIDERS', async () => {
    // given: createRdSwarmPlan throws ProviderNotConfiguredError
    // when: runSwarmPlan runs in JSON mode
    // then: INVALID_PROVIDERS is emitted with the provider next action
    control.planError = new ProviderNotConfiguredError('no providers');

    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'swarm.plan',
      code: 'INVALID_PROVIDERS',
      message: 'no providers',
      nextActions: ['Configure provider model: peaks config provider <id> set --model <id>']
    });
    expect(control.planCalls).toHaveLength(1);
  });

  it('when the planner throws an unexpected error, should map INTERNAL_ERROR', async () => {
    // given: createRdSwarmPlan throws a generic Error
    // when: runSwarmPlan runs in JSON mode
    // then: INTERNAL_ERROR is emitted with the trace next action
    control.planError = new Error('planner exploded');

    const { captured, exitCode } = await runSwarm({
      goal: 'ship',
      maxWorkers: '4',
      json: true
    });

    expect(exitCode).toBe(1);
    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      code: 'INTERNAL_ERROR',
      message: 'planner exploded',
      nextActions: ['See errorId for trace']
    });
  });

  it('when includeSkill is true, addSwarmPlanOptions should require --skill and defaults', () => {
    // given: a Command configured with includeSkill true
    // when: all flags are parsed
    // then: --skill is registered and max-workers / dry-run defaults apply
    const command = addSwarmPlanOptions(new Command('plan'), true);
    command.parse(['--goal', 'ship', '--skill', 'rd', '--strict-standards', '--json'], {
      from: 'user'
    });

    expect(command.description()).toBe('Plan an RD swarm dry-run graph');
    expect(command.options.some((option) => option.long === '--skill')).toBe(true);
    expect(command.opts()).toMatchObject({
      goal: 'ship',
      skill: 'rd',
      maxWorkers: '40',
      dryRun: true,
      strictStandards: true,
      json: true
    });
  });

  it('when includeSkill is false, addSwarmPlanOptions should omit --skill and allow --no-dry-run', () => {
    // given: a Command configured with includeSkill false
    // when: --goal and --no-dry-run are parsed
    // then: no --skill option exists and dryRun becomes false
    const command = addSwarmPlanOptions(new Command('swarm-plan'), false);
    command.parse(['--goal', 'ship', '--no-dry-run'], { from: 'user' });

    expect(command.options.some((option) => option.long === '--skill')).toBe(false);
    expect(command.opts()).toMatchObject({
      goal: 'ship',
      maxWorkers: '40',
      dryRun: false
    });
  });
});

describe('(render) human-readable swarm plan output', () => {
  it('when swarm plan succeeds without --json, should print only the plan data JSON', async () => {
    // given: a preview plan result
    // when: runSwarmPlan runs without the json flag
    // then: stdout carries the plan data and stderr stays empty
    const { captured, exitCode } = await runSwarm({ goal: 'ship', maxWorkers: '4' });

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"available": true');
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) human-readable swarm plan failures', () => {
  it('when a swarm skill is unsupported without --json, should print the code on stderr', async () => {
    // given: an unsupported skill and no JSON flag
    // when: runSwarmPlan runs
    // then: stderr names the code and hint while stdout stays empty
    const { captured, exitCode } = await runSwarm({
      skill: 'design',
      goal: 'g',
      maxWorkers: '4'
    });

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('UNSUPPORTED_SWARM_SKILL: Unsupported skill design');
    expect(captured.stderrText()).toContain('- Use --skill rd');
  });
});
