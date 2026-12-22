// tests/unit/cli/commands/worktree-auth-manage-commands.test.ts
//
// `peaks worktree auth reconcile-host|revoke|status` through the registered
// Commander commands: unmanaged findings warnings and exit 1, host-root
// forwarding, revoke counts and file cleanup, status no-grants / expired /
// valid grants, malformed-file refusal and both JSON/text output modes.
// Session resolution and the host reconciler are mocked; authorization files
// are written in a temp project root.

import { Command } from 'commander';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  projectRoot: '',
  sessionId: 'sid-default',
  throwProject: false,
  throwSession: false,
  reconcileInputs: [] as Array<Record<string, unknown>>,
  reconcileResult: {
    hostRoot: '/host',
    findings: [],
    unmanaged: []
  } as Record<string, unknown>,
  reconcileThrows: null as string | null
}));

vi.mock('../../../../src/cli/commands/worktree-lease-commands.js', () => ({
  resolveProjectRoot: (options: { project?: string }) => {
    if (control.throwProject) throw new Error('project resolve boom');
    return options.project ?? control.projectRoot;
  },
  resolveSessionId: (options: { session?: string }) => {
    if (control.throwSession) throw new Error('session resolve boom');
    return options.session !== undefined && options.session.length > 0
      ? options.session
      : control.sessionId;
  }
}));

vi.mock('../../../../src/services/worktree/host-worktree-reconciler.js', () => ({
  reconcileHostWorktrees: (input: Record<string, unknown>) => {
    control.reconcileInputs.push(input);
    if (control.reconcileThrows !== null) throw new Error(control.reconcileThrows);
    return control.reconcileResult;
  }
}));

import {
  registerWorktreeAuthReconcileCommand,
  registerWorktreeAuthRevokeCommand,
  registerWorktreeAuthStatusCommand
} from '../../../../src/cli/commands/worktree-auth-manage-commands.js';
import {
  worktreeAuthFilePath,
  writeAuthorization,
  type WorktreeAuthorization
} from '../../../../src/services/hooks/worktree-authorization-gate.js';

