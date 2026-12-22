// tests/unit/cli/commands/workflow-tech-actions.test.ts
//
// `peaks tech plan` and `peaks tech status`: dry-run enforcement, swarm
// defaulting, workspace-context merging, goal/provider/internal error mapping
// and the tech option builders. Workflow route/autonomous live in the sibling
// workflow-route-actions.test.ts file.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import { ProviderNotConfiguredError } from '../../../../src/services/config/model-routing.js';

declareDimensions('tests/unit/cli/commands/workflow-tech-actions.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  techPlanCalls: [] as unknown[],
  techPlanResult: {} as unknown,
  techPlanError: null as unknown,
  techStatusCalls: [] as unknown[],
  techStatusResult: {} as unknown,
  techStatusError: null as unknown,
  currentContext: {} as Record<string, unknown>
}));

vi.mock('../../../../src/services/tech/tech-service.js', () => ({
  createTechPlan: (request: unknown) => {
    control.techPlanCalls.push(request);
    if (control.techPlanError !== null) throw control.techPlanError;
    return control.techPlanResult;
  },
  getTechStatus: (request: unknown) => {
    control.techStatusCalls.push(request);
    if (control.techStatusError !== null) throw control.techStatusError;
    return control.techStatusResult;
  }
}));

vi.mock('../../../../src/cli/commands/workflow-plan-helpers.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/workflow-plan-helpers.js')>();
  return {
    ...actual,
    getCurrentWorkspaceContext: () => control.currentContext,
    getWorkflowWorkspaceContext: () => ({})
  };
});

import {
  addTechPlanOptions,
  addTechStatusOptions,
  runTechPlan,
  runTechStatus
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
  control.techPlanCalls.length = 0;
  control.techStatusCalls.length = 0;
  control.techPlanError = null;
  control.techStatusError = null;
  control.techPlanResult = { available: true, behavior: 'ready' };
  control.techStatusResult = { status: 'unavailable' };
  control.currentContext = {};
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('behavior — tech plan', () => {
  it('when --no-dry-run is requested, should reject tech plan without calling the service', () => {
    // given: a tech plan request with dryRun false
    // when: runTechPlan is invoked as JSON
    // then: UNSUPPORTED_NON_DRY_RUN is printed and the service is never called
    const { captured, exitCode } = runHandler((io) =>
      runTechPlan(io, { goal: 'ship', dryRun: false, json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'tech.plan',
      code: 'UNSUPPORTED_NON_DRY_RUN',
      message: 'Only dry-run planning is supported',
      nextActions: ['Rerun with --dry-run or omit --no-dry-run']
    });
    expect(control.techPlanCalls).toHaveLength(0);
  });

  it('when swarm is requested with a workspace context, should pass it to createTechPlan', () => {
    // given: a workspace context and a tech plan stub result
    // when: runTechPlan is invoked with swarm true and --json
    // then: createTechPlan receives the merged context and the envelope carries the result
    control.currentContext = { projectRoot: '/ctx' };
    control.techPlanResult = { available: true, behavior: 'ready', sessionId: '' };
    const { captured, exitCode } = runHandler((io) =>
      runTechPlan(io, { goal: 'ship it', swarm: true, json: true })
    );

    expect(exitCode).toBe(0);
    expect(control.techPlanCalls[0]).toEqual({
      sessionId: '',
      goal: 'ship it',
      swarm: true,
      dryRun: true,
      projectRoot: '/ctx'
    });
    expect(parseEnvelope(captured)).toMatchObject({
      ok: true,
      command: 'tech.plan',
      data: { available: true, behavior: 'ready', sessionId: '' }
    });
  });

  it('when swarm is omitted, should default swarm to false', () => {
    // given: a tech plan request that does not mention swarm
    // when: runTechPlan is invoked
    // then: createTechPlan receives swarm false
    const { exitCode } = runHandler((io) => runTechPlan(io, { goal: 'ship', json: true }));

    expect(exitCode).toBe(0);
    expect(control.techPlanCalls[0]).toMatchObject({ swarm: false });
  });

  it('when the goal is empty, should map the error to INVALID_GOAL', () => {
    // given: a whitespace-only goal
    // when: runTechPlan is invoked as JSON
    // then: the catch emits INVALID_GOAL and never calls createTechPlan
    const { captured, exitCode } = runHandler((io) => runTechPlan(io, { goal: '   ', json: true }));

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'tech.plan',
      code: 'INVALID_GOAL',
      message: 'Goal must be non-empty',
      nextActions: ['Use a non-empty goal']
    });
    expect(control.techPlanCalls).toHaveLength(0);
  });

  it('when the provider is not configured, should map the error to INVALID_PROVIDERS', () => {
    // given: createTechPlan throws a ProviderNotConfiguredError
    // when: runTechPlan is invoked as JSON
    // then: the envelope code is INVALID_PROVIDERS with its configuration hint
    control.techPlanError = new ProviderNotConfiguredError('no model configured');
    const { captured, exitCode } = runHandler((io) =>
      runTechPlan(io, { goal: 'ship', json: true })
    );

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'tech.plan',
      code: 'INVALID_PROVIDERS',
      message: 'no model configured',
      nextActions: ['Configure provider model: peaks config provider <id> set --model <id>']
    });
    expect(control.techPlanCalls).toHaveLength(1);
  });
});

