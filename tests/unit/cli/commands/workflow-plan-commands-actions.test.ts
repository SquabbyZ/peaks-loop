// tests/unit/cli/commands/workflow-plan-commands-actions.test.ts
//
// The three `peaks workflow plan` action handlers: type/rid validation,
// session/project resolution delegation, service argument forwarding, option
// forwarding and failure envelopes. Workflow plan services are mocked; the
// session resolution module runs against a mocked session/config layer.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  readPlan: vi.fn(),
  refreshPlan: vi.fn(),
  detectTrigger: vi.fn(),
  getSessionId: vi.fn(),
  findProjectRoot: vi.fn()
}));

vi.mock('../../../../src/services/workflow/plan-reader.js', () => ({
  readPlan: (...args: unknown[]) => control.readPlan(...args)
}));

vi.mock('../../../../src/services/workflow/plan-refresher.js', () => ({
  refreshPlan: (...args: unknown[]) => control.refreshPlan(...args)
}));

vi.mock('../../../../src/services/workflow/plan-trigger-detector.js', () => ({
  detectTrigger: (...args: unknown[]) => control.detectTrigger(...args)
}));

vi.mock('../../../../src/services/session/session-manager.js', () => ({
  getSessionId: (...args: unknown[]) => control.getSessionId(...args)
}));

vi.mock('../../../../src/services/config/config-safety.js', () => ({
  findProjectRoot: (...args: unknown[]) => control.findProjectRoot(...args)
}));

import {
  runPlanDetectTrigger,
  runPlanRead,
  runPlanRefresh
} from '../../../../src/cli/commands/workflow-plan-commands-actions.js';