declareDimensions('tests/unit/cli/commands/worktree-auth-manage-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-wt-auth-manage-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.projectRoot = ws.path;
  control.sessionId = 'sid-default';
  control.throwProject = false;
  control.throwSession = false;
  control.reconcileInputs = [];
  control.reconcileResult = { hostRoot: '/host', findings: [], unmanaged: [] };
  control.reconcileThrows = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runAuth(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const auth = program.command('auth');
  registerWorktreeAuthReconcileCommand(auth, io);
  registerWorktreeAuthRevokeCommand(auth, io);
  registerWorktreeAuthStatusCommand(auth, io);
  process.exitCode = 0;
  await program.parseAsync(['auth', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function grant(overrides: Partial<WorktreeAuthorization> = {}): WorktreeAuthorization {
  return {
    operation: 'git-worktree',
    reason: 'user approved',
    promptHash: null,
    requestId: null,
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2999-01-01T00:00:00.000Z',
    consume: true,
    consumed: false,
    ...overrides
  };
}

describe('(render) reconcile-host envelopes', () => {
  it('when unmanaged entries exist with --host-root, should warn, forward hostRoot and exit 1', async () => {
    // given: a reconciler result with one unmanaged worktree
    // when: reconcile-host runs with --host-root, --project, --session and --json
    // then: the result and warning are printed and the exit code is 1
    control.reconcileResult = {
      hostRoot: '/custom/host',
      findings: [{ path: '/custom/host/agent-a', state: 'unleased' }],
      unmanaged: [{ path: '/custom/host/agent-a', state: 'unleased' }]
    };

    const { captured, exitCode } = await runAuth([
      'reconcile-host',
      '--session',
      'sid-1',
      '--project',
      '/proj',
      '--host-root',
      '/custom/host',
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(control.reconcileInputs).toEqual([
      { projectRoot: '/proj', sessionId: 'sid-1', hostRoot: '/custom/host' }
    ]);
    expect(envelopeOf(captured)).toMatchObject({
      ok: true,
      command: 'worktree.reconcile-host',
      warnings: ['1 host worktree(s) are outside Peaks lease governance.'],
      data: { sessionId: 'sid-1', projectRoot: '/proj', hostRoot: '/custom/host' }
    });
  });

  it('when no unmanaged entries exist without --json, should print the data and omit hostRoot', async () => {
    // given: a reconciler result with no findings
    // when: reconcile-host runs without --host-root or --json
    // then: hostRoot is omitted from the input, warnings stay empty and exit is 0
    const { captured, exitCode } = await runAuth([
      'reconcile-host',
      '--session',
      'sid-2',
      '--project',
      '/proj'
    ]);

    expect(exitCode).toBe(0);
    expect(control.reconcileInputs).toHaveLength(1);
    const input = control.reconcileInputs[0] ?? {};
    expect(input).toMatchObject({ projectRoot: '/proj', sessionId: 'sid-2' });
    expect('hostRoot' in input).toBe(false);
    expect(JSON.parse(captured.text())).toMatchObject({
      sessionId: 'sid-2',
      projectRoot: '/proj',
      hostRoot: '/host'
    });
    expect(captured.stderrText()).toBe('');
  });
});

describe('(behavior) revoke grant cleanup', () => {
  it('when unconsumed grants exist, should remove them and report counts in both modes', async () => {
    // given: two unconsumed grants for a session in the temp project
    // when: revoke runs with --json and then again without it
    // then: the first clears both, deletes the file, and the second reports zero
    const sid = 'sid-revoke';
    writeAuthorization(ws.path, sid, grant());
    writeAuthorization(ws.path, sid, grant({ reason: 'second' }));

    const first = await runAuth(['revoke', '--session', sid, '--project', ws.path, '--json']);
    expect(first.exitCode).toBe(0);
    expect(envelopeOf(first.captured)).toMatchObject({
      ok: true,
      command: 'worktree.auth.revoke',
      data: { sessionId: sid, projectRoot: ws.path, removed: 2 },
      nextActions: ['Cleared 2 grant(s). The PreToolUse gate now fail-closes again.']
    });
    expect(existsSync(worktreeAuthFilePath(ws.path, sid))).toBe(false);

    const second = await runAuth(['revoke', '--session', sid, '--project', ws.path]);
    expect(second.exitCode).toBe(0);
    expect(second.captured.text()).toContain('"removed": 0');
    expect(second.captured.text()).toContain(
      'next: No grants to clear. The gate is already fail-closed.'
    );
  });

  it('when the session id is not a path segment, should report REVOKE_FAILED in both modes', async () => {
    // given: a session id containing a slash
    // when: revoke runs with and without --json
    // then: both report REVOKE_FAILED with exit 1
    const jsonRun = await runAuth([
      'revoke',
      '--session',
      'bad/sid',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.auth.revoke',
      code: 'REVOKE_FAILED',
      data: {},
      nextActions: ['Re-run after fixing the failure (see cause in the error message).']
    });
    expect(envelopeOf(jsonRun.captured).message).toContain('Invalid session id');

    const textRun = await runAuth(['revoke', '--session', 'bad/sid', '--project', ws.path]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('REVOKE_FAILED:');
    expect(textRun.captured.stderrText()).toContain(
      '- Re-run after fixing the failure (see cause in the error message).'
    );
  });
});

describe('(integration) status grant inspection', () => {
  it('when no grant file exists, should report no grants in both output modes', async () => {
    // given: a session with no worktree-auth.json
    // when: status runs with --json and then without it
    // then: both report an empty grant list and a null file with exit 0
    const jsonRun = await runAuth([
      'status',
      '--session',
      'sid-none',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(0);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: true,
      command: 'worktree.auth.status',
      data: { sessionId: 'sid-none', projectRoot: ws.path, grants: [], file: null },
      nextActions: [
        'No grants on file. The PreToolUse gate will fail-close on worktree-mutating tool calls.'
      ]
    });

    const textRun = await runAuth(['status', '--session', 'sid-none', '--project', ws.path]);
    expect(textRun.exitCode).toBe(0);
    expect(textRun.captured.text()).toContain('"grants": []');
    expect(textRun.captured.text()).toContain('next: No grants on file.');
  });

  it('when expired and live grants exist, should mark expiry and count still-valid grants', async () => {
    // given: one expired and one live grant for a session
    // when: status runs with --json and then without it
    // then: the grants carry expired flags and the action counts one still valid
    const sid = 'sid-grants';
    writeAuthorization(ws.path, sid, grant({ expiresAt: '2020-01-01T00:00:00.000Z' }));
    writeAuthorization(ws.path, sid, grant({ expiresAt: '2999-01-01T00:00:00.000Z' }));

    const jsonRun = await runAuth(['status', '--session', sid, '--project', ws.path, '--json']);
    expect(jsonRun.exitCode).toBe(0);
    const envelope = envelopeOf(jsonRun.captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'worktree.auth.status',
      data: {
        sessionId: sid,
        projectRoot: ws.path,
        file: `.peaks/_runtime/${sid}/worktree-auth.json`
      },
      nextActions: ['2 grant(s) recorded. 1 still valid.']
    });
    const grants = envelope.data['grants'] as Array<Record<string, unknown>>;
    expect(grants.map((item) => item['expired'])).toEqual([true, false]);

    const textRun = await runAuth(['status', '--session', sid, '--project', ws.path]);
    expect(textRun.exitCode).toBe(0);
    expect(textRun.captured.text()).toContain('"expired": true');
    expect(textRun.captured.text()).toContain('"expired": false');
    expect(textRun.captured.text()).toContain('next: 2 grant(s) recorded. 1 still valid.');
  });
});

describe('(a11y) failure envelopes and exit codes', () => {
  it('when the auth file is malformed, should report FILE_INVALID in both modes', async () => {
    // given: a malformed worktree-auth.json on disk
    // when: status runs with --json and then without it
    // then: both report FILE_INVALID, print both security hints and exit 1
    const sid = 'sid-bad-file';
    const path = worktreeAuthFilePath(ws.path, sid);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{not-json', 'utf8');

    const jsonRun = await runAuth(['status', '--session', sid, '--project', ws.path, '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.auth.status',
      code: 'FILE_INVALID',
      data: { sessionId: sid },
      nextActions: [
        'Delete the malformed worktree-auth.json and re-grant.',
        'For security, the gate never fails open on a malformed grant file.'
      ]
    });
    const message = envelopeOf(jsonRun.captured).message ?? '';
    expect(message).toContain('invalid JSON');

    const textRun = await runAuth(['status', '--session', sid, '--project', ws.path]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('FILE_INVALID:');
    expect(textRun.captured.stderrText()).toContain(
      '- Delete the malformed worktree-auth.json and re-grant.'
    );
    expect(textRun.captured.stderrText()).toContain(
      '- For security, the gate never fails open on a malformed grant file.'
    );
  });

  it('when reconcile-host throws, should report HOST_WORKTREE_RECONCILE_FAILED in both modes', async () => {
    // given: the host reconciler throwing an error
    // when: reconcile-host runs with and without --json
    // then: both report the code with session/project data and exit 1
    control.reconcileThrows = 'reconcile boom';

    const jsonRun = await runAuth([
      'reconcile-host',
      '--session',
      'sid-fail',
      '--project',
      '/proj',
      '--json'
    ]);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.reconcile-host',
      code: 'HOST_WORKTREE_RECONCILE_FAILED',
      message: 'reconcile boom',
      data: { sessionId: 'sid-fail', projectRoot: '/proj' }
    });

    const textRun = await runAuth([
      'reconcile-host',
      '--session',
      'sid-fail',
      '--project',
      '/proj'
    ]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain(
      'HOST_WORKTREE_RECONCILE_FAILED: reconcile boom'
    );
  });

  it('when project resolution throws, should report STATUS_FAILED in both modes', async () => {
    // given: resolveProjectRoot throwing
    // when: status runs with and without --json
    // then: both report STATUS_FAILED with exit 1
    control.throwProject = true;

    const jsonRun = await runAuth(['status', '--project', ws.path, '--json']);
    expect(jsonRun.exitCode).toBe(1);
    expect(envelopeOf(jsonRun.captured)).toMatchObject({
      ok: false,
      command: 'worktree.auth.status',
      code: 'STATUS_FAILED',
      message: 'project resolve boom',
      data: {},
      nextActions: ['Re-run after fixing the failure (see cause in the error message).']
    });

    const textRun = await runAuth(['status', '--project', ws.path]);
    expect(textRun.exitCode).toBe(1);
    expect(textRun.captured.stderrText()).toContain('STATUS_FAILED: project resolve boom');
    expect(textRun.captured.stderrText()).toContain(
      '- Re-run after fixing the failure (see cause in the error message).'
    );
  });
});
