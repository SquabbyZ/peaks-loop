// tests/unit/cli/commands/hooks-status-command.test.ts
//
// `peaks hooks status` through its registered Commander command: reading the
// actual on-disk hook entries from shared and machine-local settings, the
// on-disk permissions.deny block shapes, global scope under a mocked home,
// unsupported IDE warnings and the HOOKS_STATUS_FAILED failure envelope.

import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/hooks-status-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const homeControl = vi.hoisted(() => ({ dir: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    homedir: () => (homeControl.dir.length > 0 ? homeControl.dir : actual.homedir())
  };
});

import { registerHooksStatusCommand } from '../../../../src/cli/commands/hooks-status-command.js';
import {
  applyHookInstall,
  listSuperpowersDenyEntries,
  readInstalledEntriesFromSettings
} from '../../../../src/services/skills/hooks-settings-service.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
  envelope: Envelope;
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function sharedSettingsPath(root: string): string {
  return join(root, '.claude', 'settings.json');
}

function localSettingsPath(root: string): string {
  return join(root, '.claude', 'settings.local.json');
}

function writeSettingsFile(root: string, fileName: string, value: unknown): string {
  const filePath = join(root, '.claude', fileName);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
  return filePath;
}

async function runStatus(args: readonly string[]): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const hooks = new Command('hooks');
  hooks.exitOverride();
  registerHooksStatusCommand(hooks, io);
  await hooks.parseAsync(['status', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-hooks-status-');
  homeControl.dir = ws.path;
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  homeControl.dir = '';
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) hooks status registration and installed entries', () => {
  it('when hooks status is registered, should expose its documented options', () => {
    // given: a fresh hooks parent command
    // when: registerHooksStatusCommand attaches status
    // then: status lists global, project, ide and json flags
    const { io } = makeCapturedIo();
    const hooks = new Command('hooks');
    registerHooksStatusCommand(hooks, io);
    const status = hooks.commands.find((command) => command.name() === 'status');
    expect(status?.options.map((option) => option.long)).toEqual([
      '--global',
      '--project',
      '--ide',
      '--json'
    ]);
    expect(status?.description()).toBe('Report which peaks-managed hook entries are installed.');
  });

  it('when claude-code project hooks are installed, should report entries from both files', async () => {
    // given: a project with a real claude-code hook install written to disk
    // when: hooks status runs with --json
    // then: entries combine shared and local settings, deny state matches the files and warnings stay empty
    applyHookInstall('project', ws.path, { ide: 'claude-code' });
    const shared = JSON.parse(readFileSync(sharedSettingsPath(ws.path), 'utf8')) as Record<
      string,
      unknown
    >;
    const local = JSON.parse(readFileSync(localSettingsPath(ws.path), 'utf8')) as Record<
      string,
      unknown
    >;
    const expectedEntries = [
      ...readInstalledEntriesFromSettings(shared, 'claude-code'),
      ...readInstalledEntriesFromSettings(local, 'claude-code')
    ];
    const run = await runStatus(['--project', ws.path, '--ide', 'claude-code', '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(expectedEntries.length).toBeGreaterThan(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'hooks.status',
      data: {
        scope: 'project',
        ide: 'claude-code',
        settingsPath: sharedSettingsPath(ws.path),
        localSettingsPath: localSettingsPath(ws.path),
        exists: true,
        localExists: true,
        supportsHooks: true,
        installed: true,
        entries: expectedEntries,
        permissionsDenyEntries: listSuperpowersDenyEntries()
      },
      warnings: []
    });
    const permissions = shared.permissions as { deny?: unknown[] };
    expect(run.envelope.data.permissionsDenyOnDisk).toEqual(
      (permissions.deny ?? []).filter((entry): entry is string => typeof entry === 'string')
    );
  });

  it('when the settings file is absent, should report no entries and exists false', async () => {
    // given: a fresh workspace with no .claude settings directory
    // when: hooks status runs with --json
    // then: both existence flags are false and listeners are empty
    const run = await runStatus(['--project', ws.path, '--ide', 'claude-code', '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'hooks.status',
      data: {
        scope: 'project',
        settingsPath: sharedSettingsPath(ws.path),
        localSettingsPath: localSettingsPath(ws.path),
        exists: false,
        localExists: false,
        supportsHooks: true,
        installed: false,
        entries: [],
        permissionsDenyOnDisk: []
      },
      warnings: []
    });
  });

  it('when permissions.deny has malformed shapes, should keep only string entries', async () => {
    // given: settings files whose permissions block takes each malformed and valid shape
    // when: hooks status runs for each shape
    // then: malformed values collapse to empty and mixed arrays keep only string entries
    const cases: Array<{ settings: Record<string, unknown>; expected: string[] }> = [
      { settings: { permissions: null }, expected: [] },
      { settings: { permissions: [] }, expected: [] },
      { settings: { permissions: 'not-an-object' }, expected: [] },
      { settings: { permissions: { deny: 'not-an-array' } }, expected: [] },
      {
        settings: { permissions: { deny: [1, null, { x: 1 }, 'UseSkill(kept)'] } },
        expected: ['UseSkill(kept)']
      },
      {
        settings: { permissions: { deny: ['First', 'Second'] } },
        expected: ['First', 'Second']
      }
    ];
    for (const entry of cases) {
      writeSettingsFile(ws.path, 'settings.json', entry.settings);
      const run = await runStatus(['--project', ws.path, '--ide', 'claude-code', '--json']);
      expect(run.exitCode).toBe(0);
      expect(run.envelope.data.permissionsDenyOnDisk).toEqual(entry.expected);
    }
  });
});

