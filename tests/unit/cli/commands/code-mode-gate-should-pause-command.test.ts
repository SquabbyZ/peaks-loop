// tests/unit/cli/commands/code-mode-gate-should-pause-command.test.ts
//
// `peaks code should-pause` CLI seam: option validation, stale-presence
// override, mode-gate decision envelope, observability emit and the
// SHOULD_PAUSE_FAILED catch. Presence, project-root discovery and observability
// are injected through module mocks so the command never touches real state.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

type StalePresenceShape = {
  stale: boolean;
  reason: 'outer-session-mismatch' | 'no-presence' | null;
  presence: null;
  currentOuterSessionId: string | undefined;
  recordedOuterSessionId: string | undefined;
};

const control = vi.hoisted(() => ({
  stale: {
    stale: false,
    reason: null,
    presence: null,
    currentOuterSessionId: undefined,
    recordedOuterSessionId: undefined
  } as StalePresenceShape,
  staleCalls: [] as Array<string | undefined>,
  staleThrows: false,
  findProjectRootResult: null as string | null,
  emitted: [] as Array<{ event: unknown; options: unknown }>,
  activeSid: null as string | null
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    checkStalePresence: (opts?: { projectRootOverride?: string | undefined }) => {
      control.staleCalls.push(opts?.projectRootOverride);
      if (control.staleThrows) throw new Error('presence boom');
      return control.stale;
    }
  };
});

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (_startPath: string) => control.findProjectRootResult
  };
});

vi.mock(
  '../../../../src/services/observability/observability-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/observability/observability-service.js')
      >();
    return {
      ...actual,
      emitObservabilityEvent: (event: unknown, options: unknown) => {
        control.emitted.push({ event, options });
        return { written: true, path: '' };
      }
    };
  }
);

import { registerCodeModeShouldPause } from '../../../../src/cli/commands/code-mode-gate-should-pause-command.js';

declareDimensions('tests/unit/cli/commands/code-mode-gate-should-pause-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-should-pause-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.stale = {
    stale: false,
    reason: null,
    presence: null,
    currentOuterSessionId: undefined,
    recordedOuterSessionId: undefined
  };
  control.staleCalls = [];
  control.staleThrows = false;
  control.findProjectRootResult = null;
  control.emitted = [];
  control.activeSid = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

type SidReader = (projectRoot: string) => string | null;

async function runShouldPause(
  args: readonly string[],
  readActiveSid: SidReader = () => control.activeSid
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Record<string, unknown> }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const code = program.command('code');
  registerCodeModeShouldPause(code, io, readActiveSid);
  await program.parseAsync(['code', 'should-pause', ...args], { from: 'user' });
  const last = captured.stdout.at(-1) ?? '{}';
  let envelope: Record<string, unknown> = {};
  try {
    envelope = JSON.parse(last) as Record<string, unknown>;
  } catch {
    envelope = {};
  }
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) validation', () => {
  it('when --mode is unknown, should reject with INVALID_MODE before checking presence', async () => {
    // given: an unsupported mode on step 1
    // when: should-pause runs with --json
    // then: INVALID_MODE is reported and presence is never checked
    const { envelope, exitCode } = await runShouldPause([
      '--step',
      'step-1-mode-select',
      '--mode',
      'turbo',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_MODE' });
    expect((envelope['data'] as Record<string, unknown>)['provided']).toBe('turbo');
    expect(control.staleCalls).toEqual([]);
  });

  it('when --step is not a gated step, should reject with INVALID_STEP', async () => {
    // given: an unknown gate step
    // when: should-pause runs
    // then: it reports INVALID_STEP with the provided value
    const { envelope, exitCode } = await runShouldPause([
      '--step',
      'not-a-gated-step',
      '--mode',
      'full-auto',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_STEP' });
    expect((envelope['data'] as Record<string, unknown>)['provided']).toBe('not-a-gated-step');
  });

  it('when --mode is omitted on a non-step-1 gate, should default to full-auto and auto-proceed', async () => {
    // given: no mode and a mode-driven gate step
    // when: should-pause runs
    // then: full-auto is assumed and the decision auto-proceeds
    const { envelope } = await runShouldPause(['--step', 'step-2.5-session-title', '--json']);
    const data = envelope['data'] as Record<string, unknown>;
    expect(envelope['ok']).toBe(true);
    expect(data['shouldPause']).toBe(false);
    expect(data['gateKind']).toBe('mode-driven');
    expect(String(data['reason'])).toContain('mode=full-auto');
    expect(control.staleCalls).toEqual([]);
  });

  it('when --mode assisted is passed, should pause for the mode-driven gate', async () => {
    // given: assisted mode at a non-hard-pause step
    // when: should-pause runs
    // then: the decision pauses with gateKind mode-driven
    const { envelope } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'assisted',
      '--json'
    ]);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['shouldPause']).toBe(true);
    expect(data['gateKind']).toBe('mode-driven');
  });

  it('when --hard-floor is invalid, should reject with INVALID_HARD_FLOOR', async () => {
    // given: an unknown hard-floor category
    // when: should-pause runs
    // then: the validation envelope names the offending category
    const { envelope, exitCode } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--hard-floor',
      'made-up-floor',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_HARD_FLOOR' });
    expect((envelope['data'] as Record<string, unknown>)['provided']).toBe('made-up-floor');
  });

  it('when --hard-floor is valid, should pause even in full-auto', async () => {
    // given: a valid hard-floor category with full-auto mode
    // when: should-pause runs
    // then: the decision pauses and reports the category
    const { envelope } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--hard-floor',
      'authentication-credential',
      '--json'
    ]);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['shouldPause']).toBe(true);
    expect(data['gateKind']).toBe('hard-floor');
    expect(data['hardFloorCategory']).toBe('authentication-credential');
    expect(String(data['logLine'])).toContain('hard-floor:authentication-credential');
  });

  it('when --commit-boundary-action is invalid, should reject it loudly', async () => {
    // given: an unknown commit-boundary action id
    // when: should-pause runs
    // then: INVALID_COMMIT_BOUNDARY_ACTION is reported
    const { envelope, exitCode } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--commit-boundary-action',
      'git-rewrite-history',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'INVALID_COMMIT_BOUNDARY_ACTION' });
  });

  it('when --commit-boundary-action is valid, should echo the action and pause', async () => {
    // given: a valid git-push action id
    // when: should-pause runs
    // then: the hard-floor pause carries the action id in its data
    const { envelope } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--commit-boundary-action',
      'git-push',
      '--json'
    ]);
    const data = envelope['data'] as Record<string, unknown>;
    expect(data['shouldPause']).toBe(true);
    expect(data['hardFloorCategory']).toBe('commit-boundary-side-effect');
    expect(data['commitBoundaryAction']).toBe('git-push');
  });
});

