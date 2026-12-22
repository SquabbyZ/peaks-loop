// tests/unit/cli/commands/workflow-route-actions.test.ts
//
// `peaks workflow route` and `peaks workflow autonomous`: shared dry-run,
// mode, max-workers and codeMode validation, workspace context/config merging,
// error envelopes and the workflow route option builder.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import { ProviderNotConfiguredError } from '../../../../src/services/config/model-routing.js';

declareDimensions('tests/unit/cli/commands/workflow-route-actions.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  routeCalls: [] as unknown[],
  routeResult: {} as unknown,
  routeError: null as unknown,
  autonomousCalls: [] as unknown[],
  autonomousResult: {} as unknown,
  autonomousError: null as unknown,
  config: {} as unknown,
  workflowContext: {} as Record<string, unknown>
}));

vi.mock('../../../../src/services/workflow/workflow-router-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/workflow/workflow-router-service.js')
    >();
  return {
    ...actual,
    createWorkflowRouterPlan: (request: unknown) => {
      control.routeCalls.push(request);
      if (control.routeError !== null) throw control.routeError;
      return control.routeResult;
    }
  };
});

vi.mock('../../../../src/services/workflow/workflow-autonomous-service.js', () => ({
  createAutonomousWorkflowPlan: (request: unknown) => {
    control.autonomousCalls.push(request);
    if (control.autonomousError !== null) throw control.autonomousError;
    return control.autonomousResult;
  }
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    readConfig: () => control.config
  };
});

vi.mock('../../../../src/cli/commands/workflow-plan-helpers.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/workflow-plan-helpers.js')>();
  return {
    ...actual,
    getCurrentWorkspaceContext: () => ({}),
    getWorkflowWorkspaceContext: () => control.workflowContext
  };
});

import {
  addWorkflowRouteOptions,
  runAutonomousWorkflow,
  runWorkflowRoute
} from '../../../../src/cli/commands/workflow-tech-actions.js';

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

