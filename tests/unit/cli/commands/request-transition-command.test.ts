// tests/unit/cli/commands/request-transition-command.test.ts
//
// CLI action of `peaks request transition`: option forwarding, the PRD type
// sanity lookup, hook/soft-warning rendering, the PRD handoff handoff, the
// not-found refusal, preflight short-circuit and typed failure arms.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TransitionHooks } from '../../../../src/cli/commands/request-transition-hooks.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/request-transition-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  preflight: { proceed: true } as { proceed: boolean; resolvedSessionId?: string | undefined },
  transitionResult: null as unknown,
  transitionError: null as unknown,
  showResult: null as unknown,
  hooks: null as unknown,
  handoff: null as unknown,
  transitionCalls: [] as Array<Record<string, unknown>>,
  showCalls: [] as Array<Record<string, unknown>>,
  hookCalls: [] as Array<Record<string, unknown>>,
  preflightCalls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/cli/commands/request-transition-preflight.js', () => ({
  runTransitionPreflight: async (
    _io: unknown,
    requestId: string,
    role: string,
    options: Record<string, unknown>
  ) => {
    control.preflightCalls.push({ requestId, role, options });
    return control.preflight;
  }
}));

vi.mock(
  '../../../../src/services/artifacts/request-artifact-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/artifacts/request-artifact-service.js')
      >();
    return {
      ...actual,
      showRequestArtifact: async (options: Record<string, unknown>) => {
        control.showCalls.push(options);
        return control.showResult;
      },
      transitionRequestArtifact: async (options: Record<string, unknown>) => {
        control.transitionCalls.push(options);
        if (control.transitionError !== null) throw control.transitionError;
        return control.transitionResult;
      }
    };
  }
);

vi.mock('../../../../src/cli/commands/request-transition-hooks.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/cli/commands/request-transition-hooks.js')
    >();
  return {
    ...actual,
    collectQaHandoffHooks: async (
      role: string,
      newState: string,
      sessionId: string,
      project: string
    ) => {
      control.hookCalls.push({ role, newState, sessionId, project });
      return control.hooks;
    },
    buildPrdHandoffResult: async (ctx: Record<string, unknown>) => {
      control.hookCalls.push({ handoff: true, ctx });
      return control.handoff;
    }
  };
});

import { registerRequestTransitionCommand } from '../../../../src/cli/commands/request-transition-command.js';

const PROJECT = 'C:/tmp/peaks-transition-project';
const RID = '2026-12-22-transition-request';
const SID = 'sid-transition';
let savedExitCode: string | number | null | undefined;

function emptyHooks(): TransitionHooks {
  return {
    preCompact: null,
    codegraphRefresh: null,
    codegraphWarning: null,
    layoutGraphRefresh: null,
    layoutGraphWarning: null,
    firstPassRefresh: null,
    firstPassWarning: null
  };
}

function resultOf(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    role: 'rd',
    requestId: RID,
    state: 'implemented',
    sessionId: SID,
    path: `${PROJECT}/req.md`,
    ...extra
  };
}