describe('behavior — tech status', () => {
  it('when tech status succeeds with context, should return the status envelope', () => {
    // given: a tech status stub result and a workspace context
    // when: runTechStatus is invoked as JSON
    // then: getTechStatus receives the context and the envelope carries its result
    control.currentContext = { sessionDir: '/s' };
    control.techStatusResult = { status: 'approved', missingArtifacts: [] };
    const { captured, exitCode } = runHandler((io) => runTechStatus(io, { json: true }));

    expect(exitCode).toBe(0);
    expect(control.techStatusCalls[0]).toEqual({ sessionId: '', sessionDir: '/s' });
    expect(parseEnvelope(captured)).toMatchObject({
      ok: true,
      command: 'tech.status',
      data: { status: 'approved', missingArtifacts: [] }
    });
  });

  it('when tech status throws, should return TECH_STATUS_FAILED', () => {
    // given: getTechStatus throws an unexpected error
    // when: runTechStatus is invoked as JSON
    // then: the failure envelope carries TECH_STATUS_FAILED and exit is 1
    control.techStatusError = new Error('status exploded');
    const { captured, exitCode } = runHandler((io) => runTechStatus(io, { json: true }));

    expect(exitCode).toBe(1);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'tech.status',
      code: 'TECH_STATUS_FAILED',
      message: 'status exploded',
      nextActions: ['Verify the project setup']
    });
  });
});

describe('integration — tech option builders', () => {
  it('when the tech plan builder parses options, should expose defaults and --no-dry-run', () => {
    // given: two commands built by addTechPlanOptions
    // when: one parses goal/swarm/json and the other parses --no-dry-run
    // then: defaults and the negated flag resolve to the expected opts
    const yes = addTechPlanOptions(new Command('tech-plan'));
    yes.parse(['--goal', 'ship', '--swarm', '--json'], { from: 'user' });
    expect(yes.description()).toBe('Generate a technical dry-run graph');
    expect(yes.opts()).toMatchObject({ goal: 'ship', swarm: true, dryRun: true, json: true });

    const no = addTechPlanOptions(new Command('tech-plan'));
    no.parse(['--goal', 'ship', '--no-dry-run'], { from: 'user' });
    expect(no.opts()).toMatchObject({ goal: 'ship', dryRun: false });
  });

  it('when the tech status builder parses --json, should describe status inspection', () => {
    // given: a command built by addTechStatusOptions
    // when: it parses the --json flag
    // then: the description and parsed flag are set
    const status = addTechStatusOptions(new Command('tech-status'));
    status.parse(['--json'], { from: 'user' });
    expect(status.description()).toBe('Inspect technical approval status');
    expect(status.opts()).toMatchObject({ json: true });
  });
});

describe('render — human-readable tech status output', () => {
  it('when tech status succeeds without --json, should print the data JSON only', () => {
    // given: a tech status stub result
    // when: runTechStatus is invoked without the json flag
    // then: stdout contains the pretty data and stderr stays empty
    control.techStatusResult = { status: 'blocked' };
    const { captured, exitCode } = runHandler((io) => runTechStatus(io, {}));

    expect(exitCode).toBe(0);
    expect(captured.stdout.join('\n')).toContain('"status": "blocked"');
    expect(captured.stderr.join('\n')).toBe('');
  });
});

describe('a11y — human-readable tech plan failure', () => {
  it('when tech plan hits an internal error without --json, should print code and hint on stderr', () => {
    // given: createTechPlan throws an unexpected error
    // when: runTechPlan is invoked without --json
    // then: stdout stays empty and stderr carries the fallback code and hint
    control.techPlanError = new Error('kaboom');
    const { captured, exitCode } = runHandler((io) => runTechPlan(io, { goal: 'ship' }));

    expect(exitCode).toBe(1);
    expect(captured.stdout.join('\n')).toBe('');
    expect(captured.stderr.join('\n')).toContain('INTERNAL_ERROR: kaboom');
    expect(captured.stderr.join('\n')).toContain('- See errorId for trace');
  });
});