function runHandler(call: (io: ProgramIO) => void): {
  captured: CapturedIo;
  exitCode: number;
} {
  const { io, captured } = makeCapturedIo();
  process.exitCode = 0;
  try {
    call(io);
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { captured, exitCode };
  } finally {
    process.exitCode = savedExitCode;
  }
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.routeCalls.length = 0;
  control.autonomousCalls.length = 0;
  control.routeError = null;
  control.autonomousError = null;
  control.routeResult = { sessionId: '', goal: 'ship', mode: 'code', steps: [] };
  control.autonomousResult = { available: false, behavior: 'preview' };
  control.config = { economyMode: true };
  control.workflowContext = {};
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('behavior — workflow route', () => {
  it('when workflow route gets an unsupported mode, should reject before planning', () => {
    // given: an unknown workflow mode
    // when: runWorkflowRoute is invoked as JSON
    // then: UNSUPPORTED_WORKFLOW_MODE is emitted and no plan is created
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'bogus', goal: 'ship', maxWorkers: '4', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.route',
      code: 'UNSUPPORTED_WORKFLOW_MODE',
      message: 'Unsupported workflow mode bogus',
      nextActions: ['Use --mode code or --mode team']
    });
    expect(control.routeCalls).toHaveLength(0);
  });

  it('when max-workers is zero, should reject with INVALID_MAX_WORKERS', () => {
    // given: a valid mode with a non-positive max-workers value
    // when: runWorkflowRoute is invoked as JSON
    // then: INVALID_MAX_WORKERS is emitted and no plan is created
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'code', goal: 'ship', maxWorkers: '0', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.route',
      code: 'INVALID_MAX_WORKERS',
      message: 'max-workers must be a positive integer'
    });
    expect(control.routeCalls).toHaveLength(0);
  });

  it('when --code-mode is paired with team mode, should reject with CODE_MODE_REQUIRES_CODE_WORKFLOW', () => {
    // given: team mode with a codeMode set
    // when: runWorkflowRoute is invoked as JSON
    // then: the shared parser emits CODE_MODE_REQUIRES_CODE_WORKFLOW and skips the plan
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, {
        mode: 'team',
        goal: 'ship',
        codeMode: 'guided',
        maxWorkers: '4',
        json: true
      })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.route',
      code: 'CODE_MODE_REQUIRES_CODE_WORKFLOW',
      message: '--code-mode can only be used with --mode code'
    });
    expect(control.routeCalls).toHaveLength(0);
  });

  it('when workflow route succeeds with codeMode and workspace context, should pass all options', () => {
    // given: a config value, workspace context and route plan stub
    // when: runWorkflowRoute is invoked with mode code and guided codeMode
    // then: the plan request includes parsed maxWorkers, codeMode, config and context
    control.config = { economyMode: false };
    control.workflowContext = { projectRoot: '/wf' };
    control.routeResult = { sessionId: '', goal: 'ship it', mode: 'code' };
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, {
        mode: 'code',
        goal: 'ship it',
        codeMode: 'guided',
        maxWorkers: '7',
        json: true
      })
    );

    expect(exitCode).toBe(0);
    expect(control.routeCalls[0]).toEqual({
      sessionId: '',
      goal: 'ship it',
      mode: 'code',
      codeMode: 'guided',
      maxWorkers: 7,
      dryRun: true,
      config: { economyMode: false },
      projectRoot: '/wf'
    });
    expect(parseEnvelope(captured)).toMatchObject({
      ok: true,
      command: 'workflow.route',
      data: { sessionId: '', goal: 'ship it', mode: 'code' }
    });
  });

  it('when workflow route runs in team mode without codeMode, should omit the codeMode key', () => {
    // given: team mode with no codeMode option
    // when: runWorkflowRoute is invoked as JSON
    // then: the plan request has no codeMode property
    const { exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'team', goal: 'ship', maxWorkers: '40', json: true })
    );

    expect(exitCode).toBe(0);
    const request = control.routeCalls[0] as Record<string, unknown>;
    expect('codeMode' in request).toBe(false);
    expect(request).toMatchObject({ mode: 'team', goal: 'ship', maxWorkers: 40 });
  });

  it('when workflow route gets an empty goal, should map to INVALID_GOAL', () => {
    // given: a whitespace-only goal and a valid mode
    // when: runWorkflowRoute is invoked as JSON
    // then: INVALID_GOAL is emitted and no plan is created
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'code', goal: '   ', maxWorkers: '4', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.route',
      code: 'INVALID_GOAL',
      message: 'Goal must be non-empty'
    });
    expect(control.routeCalls).toHaveLength(0);
  });

  it('when the route planner throws a provider error, should map to INVALID_PROVIDERS', () => {
    // given: createWorkflowRouterPlan throws ProviderNotConfiguredError
    // when: runWorkflowRoute is invoked as JSON
    // then: INVALID_PROVIDERS is emitted with exit 1
    control.routeError = new ProviderNotConfiguredError('no providers');
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'code', goal: 'ship', maxWorkers: '4', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.route',
      code: 'INVALID_PROVIDERS',
      message: 'no providers'
    });
    expect(control.routeCalls).toHaveLength(1);
  });
});

