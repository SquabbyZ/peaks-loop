// tests/unit/cli/commands/workflow-plan-commands-session.test.ts
//
// Session-id validation/resolution and project-root resolution shared by the
// `peaks workflow plan` subcommands. The session reader and project-root
// finder are mocked so every rejection and fallback branch is deterministic.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  getSessionId: vi.fn(),
  findProjectRoot: vi.fn()
}));

vi.mock('../../../../src/services/session/session-manager.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/session/session-manager.js')>();
  return {
    ...actual,
    getSessionId: (...args: unknown[]) => control.getSessionId(...args)
  };
});

vi.mock('../../../../src/services/config/config-safety.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-safety.js')>();
  return {
    ...actual,
    findProjectRoot: (...args: unknown[]) => control.findProjectRoot(...args)
  };
});

import {
  isValidSessionId,
  resolveProjectRoot,
  resolveSessionId,
  type PlanCommandContext
} from '../../../../src/cli/commands/workflow-plan-commands-session.js';

declareDimensions('tests/unit/cli/commands/workflow-plan-commands-session.test.ts', [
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
  control.getSessionId.mockReset();
  control.findProjectRoot.mockReset();
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

function makeCtx(captured: CapturedIo, asJson: boolean | undefined): PlanCommandContext {
  const { io } = makeCapturedIo();
  const ioWithCapture = {
    stdout: (text: string) => {
      io.stdout(text);
      captured.stdout.push(text);
    },
    stderr: (text: string) => {
      io.stderr(text);
      captured.stderr.push(text);
    }
  };
  return { io: ioWithCapture, command: 'workflow.plan.read', asJson };
}

function freshCapture(): CapturedIo {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    text: () => stdout.join('\n'),
    stderrText: () => stderr.join('\n'),
    lines: () => stdout
  };
}

describe('(behavior) isValidSessionId', () => {
  it('when given a canonical dated slug, should accept it', () => {
    // given: valid YYYY-MM-DD-slug session ids
    // when: isValidSessionId validates them
    // then: every matching id is accepted
    expect(isValidSessionId(VALID_SID)).toBe(true);
    expect(isValidSessionId('2026-01-01-a1')).toBe(true);
  });

  it('when given a traversal, uppercase or malformed id, should reject it', () => {
    // given: traversal, uppercase and empty session ids
    // when: isValidSessionId validates them
    // then: all of them are rejected
    expect(isValidSessionId('../escape')).toBe(false);
    expect(isValidSessionId('')).toBe(false);
    expect(isValidSessionId('2026-10-23-Session-abc')).toBe(false);
    expect(isValidSessionId('2026-10-23-session-ab/')).toBe(false);
  });
});

describe('(behavior) resolveSessionId explicit override', () => {
  it('when an explicit valid session id is supplied, should return it without reading the active session', () => {
    // given: a valid --session-id override
    // when: resolveSessionId runs
    // then: the explicit id is returned and nothing is printed
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', VALID_SID);

    expect(resolved).toBe(VALID_SID);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
    expect(control.getSessionId).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('when an explicit invalid session id is supplied with json, should emit INVALID_SESSION_ID', () => {
    // given: an explicit session id containing traversal
    // when: resolveSessionId runs with json true
    // then: null is returned and the JSON failure envelope is printed
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', '../escape');

    expect(resolved).toBeNull();
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.plan.read',
      code: 'INVALID_SESSION_ID',
      message: 'session id must match YYYY-MM-DD-slug pattern',
      data: { sessionId: '../escape' },
      nextActions: ['Use --session-id <YYYY-MM-DD-slug>']
    });
    expect(control.getSessionId).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it('when an explicit invalid session id is supplied without json, should print the failure on stderr', () => {
    // given: an explicit invalid session id in human mode
    // when: resolveSessionId runs
    // then: stderr names INVALID_SESSION_ID and exit code is 1
    const captured = freshCapture();
    const ctx = makeCtx(captured, undefined);

    const resolved = resolveSessionId(ctx, '/tmp/project', 'bad');

    expect(resolved).toBeNull();
    expect(captured.stderrText()).toContain('INVALID_SESSION_ID: session id must match');
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) resolveSessionId active session', () => {
  it('when no explicit id is given and the active session is valid, should return it', () => {
    // given: an active session id that satisfies the pattern
    // when: resolveSessionId runs
    // then: the active id is returned with no output
    control.getSessionId.mockReturnValue(VALID_SID);
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', undefined);

    expect(resolved).toBe(VALID_SID);
    expect(control.getSessionId).toHaveBeenCalledWith('/tmp/project');
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when an empty explicit id is given, should fall back to the active session', () => {
    // given: an empty --session-id string and a valid active session
    // when: resolveSessionId runs
    // then: the active id is returned
    control.getSessionId.mockReturnValue(VALID_SID);
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', '');

    expect(resolved).toBe(VALID_SID);
    expect(control.getSessionId).toHaveBeenCalledWith('/tmp/project');
  });

  it('when there is no active session, should emit NO_ACTIVE_SESSION in JSON', () => {
    // given: getSessionId returning null
    // when: resolveSessionId runs with json true
    // then: null is returned with the actionable no-session envelope
    control.getSessionId.mockReturnValue(null);
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', undefined);

    expect(resolved).toBeNull();
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope).toMatchObject({
      ok: false,
      command: 'workflow.plan.read',
      code: 'NO_ACTIVE_SESSION',
      message: 'No active session — pass --session-id explicitly or run peaks workspace init',
      data: { projectRoot: '/tmp/project' },
      nextActions: ['Run peaks workspace init or pass --session-id <YYYY-MM-DD-slug>']
    });
    expect(process.exitCode).toBe(1);
  });

  it('when getSessionId returns undefined, should emit NO_ACTIVE_SESSION on stderr', () => {
    // given: getSessionId returning undefined defensively
    // when: resolveSessionId runs without json
    // then: stderr names NO_ACTIVE_SESSION and nothing is returned
    control.getSessionId.mockReturnValue(undefined);
    const captured = freshCapture();
    const ctx = makeCtx(captured, undefined);

    const resolved = resolveSessionId(ctx, '/tmp/project', undefined);

    expect(resolved).toBeNull();
    expect(captured.stderrText()).toContain('NO_ACTIVE_SESSION: No active session');
    expect(process.exitCode).toBe(1);
  });

  it('when the active session id is malformed, should still refuse it defensively', () => {
    // given: an active session id that fails the canonical pattern
    // when: resolveSessionId runs with json true
    // then: null is returned and INVALID_SESSION_ID carries the active id
    control.getSessionId.mockReturnValue('not-canonical');
    const captured = freshCapture();
    const ctx = makeCtx(captured, true);

    const resolved = resolveSessionId(ctx, '/tmp/project', undefined);

    expect(resolved).toBeNull();
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(envelope.data).toEqual({ sessionId: 'not-canonical' });
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) resolveProjectRoot', () => {
  it('when an explicit project argument is supplied, should return it without discovery', () => {
    // given: an explicit project root
    // when: resolveProjectRoot runs
    // then: the argument is returned and findProjectRoot is not called
    expect(resolveProjectRoot('/explicit/root')).toBe('/explicit/root');
    expect(control.findProjectRoot).not.toHaveBeenCalled();
  });

  it('when the project argument is omitted, should return the discovered project root', () => {
    // given: findProjectRoot finding a project root from cwd
    // when: resolveProjectRoot runs with undefined
    // then: the discovered root is returned
    control.findProjectRoot.mockReturnValue('/found/root');

    expect(resolveProjectRoot(undefined)).toBe('/found/root');
    expect(control.findProjectRoot).toHaveBeenCalledWith(process.cwd());
  });

  it('when the project argument is empty and discovery misses, should fall back to cwd', () => {
    // given: an empty project argument and no discovered root
    // when: resolveProjectRoot runs
    // then: process.cwd() is returned
    control.findProjectRoot.mockReturnValue(null);

    expect(resolveProjectRoot('')).toBe(process.cwd());
    expect(control.findProjectRoot).toHaveBeenCalledWith(process.cwd());
  });
});
