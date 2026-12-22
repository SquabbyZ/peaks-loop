// tests/unit/cli/commands/statusline-install-command.test.ts
//
// `runStatuslineInstall` — project vs global scope, dry-run vs apply, conflict
// warnings, next actions, force forwarding and the failure envelope. The
// settings service is wrapped so mocked outcomes drive every branch while one
// real project-scope test verifies the file actually written under a temp dir.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  planResult: null as unknown,
  applyResult: null as unknown,
  planError: null as unknown,
  applyError: null as unknown
}));

vi.mock(
  '../../../../src/services/skills/statusline-settings-service.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/skills/statusline-settings-service.js')
      >();
    return {
      ...actual,
      planStatusLineInstall: (...args: Parameters<typeof actual.planStatusLineInstall>) => {
        if (control.planError !== null) throw control.planError;
        if (control.planResult !== null) {
          return control.planResult as ReturnType<typeof actual.planStatusLineInstall>;
        }
        return actual.planStatusLineInstall(...args);
      },
      applyStatusLineInstall: (...args: Parameters<typeof actual.applyStatusLineInstall>) => {
        if (control.applyError !== null) throw control.applyError;
        if (control.applyResult !== null) {
          return control.applyResult as ReturnType<typeof actual.applyStatusLineInstall>;
        }
        return actual.applyStatusLineInstall(...args);
      }
    };
  }
);

import { runStatuslineInstall } from '../../../../src/cli/commands/statusline-install-command.js';
import type { InstallOptions } from '../../../../src/cli/commands/statusline-command-shared.js';

declareDimensions('tests/unit/cli/commands/statusline-install-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.planResult = null;
  control.applyResult = null;
  control.planError = null;
  control.applyError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProjectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-statusline-install-'));
  roots.push(root);
  return root;
}

function plan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scope: 'project',
    settingsPath: '/tmp/project/.claude/settings.json',
    exists: false,
    alreadyInstalled: false,
    conflict: false,
    conflictCommand: null,
    desiredCommand: 'peaks statusline',
    ...overrides
  };
}

function runInstall(options: InstallOptions): { captured: CapturedIo; exitCode: number } {
  const { io, captured } = makeCapturedIo();
  runStatuslineInstall(io, options);
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) dry-run install', () => {
  it('when dry-run has no conflict, should emit the plan without warnings', () => {
    // given: a project-scoped dry-run whose plan has no conflict
    // when: the install handler runs with --json
    // then: the envelope reports dryRun true, applied false and matching IDE
    control.planResult = plan();
    const { captured, exitCode } = runInstall({
      dryRun: true,
      project: '/tmp/project',
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('statusline.install');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.data).toMatchObject({
      scope: 'project',
      ide: 'claude-code',
      applied: false,
      dryRun: true
    });
  });

  it('when dry-run finds a conflicting command, should warn in human mode', () => {
    // given: a global-scoped dry-run with an existing non-Peaks statusLine
    // when: the install handler runs without --json
    // then: the warning is printed to stderr and the plan goes to stdout
    control.planResult = plan({ scope: 'global', conflict: true, conflictCommand: 'other-cmd' });
    const { captured, exitCode } = runInstall({
      global: true,
      dryRun: true,
      ide: 'claude-code'
    });

    expect(exitCode).toBe(0);
    expect(captured.stderr.join('\n')).toContain(
      'warning: An existing statusLine command is set: other-cmd. Rerun with --force to overwrite.'
    );
    expect((JSON.parse(captured.text()) as Record<string, unknown>)['dryRun']).toBe(true);
  });
});

describe('(behavior) apply install', () => {
  it('when the install applies cleanly, should forward options and suggest a restart', () => {
    // given: an apply result that succeeded with force enabled
    // when: the install handler runs with --json
    // then: the envelope carries applied true, the restart action and dryRun false
    control.applyResult = { ...plan(), applied: true };
    const { captured, exitCode } = runInstall({
      project: '/tmp/project',
      force: true,
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([
      'Restart the IDE (or reload the workspace) so the status line takes effect'
    ]);
    expect(envelope.data).toMatchObject({ applied: true, dryRun: false, ide: 'claude-code' });
  });

  it('when a conflicting statusLine is not applied, should warn and offer no restart', () => {
    // given: an unapplied conflict result in human mode
    // when: the install handler runs
    // then: the conflict warning is on stderr and stdout carries the data JSON
    control.applyResult = {
      ...plan(),
      conflict: true,
      conflictCommand: 'other-cmd',
      applied: false
    };
    const { captured, exitCode } = runInstall({
      project: '/tmp/project',
      ide: 'claude-code'
    });

    expect(exitCode).toBe(0);
    expect(captured.stderr.join('\n')).toContain(
      'warning: An existing statusLine command is set: other-cmd. Rerun with --force to overwrite.'
    );
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data['applied']).toBe(false);
  });

  it('when the install is already installed, should report applied false with no warning', () => {
    // given: a result that was already installed (no conflict, not applied)
    // when: the install handler runs with --json
    // then: warnings and next actions are both empty
    control.applyResult = { ...plan(), alreadyInstalled: true, applied: false };
    const { captured, exitCode } = runInstall({
      project: '/tmp/project',
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([]);
    expect(envelope.data).toMatchObject({ alreadyInstalled: true, applied: false });
  });

  it('when the settings service throws, should emit STATUSLINE_INSTALL_FAILED in JSON', () => {
    // given: applyStatusLineInstall throwing on a project-scope install
    // when: the install handler runs with --json
    // then: the failure envelope carries the scope, ide and message, exit code 1
    control.applyError = new Error('settings unwritable');
    const { captured, exitCode } = runInstall({
      project: '/tmp/project',
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(1);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'statusline.install',
      code: 'STATUSLINE_INSTALL_FAILED',
      message: 'settings unwritable',
      data: { scope: 'project', ide: 'claude-code', applied: false },
      nextActions: ['settings unwritable']
    });
  });

  it('when the settings service throws, should print the failure on stderr in human mode', () => {
    // given: a global-scope install whose plan throws without --json
    // when: the install handler runs
    // then: stderr names the failure code and message and exit code is 1
    control.planError = new Error('boom');
    const { captured, exitCode } = runInstall({
      global: true,
      dryRun: true,
      ide: 'claude-code'
    });

    expect(exitCode).toBe(1);
    expect(captured.stderr.join('\n')).toContain('STATUSLINE_INSTALL_FAILED: boom');
  });
});

describe('(integration) real project-scope install', () => {
  it('when a temp project is installed for real, should write the statusLine entry', () => {
    // given: a fresh temp project root with no settings file
    // when: the install handler applies to it without mocked results
    // then: .claude/settings.json contains the Peaks statusLine command
    const root = makeProjectRoot();
    const settingsPath = join(root, '.claude', 'settings.json');
    const { captured, exitCode } = runInstall({
      project: root,
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(0);
    expect(existsSync(settingsPath)).toBe(true);
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      statusLine?: { command?: string };
    };
    expect(settings.statusLine?.command).toBe('peaks statusline');
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ applied: true, dryRun: false });
  });

  it('when the same temp project is installed twice, should stay idempotent', () => {
    // given: a temp project that already has the Peaks statusLine
    // when: the install handler runs again
    // then: it reports alreadyInstalled true and applied false
    const root = makeProjectRoot();
    runInstall({ project: root, ide: 'claude-code', json: true });
    const { captured, exitCode } = runInstall({
      project: root,
      ide: 'claude-code',
      json: true
    });

    expect(exitCode).toBe(0);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ alreadyInstalled: true, applied: false });
  });
});