describe('(render) and (integration) hooks status scopes and failures', () => {
  it('when --global is used, should inspect home settings and omit local settings path', async () => {
    // given: a home directory carrying a claude-code settings file with a deny entry
    // when: hooks status runs with --global
    // then: the global scope reports the home file and no local settings path
    writeSettingsFile(ws.path, 'settings.json', {
      permissions: { deny: ['GlobalDeny'] },
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] }
    });
    const run = await runStatus(['--global', '--ide', 'claude-code', '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'hooks.status',
      data: {
        scope: 'global',
        settingsPath: sharedSettingsPath(ws.path),
        exists: true,
        supportsHooks: true,
        entries: [],
        permissionsDenyOnDisk: ['GlobalDeny']
      },
      warnings: []
    });
    expect(run.envelope.data).not.toHaveProperty('localSettingsPath');
  });

  it('when the IDE cannot host hooks, should report supportsHooks false with a warning', async () => {
    // given: the qoder IDE which has no HOOK_COMMAND_BY_IDE entry
    // when: hooks status runs for qoder
    // then: the query exits 0 with supportsHooks false and a warning naming the IDE
    const run = await runStatus(['--project', ws.path, '--ide', 'qoder', '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'hooks.status',
      data: { scope: 'project', ide: 'qoder', supportsHooks: false, installed: false, entries: [] },
      warnings: [
        "IDE 'qoder' cannot host peaks hooks (no HOOK_COMMAND_BY_IDE entry); nothing can be installed for it, which is why none is."
      ]
    });
    expect(run.envelope.data).not.toHaveProperty('localSettingsPath');
  });

  it('when the settings file is malformed JSON, should fail HOOKS_STATUS_FAILED and exit 1', async () => {
    // given: a .claude/settings.json file holding invalid JSON
    // when: hooks status runs with --json
    // then: the failure envelope names hooks.status, keeps scope and ide and exits 1
    const filePath = sharedSettingsPath(ws.path);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, 'not json at all', 'utf8');
    const run = await runStatus(['--project', ws.path, '--ide', 'claude-code', '--json']);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stderr).toEqual([]);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'hooks.status',
      code: 'HOOKS_STATUS_FAILED',
      data: { scope: 'project', ide: 'claude-code' },
      warnings: []
    });
    expect(run.envelope.message ?? '').toContain('not valid JSON');
    expect(run.envelope.nextActions).toHaveLength(1);
    expect(run.envelope.nextActions?.[0]).toContain('not valid JSON');
  });

  it('when --project is omitted inside a git root, should resolve that root', async () => {
    // given: the temp workspace carries a .git directory and an empty settings file
    // when: hooks status runs without --project
    // then: the reported settings path lives in the workspace
    mkdirSync(join(ws.path, '.git'));
    writeSettingsFile(ws.path, 'settings.json', {});
    const run = await runStatus(['--ide', 'claude-code', '--json']);
    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      data: {
        scope: 'project',
        settingsPath: sharedSettingsPath(ws.path),
        exists: true,
        entries: [],
        permissionsDenyOnDisk: []
      }
    });
  });
});