async function runTransition(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const request = new Command('request');
  registerRequestTransitionCommand(request, io);
  await request.parseAsync(['transition', RID, ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.preflight = { proceed: true };
  control.transitionResult = resultOf();
  control.transitionError = null;
  control.showResult = null;
  control.hooks = emptyHooks();
  control.handoff = null;
  control.transitionCalls.length = 0;
  control.showCalls.length = 0;
  control.hookCalls.length = 0;
  control.preflightCalls.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) option forwarding and PRD type sanity lookup', () => {
  it('when every optional flag is supplied, should forward all of them to transition options', async () => {
    // given: a preflight that proceeds and a successful transition result
    // when: transition runs with session, reason, allow-incomplete, confirm and force-confirm
    // then: every flag reaches the service with the mapped field names
    const captured = await runTransition([
      '--role',
      'rd',
      '--state',
      'implemented',
      '--project',
      PROJECT,
      '--session-id',
      SID,
      '--reason',
      'docs-only change',
      '--allow-incomplete',
      '--confirm',
      '--force-confirm',
      '--json'
    ]);
    expect(control.transitionCalls).toHaveLength(1);
    expect(control.transitionCalls[0]).toMatchObject({
      role: 'rd',
      requestId: RID,
      projectRoot: PROJECT,
      newState: 'implemented',
      sessionId: SID,
      reason: 'docs-only change',
      allowIncomplete: true,
      confirmed: true,
      forceConfirm: true
    });
    expect(control.transitionCalls[0]?.typeSanityCheck).toBeUndefined();
    expect(control.showCalls).toEqual([]);
    expect(control.preflightCalls[0]?.role).toBe('rd');
    expect(envelopeOf(captured).ok).toBe(true);
  });

  it('when optional flags are absent, should omit their keys from transition options', async () => {
    // given: a QA transition with only the required flags
    // when: transition runs
    // then: the service options carry no sessionId, reason, bypass or confirmation keys
    control.transitionResult = resultOf({ role: 'qa', state: 'running' });
    await runTransition(['--role', 'qa', '--state', 'running', '--project', PROJECT, '--json']);
    const options = control.transitionCalls[0] as Record<string, unknown>;
    expect(options).toEqual({
      role: 'qa',
      requestId: RID,
      projectRoot: PROJECT,
      newState: 'running'
    });
    expect(options).not.toHaveProperty('sessionId');
    expect(options).not.toHaveProperty('reason');
    expect(options).not.toHaveProperty('typeSanityCheck');
  });

  it('when PRD moves to handed-off, should pass the existing artifact type for sanity check', async () => {
    // given: an existing PRD artifact of type feature and a session-scoped transition
    // when: the PRD request transitions to handed-off
    // then: the lookup is session-scoped and the transition options carry the declared type
    control.showResult = { requestType: 'feature' };
    control.transitionResult = resultOf({ role: 'prd', state: 'handed-off' });
    await runTransition([
      '--role',
      'prd',
      '--state',
      'handed-off',
      '--project',
      PROJECT,
      '--session-id',
      SID,
      '--json'
    ]);
    expect(control.showCalls[0]).toEqual({
      projectRoot: PROJECT,
      role: 'prd',
      requestId: RID,
      sessionId: SID
    });
    expect(control.transitionCalls[0]?.typeSanityCheck).toEqual({
      projectRoot: PROJECT,
      declaredType: 'feature'
    });
  });

  it('when the PRD artifact is absent, should look it up without a session and skip sanity data', async () => {
    // given: no existing PRD artifact and no explicit session id
    // when: the PRD request transitions to handed-off
    // then: showRequestArtifact receives no sessionId and no typeSanityCheck is attached
    control.showResult = null;
    control.transitionResult = resultOf({ role: 'prd', state: 'handed-off' });
    await runTransition(['--role', 'prd', '--state', 'handed-off', '--project', PROJECT, '--json']);
    expect(control.showCalls[0]).toEqual({
      projectRoot: PROJECT,
      role: 'prd',
      requestId: RID
    });
    expect(control.showCalls[0]).not.toHaveProperty('sessionId');
    expect(control.transitionCalls[0]).not.toHaveProperty('typeSanityCheck');
  });

  it('when PRD moves to a non-handoff state, should skip the type sanity lookup', async () => {
    // given: a PRD transition to draft
    // when: transition runs
    // then: no artifact lookup happens and no type sanity check is attached
    control.transitionResult = resultOf({ role: 'prd', state: 'draft' });
    await runTransition(['--role', 'prd', '--state', 'draft', '--project', PROJECT, '--json']);
    expect(control.showCalls).toEqual([]);
    expect(control.transitionCalls[0]?.typeSanityCheck).toBeUndefined();
  });
});

