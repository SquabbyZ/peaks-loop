// tests/unit/cli/commands/workspace/init-failures.test.ts
//
// Behaviour + branch coverage for the typed failure arms of
// `peaks workspace init`: unsafe project root (with and without --project),
// invalid session id, conflicting session, legacy change-id sibling, and the
// generic fallback for unknown errors. Each arm is judged on its envelope
// code/data, next actions, exit code and human-mode stderr.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — the dispatcher is a pure error-to-envelope mapping
// with no filesystem, subprocess, network or env boundary to cross.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../../_setup/io.js';
import {
  ConflictingSessionError,
  InvalidSessionIdError,
  LegacyChangeIdSiblingError
} from '../../../../../src/services/workspace/workspace-service.js';
import { UnsafeProjectRootError } from '../../../../../src/services/config/config-safety.js';
import { reportWorkspaceInitFailure } from '../../../../../src/cli/commands/workspace/init-failures.js';
import type { WorkspaceInitOptions } from '../../../../../src/cli/commands/workspace/init-options.js';

declareDimensions(
  'tests/unit/cli/commands/workspace/init-failures.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure error-to-envelope mapping; no filesystem, subprocess, network or env boundary'
    }
  ]
);

type Envelope = {
  ok: boolean;
  command: string;
  code: string;
  message: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

const BASE: WorkspaceInitOptions = {
  project: '/tmp/example-project',
  sessionId: '2026-12-23-session-abcdef',
  json: true
};

function report(
  error: unknown,
  options: WorkspaceInitOptions = BASE
): { envelope: Envelope | null; stdout: string; stderr: string } {
  const { io, captured } = makeCapturedIo();
  reportWorkspaceInitFailure(io, error, options);
  const stdout = captured.text();
  return {
    envelope: stdout.trim().length > 0 ? (JSON.parse(stdout) as Envelope) : null,
    stdout,
    stderr: captured.stderrText()
  };
}

beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe('Scenario: behavior — each typed error selects its own arm', () => {
  it('when the root is the home directory with --project, should report UNSAFE_PROJECT_ROOT', () => {
    // given: an UnsafeProjectRootError and an explicit project option
    // when: the failure dispatcher runs with JSON output
    // then: the envelope names the root and echoes the project option
    const { envelope } = report(new UnsafeProjectRootError('/home/alice'));
    expect(envelope?.ok).toBe(false);
    expect(envelope?.code).toBe('UNSAFE_PROJECT_ROOT');
    expect(envelope?.data).toEqual({
      resolvedProjectRoot: '/home/alice',
      projectOption: '/tmp/example-project'
    });
    expect(envelope?.nextActions).toHaveLength(3);
    expect(envelope?.nextActions.join('\n')).toContain('Pass --project <path-to-your-project>');
    expect(process.exitCode).toBe(1);
  });

  it('when the unsafe root has no project option, should report projectOption as null', () => {
    // given: an UnsafeProjectRootError and options with an undefined project field
    // when: the failure dispatcher runs with JSON output
    // then: data.projectOption falls back to null
    const options = {
      sessionId: BASE.sessionId,
      json: true
    } as unknown as WorkspaceInitOptions;
    const { envelope } = report(new UnsafeProjectRootError('C:/Users/alice'), options);
    expect(envelope?.code).toBe('UNSAFE_PROJECT_ROOT');
    expect(envelope?.data.projectOption).toBeNull();
    expect(envelope?.message).toContain("Refusing to write into the user's home directory");
    expect(process.exitCode).toBe(1);
  });

  it('when a session id is invalid, should name the session in data and suggest the shape', () => {
    // given: an InvalidSessionIdError
    // when: the failure dispatcher runs with JSON output
    // then: the envelope keeps the error code and carries the requested session id
    const error = new InvalidSessionIdError('Session id "123" is numeric-only.');
    const { envelope } = report(error);
    expect(envelope?.code).toBe('INVALID_SESSION_ID');
    expect(envelope?.message).toBe('Session id "123" is numeric-only.');
    expect(envelope?.data).toEqual({ sessionId: BASE.sessionId });
    expect(envelope?.nextActions[0]).toContain('Use a date-prefixed kebab slug');
    expect(process.exitCode).toBe(1);
  });

  it('when a binding conflicts, should report both session ids and the rebind hint', () => {
    // given: a ConflictingSessionError naming the existing and requested ids
    // when: the failure dispatcher runs with JSON output
    // then: both ids reach data and nextActions explain finishing or rebinding
    const error = new ConflictingSessionError(
      'binding already points at another session',
      'existing-sid',
      'requested-sid'
    );
    const { envelope } = report(error);
    expect(envelope?.code).toBe('CONFLICTING_SESSION');
    expect(envelope?.data).toEqual({
      existingSessionId: 'existing-sid',
      requestedSessionId: 'requested-sid'
    });
    expect(envelope?.nextActions.join('\n')).toContain('Finish or abandon session "existing-sid"');
    expect(envelope?.nextActions.join('\n')).toContain('--allow-session-rebind');
    expect(process.exitCode).toBe(1);
  });

  it('when a legacy sibling directory exists, should report its path and migration steps', () => {
    // given: a LegacyChangeIdSiblingError naming a top-level legacy directory
    // when: the failure dispatcher runs with JSON output
    // then: data carries the session id and path, and nextActions walk the migration
    const error = new LegacyChangeIdSiblingError(
      'legacy-sid',
      '/tmp/proj/.peaks/_runtime/legacy-sid'
    );
    const { envelope } = report(error);
    expect(envelope?.code).toBe('LEGACY_CHANGE_ID_SIBLING');
    expect(envelope?.data).toEqual({
      sessionId: 'legacy-sid',
      legacyPath: '/tmp/proj/.peaks/_runtime/legacy-sid'
    });
    expect(envelope?.nextActions.join('\n')).toContain(
      'Inspect /tmp/proj/.peaks/_runtime/legacy-sid'
    );
    expect(envelope?.nextActions.join('\n')).toContain('Re-run `peaks workspace init');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: render — the generic fallback wraps unknown errors', () => {
  it('when an Error is thrown, should report WORKSPACE_INIT_FAILED with its message', () => {
    // given: an ordinary Error from the init path
    // when: the failure dispatcher runs with JSON output
    // then: the envelope carries the generic code, message and option data
    const { envelope } = report(new Error('disk full'));
    expect(envelope?.ok).toBe(false);
    expect(envelope?.code).toBe('WORKSPACE_INIT_FAILED');
    expect(envelope?.message).toBe('disk full');
    expect(envelope?.data).toEqual({
      projectRoot: BASE.project,
      sessionId: BASE.sessionId
    });
    expect(envelope?.nextActions[0]).toContain('Verify the project path exists and is writable');
    expect(process.exitCode).toBe(1);
  });

  it('when a non-Error value is thrown, should stringify it in the message', () => {
    // given: a thrown plain string
    // when: the failure dispatcher runs with JSON output
    // then: the message is the string value
    const { envelope } = report('plain failure');
    expect(envelope?.code).toBe('WORKSPACE_INIT_FAILED');
    expect(envelope?.message).toBe('plain failure');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: a11y — human mode prints the failure to stderr', () => {
  it('when --json is off, should write the code, message and next actions to stderr', () => {
    // given: a generic failure and options without the json flag
    // when: the failure dispatcher runs
    // then: stdout stays empty and stderr carries the human-readable failure
    const options: WorkspaceInitOptions = { project: '/tmp/proj', json: false };
    const { envelope, stdout, stderr } = report(new Error('permission denied'), options);
    expect(envelope).toBeNull();
    expect(stdout).toBe('');
    expect(stderr).toContain('WORKSPACE_INIT_FAILED: permission denied');
    expect(stderr).toContain('- Verify the project path exists and is writable');
    expect(process.exitCode).toBe(1);
  });
});