describe('behavior — workflow autonomous', () => {
  it('when autonomous workflow is asked for a non-dry-run, should reject', () => {
    // given: dryRun false for autonomous workflow
    // when: runAutonomousWorkflow is invoked as JSON
    // then: UNSUPPORTED_NON_DRY_RUN is emitted and no plan is created
    const { captured, exitCode } = runHandler((io) =>
      runAutonomousWorkflow(io, {
        mode: 'code',
        goal: 'ship',
        maxWorkers: '4',
        dryRun: false,
        json: true
      })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.autonomous',
      code: 'UNSUPPORTED_NON_DRY_RUN'
    });
    expect(control.autonomousCalls).toHaveLength(0);
  });

  it('when autonomous workflow succeeds with codeMode, should pass config and context', () => {
    // given: config and workspace context with a code-mode request
    // when: runAutonomousWorkflow is invoked as JSON
    // then: the request includes codeMode, config and workspace context
    control.config = { swarmMode: true };
    control.workflowContext = { projectRoot: '/auto' };
    control.autonomousResult = { available: true, behavior: 'ready' };
    const { captured, exitCode } = runHandler((io) =>
      runAutonomousWorkflow(io, {
        mode: 'code',
        goal: 'ship',
        codeMode: 'full-auto',
        maxWorkers: '5',
        json: true
      })
    );

    expect(exitCode).toBe(0);
    expect(control.autonomousCalls[0]).toEqual({
      sessionId: '',
      goal: 'ship',
      mode: 'code',
      codeMode: 'full-auto',
      maxWorkers: 5,
      dryRun: true,
      config: { swarmMode: true },
      projectRoot: '/auto'
    });
    expect(parseEnvelope(captured)).toMatchObject({
      ok: true,
      command: 'workflow.autonomous',
      data: { available: true, behavior: 'ready' }
    });
  });

  it('when autonomous workflow runs in team mode without codeMode, should omit the codeMode key', () => {
    // given: team mode and no codeMode
    // when: runAutonomousWorkflow is invoked as JSON
    // then: the request has no codeMode property
    const { exitCode } = runHandler((io) =>
      runAutonomousWorkflow(io, { mode: 'team', goal: 'ship', maxWorkers: '40', json: true })
    );

    expect(exitCode).toBe(0);
    const request = control.autonomousCalls[0] as Record<string, unknown>;
    expect('codeMode' in request).toBe(false);
    expect(request).toMatchObject({ mode: 'team', goal: 'ship', maxWorkers: 40 });
  });

  it('when autonomous workflow gets an empty goal, should map to INVALID_GOAL', () => {
    // given: a whitespace-only goal
    // when: runAutonomousWorkflow is invoked as JSON
    // then: INVALID_GOAL is emitted and no plan is created
    const { captured, exitCode } = runHandler((io) =>
      runAutonomousWorkflow(io, { mode: 'code', goal: ' ', maxWorkers: '4', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.autonomous',
      code: 'INVALID_GOAL',
      message: 'Goal must be non-empty'
    });
    expect(control.autonomousCalls).toHaveLength(0);
  });

  it('when the autonomous planner throws an unexpected error, should map to INTERNAL_ERROR', () => {
    // given: createAutonomousWorkflowPlan throws a generic error
    // when: runAutonomousWorkflow is invoked as JSON
    // then: INTERNAL_ERROR is emitted with exit 1
    control.autonomousError = new Error('auto exploded');
    const { captured, exitCode } = runHandler((io) =>
      runAutonomousWorkflow(io, { mode: 'code', goal: 'ship', maxWorkers: '4', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'workflow.autonomous',
      code: 'INTERNAL_ERROR',
      message: 'auto exploded'
    });
    expect(control.autonomousCalls).toHaveLength(1);
  });
});

describe('integration — workflow route option builder', () => {
  it('when the workflow route builder parses flags, should apply the description and defaults', () => {
    // given: two commands built by addWorkflowRouteOptions
    // when: one parses all flags and another omits max-workers and dry-run
    // then: max-workers defaults to 40 and --no-dry-run negates the dry-run default
    const full = addWorkflowRouteOptions(new Command('route'), 'Route a workflow');
    full.parse(
      ['--mode', 'code', '--goal', 'ship', '--code-mode', 'guided', '--max-workers', '8', '--json'],
      { from: 'user' }
    );
    expect(full.description()).toBe('Route a workflow');
    expect(full.opts()).toMatchObject({
      mode: 'code',
      goal: 'ship',
      codeMode: 'guided',
      maxWorkers: '8',
      dryRun: true,
      json: true
    });

    const minimal = addWorkflowRouteOptions(new Command('autonomous'), 'Autonomous workflow');
    minimal.parse(['--mode', 'team', '--goal', 'ship', '--no-dry-run'], { from: 'user' });
    expect(minimal.opts()).toMatchObject({
      mode: 'team',
      goal: 'ship',
      maxWorkers: '40',
      dryRun: false
    });
  });
});

describe('render — human-readable workflow route output', () => {
  it('when workflow route succeeds without --json, should print the data JSON only', () => {
    // given: a route plan stub result
    // when: runWorkflowRoute is invoked without the json flag
    // then: stdout contains the pretty data and stderr stays empty
    control.routeResult = { sessionId: '', goal: 'ship', mode: 'team' };
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'team', goal: 'ship', maxWorkers: '4' })
    );

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"mode": "team"');
    expect(captured.stderr.join('\n')).toBe('');
  });
});

describe('a11y — human-readable workflow input errors', () => {
  it('when the mode is unsupported without --json, should print code and hint on stderr', () => {
    // given: an unknown workflow mode
    // when: runWorkflowRoute is invoked without --json
    // then: stdout stays empty and stderr carries the unsupported-mode code and hint
    const { captured, exitCode } = runHandler((io) =>
      runWorkflowRoute(io, { mode: 'bogus', goal: 'ship', maxWorkers: '4' })
    );

    expect(exitCode).toBe(1);
    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain(
      'UNSUPPORTED_WORKFLOW_MODE: Unsupported workflow mode bogus'
    );
    expect(captured.stderr.join('\n')).toContain('- Use --mode code or --mode team');
  });
});