describe('(render) hooks, soft warnings, handoff and not-found envelopes', () => {
  it('when hooks and soft prerequisites are present, should render every next action', async () => {
    // given: a successful transition with a triggered pre-compact checkpoint and soft warnings
    // when: transition runs with JSON output
    // then: checkpoints, hook results, warnings and expiry clauses all reach the envelope
    const preCompact = {
      ok: true,
      command: 'request.transition.preCompact',
      data: { ratio: 0.9 },
      warnings: [],
      nextActions: []
    };
    control.hooks = {
      ...emptyHooks(),
      preCompact,
      codegraphRefresh: { refreshed: true },
      codegraphWarning: 'codegraph stale',
      layoutGraphWarning: 'layout stale',
      firstPassWarning: 'first pass stale'
    };
    control.transitionResult = resultOf({
      prerequisiteWarnings: [
        {
          path: 'rd/third-party.md',
          code: 'MUT_REPORT',
          message: 'missing\nline',
          expiredWindow: '5.0.0'
        },
        { path: 'qa/report.md', code: 'SOFT', message: 'window open' }
      ]
    });
    const captured = await runTransition([
      '--role',
      'rd',
      '--state',
      'implemented',
      '--project',
      PROJECT,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    const data = envelope.data as Record<string, unknown>;
    expect(data.preCompactCheckpoint).toEqual({ ratio: 0.9 });
    expect(data.codegraphRefresh).toEqual({ refreshed: true });
    expect(data.layoutGraphRefresh).toBeNull();
    expect(data.firstPassRefresh).toBeNull();
    const warnings = envelope.warnings as string[];
    expect(warnings).toContain('Pre-compact checkpoint written at ratio=0.9 (zone=pre-compact)');
    expect(warnings).toContain('codegraph stale');
    expect(warnings).toContain('layout stale');
    expect(warnings).toContain('first pass stale');
    expect(warnings).toContain(
      'Soft prerequisite (not enforced): rd/third-party.md [MUT_REPORT] — missing?line — past expiry: 5.0.0'
    );
    expect(warnings).toContain(
      'Soft prerequisite (not enforced): qa/report.md [SOFT] — window open'
    );
  });

  it('when the PRD handoff builder returns an envelope, should print it instead of the transition result', async () => {
    // given: a PRD handed-off transition whose handoff builder returns an envelope
    // when: transition runs with JSON output
    // then: the handoff envelope is printed and the hooks were collected first
    control.handoff = {
      ok: true,
      command: 'request.transition',
      data: { handoffAutoRegen: { status: 'created', path: '/tmp/handoff.md' } },
      warnings: [],
      nextActions: []
    };
    control.transitionResult = resultOf({ role: 'prd', state: 'handed-off' });
    const captured = await runTransition([
      '--role',
      'prd',
      '--state',
      'handed-off',
      '--project',
      PROJECT,
      '--session-id',
      SID,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope).toEqual(control.handoff);
    expect(control.hookCalls.some((call) => call.handoff === true)).toBe(true);
  });

  it('when the artifact is missing, should emit REQUEST_NOT_FOUND in JSON and text modes', async () => {
    // given: a transition service that returns null for the request
    // when: transition runs once with --json and once without it
    // then: both modes report REQUEST_NOT_FOUND and exit one
    control.transitionResult = null;
    const base = ['--role', 'rd', '--state', 'implemented', '--project', PROJECT];
    const jsonRun = await runTransition([...base, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'REQUEST_NOT_FOUND',
      data: { role: 'rd', requestId: RID }
    });
    expect(envelope.nextActions).toEqual(['Verify the request id, role, and session id']);
    expect(process.exitCode).toBe(1);

    const textRun = await runTransition(base);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('REQUEST_NOT_FOUND: No artifact found');
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) preflight short-circuit and service failures', () => {
  it('when preflight refuses, should stop before calling the transition service', async () => {
    // given: a preflight that reports it must not proceed
    // when: transition runs
    // then: no transition or hook call happens and stdout stays empty
    control.preflight = { proceed: false };
    const captured = await runTransition([
      '--role',
      'rd',
      '--state',
      'implemented',
      '--project',
      PROJECT,
      '--json'
    ]);
    expect(control.transitionCalls).toEqual([]);
    expect(control.hookCalls).toEqual([]);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when the transition service throws an unexpected error, should emit the failed envelope', async () => {
    // given: a transition service that throws a generic error
    // when: transition runs with JSON output
    // then: the catch arm prints REQUEST_TRANSITION_FAILED and exits one
    control.transitionError = new Error('transition boom');
    const captured = await runTransition([
      '--role',
      'rd',
      '--state',
      'implemented',
      '--project',
      PROJECT,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.transition',
      code: 'REQUEST_TRANSITION_FAILED',
      message: 'transition boom',
      data: { role: 'rd', requestId: RID }
    });
    expect(process.exitCode).toBe(1);
  });
});

describe('(a11y) invalid state is a Commander usage error', () => {
  it('when the state is not valid for the role, should rethrow the usage error', async () => {
    // given: an rd request asked to move to a state outside the rd state machine
    // when: transition runs
    // then: parseStateForRole rejects the action with a Commander InvalidArgumentError
    await expect(
      runTransition(['--role', 'rd', '--state', 'not-a-state', '--project', PROJECT, '--json'])
    ).rejects.toThrow('must be one of');
  });
});