describe('(integration) stale-presence override', () => {
  it('when presence is stale on step 1, should override full-auto and re-ask', async () => {
    // given: a stale outer-session mismatch recorded on step-1-mode-select
    // when: should-pause runs with full-auto and a project root
    // then: the stale-presence envelope pauses and emits an observability event
    control.stale = {
      stale: true,
      reason: 'outer-session-mismatch',
      presence: null,
      currentOuterSessionId: 'cur-outer',
      recordedOuterSessionId: 'rec-outer'
    };
    const { envelope } = await runShouldPause(
      ['--step', 'step-1-mode-select', '--mode', 'full-auto', '--project', ws.path, '--json'],
      () => 'sid-1'
    );
    const data = envelope['data'] as Record<string, unknown>;
    expect(control.staleCalls).toEqual([ws.path]);
    expect(data['shouldPause']).toBe(true);
    expect(String(data['reason'])).toContain('stale-presence');
    expect(data['gateKind']).toBe('mode-selection-itself');
    expect(data['logLine']).toContain('stale-presence:outer-session-mismatch');
    expect(control.emitted).toHaveLength(1);
    expect(control.emitted[0]?.event).toMatchObject({
      sessionId: 'sid-1',
      category: 'mode-gate',
      detail: { reason: 'stale-presence', shouldPause: true }
    });
  });

  it('when presence is not stale on step 1, should fall through to the normal decision', async () => {
    // given: a matching presence record on step 1
    // when: should-pause runs
    // then: the normal mode-selection-itself pause envelope is returned
    const { envelope } = await runShouldPause([
      '--step',
      'step-1-mode-select',
      '--mode',
      'full-auto',
      '--project',
      ws.path,
      '--json'
    ]);
    const data = envelope['data'] as Record<string, unknown>;
    expect(control.staleCalls).toEqual([ws.path]);
    expect(data['shouldPause']).toBe(true);
    expect(data['gateKind']).toBe('mode-selection-itself');
    expect(String(data['reason'])).not.toContain('stale-presence');
  });

  it('when --ignore-stale-presence is passed, should skip the presence check', async () => {
    // given: a stale record and the explicit ignore flag
    // when: should-pause runs on step 1
    // then: checkStalePresence is not called and the gate still pauses
    control.stale = {
      stale: true,
      reason: 'no-presence',
      presence: null,
      currentOuterSessionId: undefined,
      recordedOuterSessionId: undefined
    };
    const { envelope } = await runShouldPause([
      '--step',
      'step-1-mode-select',
      '--mode',
      'full-auto',
      '--ignore-stale-presence',
      '--json'
    ]);
    expect(control.staleCalls).toEqual([]);
    expect((envelope['data'] as Record<string, unknown>)['shouldPause']).toBe(true);
  });

  it('when the step is not step-1-mode-select, should never check stale presence', async () => {
    // given: a stale record and a later gate step
    // when: should-pause runs
    // then: the presence seam is not consulted and the decision follows the mode
    control.stale = {
      stale: true,
      reason: 'no-presence',
      presence: null,
      currentOuterSessionId: undefined,
      recordedOuterSessionId: undefined
    };
    const { envelope } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--json'
    ]);
    expect(control.staleCalls).toEqual([]);
    expect((envelope['data'] as Record<string, unknown>)['shouldPause']).toBe(false);
  });

  it('when --project is omitted, should resolve the project root through findProjectRoot', async () => {
    // given: findProjectRoot returning a sentinel root
    // when: should-pause runs on step 1 without --project
    // then: the sentinel root is passed to checkStalePresence
    control.findProjectRootResult = '/mock/project-root';
    await runShouldPause(['--step', 'step-1-mode-select', '--mode', 'full-auto', '--json']);
    expect(control.staleCalls).toEqual(['/mock/project-root']);
  });

  it('when findProjectRoot returns null, should pass the current working directory', async () => {
    // given: findProjectRoot returning null
    // when: should-pause runs on step 1 without --project
    // then: process.cwd() is used as the presence root
    control.findProjectRootResult = null;
    await runShouldPause(['--step', 'step-1-mode-select', '--mode', 'full-auto', '--json']);
    expect(control.staleCalls).toEqual([ws.path]);
  });
});