declareDimensions('tests/unit/cli/commands/workflow-plan-commands-actions.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const VALID_SID = '2026-10-23-session-abc';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: unknown;
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.readPlan.mockReset();
  control.refreshPlan.mockReset();
  control.detectTrigger.mockReset();
  control.getSessionId.mockReset();
  control.findProjectRoot.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function okReadEnvelope(): Record<string, unknown> {
  return {
    ok: true,
    command: 'workflow.plan.read',
    data: { type: 'security', exists: false, path: '/tmp/plan', hash: null },
    warnings: [],
    nextActions: []
  };
}

function okRefreshEnvelope(): Record<string, unknown> {
  return {
    ok: true,
    command: 'workflow.plan.refresh',
    data: { type: 'perf', writtenFiles: [], wouldWrite: ['/tmp/plan'], hash: 'abc' },
    warnings: [],
    nextActions: []
  };
}

function okDetectEnvelope(): Record<string, unknown> {
  return {
    ok: true,
    command: 'workflow.plan.detect-trigger',
    data: { triggered: false, reason: 'no-change' },
    warnings: [],
    nextActions: []
  };
}

describe('(behavior) runPlanRead', () => {
  it('when the plan type is unsupported, should emit INVALID_TYPE without resolving session', () => {
    // given: an unknown plan type and json true
    // when: runPlanRead runs
    // then: the failure envelope lists the supported types and exit code is 1
    const { io, captured } = makeCapturedIo();

    runPlanRead(io, { type: 'bogus', json: true });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.read',
      code: 'INVALID_TYPE',
      message: 'Unsupported plan type: bogus',
      data: { supportedTypes: ['security', 'perf'] },
      nextActions: ['Use --type security or --type perf']
    });
    expect(control.readPlan).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when given a valid type, project and session, should print the read envelope', () => {
    // given: security type, explicit project and session id, service returning ok
    // when: runPlanRead runs with json true
    // then: readPlan receives the resolved args and the envelope reaches stdout
    control.readPlan.mockReturnValue(okReadEnvelope());
    const { io, captured } = makeCapturedIo();

    runPlanRead(io, {
      type: 'security',
      project: '/explicit/project',
      sessionId: VALID_SID,
      json: true
    });

    expect(control.readPlan).toHaveBeenCalledWith({
      type: 'security',
      project: '/explicit/project',
      sessionId: VALID_SID
    });
    expect(envelopeOf(captured)).toEqual(okReadEnvelope());
    expect(control.findProjectRoot).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('when project is omitted, should discover the root and use the active session', () => {
    // given: no project or session options and a discovered active session
    // when: runPlanRead runs in human mode
    // then: readPlan receives the discovered root and active session id
    control.findProjectRoot.mockReturnValue('/found/root');
    control.getSessionId.mockReturnValue(VALID_SID);
    control.readPlan.mockReturnValue({
      ok: true,
      command: 'workflow.plan.read',
      data: { type: 'perf', exists: false },
      warnings: [],
      nextActions: []
    });
    const { io, captured } = makeCapturedIo();

    runPlanRead(io, { type: 'perf' });

    expect(control.findProjectRoot).toHaveBeenCalledWith(process.cwd());
    expect(control.getSessionId).toHaveBeenCalledWith('/found/root');
    expect(control.readPlan).toHaveBeenCalledWith({
      type: 'perf',
      project: '/found/root',
      sessionId: VALID_SID
    });
    expect(JSON.parse(captured.text())).toEqual({ type: 'perf', exists: false });
    expect(process.exitCode).toBe(0);
  });

  it('when the explicit session id is invalid, should stop before reading the plan', () => {
    // given: a valid type with a traversal session id
    // when: runPlanRead runs with json true
    // then: the session guard prints INVALID_SESSION_ID and readPlan is not called
    const { io, captured } = makeCapturedIo();

    runPlanRead(io, {
      type: 'security',
      project: '/explicit/project',
      sessionId: '../escape',
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.read',
      code: 'INVALID_SESSION_ID'
    });
    expect(control.readPlan).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when readPlan throws, should emit READ_FAILED and set exit code 1', () => {
    // given: readPlan throwing an error
    // when: runPlanRead runs with valid arguments and json true
    // then: the failure envelope names READ_FAILED and the recovery action
    control.readPlan.mockImplementation(() => {
      throw new Error('read exploded');
    });
    const { io, captured } = makeCapturedIo();

    runPlanRead(io, {
      type: 'security',
      project: '/explicit/project',
      sessionId: VALID_SID,
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.read',
      code: 'READ_FAILED',
      message: 'read exploded',
      data: null,
      nextActions: ['Check that --project is a valid repo root with a peaks session']
    });
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) runPlanRefresh', () => {
  it('when the plan type is unsupported in human mode, should print the failure on stderr', () => {
    // given: an unknown plan type and no json flag
    // when: runPlanRefresh runs
    // then: stderr carries INVALID_TYPE and refreshPlan is not called
    const { io, captured } = makeCapturedIo();

    runPlanRefresh(io, { type: 'nope', project: '/explicit/project', sessionId: VALID_SID });

    expect(captured.stderrText()).toContain('INVALID_TYPE: Unsupported plan type: nope');
    expect(control.refreshPlan).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when --apply is set, should forward apply true and print the refresh envelope', () => {
    // given: perf type with apply true and explicit project/session
    // when: runPlanRefresh runs with json true
    // then: refreshPlan receives apply true and the returned envelope is printed
    control.refreshPlan.mockReturnValue(okRefreshEnvelope());
    const { io, captured } = makeCapturedIo();

    runPlanRefresh(io, {
      type: 'perf',
      project: '/explicit/project',
      sessionId: VALID_SID,
      apply: true,
      json: true
    });

    expect(control.refreshPlan).toHaveBeenCalledWith({
      type: 'perf',
      project: '/explicit/project',
      sessionId: VALID_SID,
      apply: true
    });
    expect(envelopeOf(captured)).toEqual(okRefreshEnvelope());
    expect(process.exitCode).toBe(0);
  });

  it('when --apply is omitted, should forward apply false in human mode', () => {
    // given: security type without --apply and a service result
    // when: runPlanRefresh runs
    // then: refreshPlan receives apply false and stdout carries the data payload
    control.refreshPlan.mockReturnValue({
      ok: true,
      command: 'workflow.plan.refresh',
      data: { type: 'security', dryRun: true },
      warnings: [],
      nextActions: []
    });
    const { io, captured } = makeCapturedIo();

    runPlanRefresh(io, {
      type: 'security',
      project: '/explicit/project',
      sessionId: VALID_SID
    });

    expect(control.refreshPlan).toHaveBeenCalledWith({
      type: 'security',
      project: '/explicit/project',
      sessionId: VALID_SID,
      apply: false
    });
    expect(JSON.parse(captured.text())).toEqual({ type: 'security', dryRun: true });
    expect(process.exitCode).toBe(0);
  });

  it('when session resolution fails, should stop before refreshing the plan', () => {
    // given: a valid type with an invalid explicit session id
    // when: runPlanRefresh runs with json true
    // then: the guard fails INVALID_SESSION_ID and refreshPlan is not called
    const { io, captured } = makeCapturedIo();

    runPlanRefresh(io, {
      type: 'security',
      project: '/explicit/project',
      sessionId: 'bad',
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({ ok: false, code: 'INVALID_SESSION_ID' });
    expect(control.refreshPlan).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when refreshPlan throws, should emit REFRESH_FAILED', () => {
    // given: refreshPlan throwing an error
    // when: runPlanRefresh runs with valid arguments and json true
    // then: the envelope is REFRESH_FAILED and exit code is 1
    control.refreshPlan.mockImplementation(() => {
      throw new Error('refresh exploded');
    });
    const { io, captured } = makeCapturedIo();

    runPlanRefresh(io, {
      type: 'perf',
      project: '/explicit/project',
      sessionId: VALID_SID,
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.refresh',
      code: 'REFRESH_FAILED',
      message: 'refresh exploded',
      data: null,
      nextActions: ['Check that --project is a valid repo root and the session exists']
    });
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) runPlanDetectTrigger validation', () => {
  it('when --rid is undefined or empty, should emit MISSING_RID', () => {
    // given: a detect-trigger invocation with an omitted and an empty rid
    // when: runPlanDetectTrigger runs with json true for each
    // then: both produce MISSING_RID and never call the detector
    const first = makeCapturedIo();
    runPlanDetectTrigger(first.io, { json: true });
    expect(envelopeOf(first.captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.detect-trigger',
      code: 'MISSING_RID',
      message: 'Missing --rid',
      data: null,
      nextActions: ['Pass --rid <request-id>']
    });
    expect(process.exitCode).toBe(1);

    const second = makeCapturedIo();
    runPlanDetectTrigger(second.io, { rid: '', json: true });
    expect(envelopeOf(second.captured)).toMatchObject({ ok: false, code: 'MISSING_RID' });
    expect(control.detectTrigger).not.toHaveBeenCalled();
  });

  it('when --rid fails the request-id pattern, should emit INVALID_RID', () => {
    // given: a traversal rid
    // when: runPlanDetectTrigger runs with json true
    // then: the envelope is INVALID_RID carrying the rejected rid
    const { io, captured } = makeCapturedIo();

    runPlanDetectTrigger(io, { rid: '../bad', json: true });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.detect-trigger',
      code: 'INVALID_RID',
      message: 'request id must match [A-Za-z0-9][A-Za-z0-9._-]*',
      data: { rid: '../bad' },
      nextActions: ['Pass --rid <alphanumeric.request-id>']
    });
    expect(control.detectTrigger).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) runPlanDetectTrigger execution', () => {
  it('when --refresh is not set, should call detectTrigger without a manual override', () => {
    // given: a valid rid, explicit project and session id
    // when: runPlanDetectTrigger runs with json true
    // then: detectTrigger receives no manualOverride key and the envelope is printed
    control.detectTrigger.mockReturnValue(okDetectEnvelope());
    const { io, captured } = makeCapturedIo();

    runPlanDetectTrigger(io, {
      rid: 'req-1',
      project: '/explicit/project',
      sessionId: VALID_SID,
      json: true
    });

    expect(control.detectTrigger).toHaveBeenCalledWith({
      project: '/explicit/project',
      rid: 'req-1',
      sessionId: VALID_SID
    });
    expect(envelopeOf(captured)).toEqual(okDetectEnvelope());
    expect(process.exitCode).toBe(0);
  });

  it('when --refresh is set without a project, should forward manualOverride true in human mode', () => {
    // given: refresh true, no project and an active session
    // when: runPlanDetectTrigger runs
    // then: detectTrigger receives the discovered project and manualOverride true
    control.findProjectRoot.mockReturnValue('/found/root');
    control.getSessionId.mockReturnValue(VALID_SID);
    control.detectTrigger.mockReturnValue({
      ok: true,
      command: 'workflow.plan.detect-trigger',
      data: { triggered: true, reason: 'manual-override' },
      warnings: [],
      nextActions: []
    });
    const { io, captured } = makeCapturedIo();

    runPlanDetectTrigger(io, { rid: 'req-2', refresh: true });

    expect(control.detectTrigger).toHaveBeenCalledWith({
      project: '/found/root',
      rid: 'req-2',
      sessionId: VALID_SID,
      manualOverride: true
    });
    expect(JSON.parse(captured.text())).toEqual({
      triggered: true,
      reason: 'manual-override'
    });
    expect(process.exitCode).toBe(0);
  });

  it('when session resolution fails, should stop before detecting a trigger', () => {
    // given: a valid rid with an invalid explicit session id
    // when: runPlanDetectTrigger runs with json true
    // then: the session guard fails and detectTrigger is not called
    const { io, captured } = makeCapturedIo();

    runPlanDetectTrigger(io, {
      rid: 'req-3',
      project: '/explicit/project',
      sessionId: 'bad',
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({ ok: false, code: 'INVALID_SESSION_ID' });
    expect(control.detectTrigger).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when detectTrigger throws, should emit DETECT_FAILED', () => {
    // given: detectTrigger throwing an error
    // when: runPlanDetectTrigger runs with valid arguments and json true
    // then: the envelope is DETECT_FAILED and exit code is 1
    control.detectTrigger.mockImplementation(() => {
      throw new Error('detect exploded');
    });
    const { io, captured } = makeCapturedIo();

    runPlanDetectTrigger(io, {
      rid: 'req-4',
      project: '/explicit/project',
      sessionId: VALID_SID,
      json: true
    });

    expect(envelopeOf(captured)).toMatchObject({
      ok: false,
      command: 'workflow.plan.detect-trigger',
      code: 'DETECT_FAILED',
      message: 'detect exploded',
      data: null,
      nextActions: ['Check that --project is a valid repo root and --rid is set']
    });
    expect(process.exitCode).toBe(1);
  });
});