describe('(render) envelopes', () => {
  it('when json is omitted on failure, should print the failure line and next action to stderr', async () => {
    // given: an invalid mode without --json
    // when: should-pause runs
    // then: stderr carries the code, message and next action
    const { captured, exitCode } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'turbo'
    ]);
    expect(exitCode).toBe(1);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toContain('INVALID_MODE: mode must be one of');
    expect(captured.stderrText()).toContain('- Pass --mode full-auto | assisted | strict | 24h');
  });

  it('when json is omitted on a decision, should print the decision data object', async () => {
    // given: a valid full-auto request without --json
    // when: should-pause runs
    // then: stdout holds the raw decision object rather than a full envelope
    const { captured } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto'
    ]);
    const data = JSON.parse(captured.stdout[0] ?? '{}') as Record<string, unknown>;
    expect(data['shouldPause']).toBe(false);
    expect(data['gateKind']).toBe('mode-driven');
    expect(captured.stdout[1]).toContain('next: Mode full-auto');
  });
});

describe('(a11y) exit codes and failure reporting', () => {
  it('when presence checking throws, should return SHOULD_PAUSE_FAILED with exit code 1', async () => {
    // given: checkStalePresence throwing an error
    // when: should-pause runs on step 1 with --json
    // then: the catch emits SHOULD_PAUSE_FAILED and exit code 1
    control.staleThrows = true;
    const { envelope, exitCode } = await runShouldPause([
      '--step',
      'step-1-mode-select',
      '--mode',
      'full-auto',
      '--json'
    ]);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'code.should-pause',
      code: 'SHOULD_PAUSE_FAILED',
      message: 'presence boom'
    });
  });

  it('when the session reader throws during the decision, should report SHOULD_PAUSE_FAILED', async () => {
    // given: a readActiveSid callback that throws
    // when: should-pause runs on a non-step-1 gate
    // then: the outer catch turns it into SHOULD_PAUSE_FAILED
    const { envelope, exitCode } = await runShouldPause(
      ['--step', 'step-2.5-session-title', '--mode', 'full-auto', '--json'],
      () => {
        throw new Error('sid boom');
      }
    );
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({ ok: false, code: 'SHOULD_PAUSE_FAILED' });
    expect(envelope['message']).toBe('sid boom');
  });

  it('when a session id is active during a decision, should emit the mode-gate event', async () => {
    // given: a non-empty active session id
    // when: should-pause runs a full-auto decision
    // then: one observability event is recorded with the resolved project root
    control.activeSid = 'sid-9';
    const { envelope } = await runShouldPause([
      '--step',
      'step-2.5-session-title',
      '--mode',
      'full-auto',
      '--json'
    ]);
    expect(envelope['ok']).toBe(true);
    expect(control.emitted).toHaveLength(1);
    expect(control.emitted[0]?.event).toMatchObject({
      sessionId: 'sid-9',
      category: 'mode-gate',
      detail: { mode: 'full-auto', step: 'step-2.5-session-title', shouldPause: false }
    });
    expect(control.emitted[0]?.options).toEqual({ projectRoot: ws.path });
  });
});
