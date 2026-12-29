/**
 * Install / status / uninstall round-trip for the `PostToolUse` post-edit hook
 * entry, its `peaks hooks status` visibility, and the other IDE adapters staying
 * unchanged.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { registerHooksCommands } from '../../../src/cli/commands/hooks-commands.js';
import {
  HOOK_POST_EDIT_COMMAND,
  HOOK_POST_EDIT_EVENT,
  HOOK_POST_EDIT_MATCHER,
  HOOK_POST_EDIT_SENTINEL,
  hasHookSpec,
  resolveHookEntries,
  resolveLegacySentinels
} from '../../../src/services/skills/hooks-codegate-superpowers.js';
import { listAdapterIds } from '../../../src/services/ide/ide-registry.js';
import {
  applyHookInstall,
  readHookStatus,
  readInstalledEntriesFromSettings,
  removeHookInstall
} from '../../../src/services/skills/hooks-settings-service.js';

declareDimensions('tests/unit/hooks/post-edit-install.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type HookEntry = { matcher?: string; hooks?: Array<{ command?: string }> };

const roots: string[] = [];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-post-edit-install-'));
  roots.push(root);
  return root;
}

function settingsPath(root: string): string {
  return join(root, '.claude', 'settings.json');
}

function writeSettings(root: string, value: unknown): void {
  const path = settingsPath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8');
}

function readSettings(root: string): Record<string, unknown> {
  return JSON.parse(readFileSync(settingsPath(root), 'utf8')) as Record<string, unknown>;
}

function postToolUseEntries(root: string): HookEntry[] {
  const settings = readSettings(root) as { hooks?: { PostToolUse?: HookEntry[] } };
  return settings.hooks?.PostToolUse ?? [];
}

function findPostEdit(entries: HookEntry[]): HookEntry | undefined {
  return entries.find((entry) =>
    (entry.hooks ?? []).some((h) => String(h.command ?? '').includes(HOOK_POST_EDIT_SENTINEL))
  );
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('render — entry shape and status output', () => {
  it('when claude-code entries are resolved, should emit the PostToolUse entry once with the exact command', () => {
    // given: the canonical claude-code entry set
    // when: the post-edit entry is picked out
    // then: one entry, with event, matcher and command as specified
    const entries = resolveHookEntries('claude-code');
    const found = entries.filter((entry) => entry.sentinel === HOOK_POST_EDIT_SENTINEL);
    expect(found).toHaveLength(1);
    expect(found[0]?.event).toBe('PostToolUse');
    expect(found[0]?.event).toBe(HOOK_POST_EDIT_EVENT);
    expect(found[0]?.matcher).toBe(HOOK_POST_EDIT_MATCHER);
    expect(found[0]?.matcher).toBe('Edit|Write|MultiEdit');
    expect(found[0]?.command).toBe(HOOK_POST_EDIT_COMMAND);
    expect(found[0]?.command).toBe('peaks hooks post-edit --project "${CLAUDE_PROJECT_DIR}"');
    expect(found[0]?.machineLocal).toBeUndefined();
    expect(found[0]?.shell).toBeUndefined();
  });

  it('when hooks status reads the installed file, should report the post-edit entry', () => {
    // given: a project with a fresh claude-code install
    // when: installed entries are read from settings
    // then: the post-edit row is reported with its matcher and sentinel
    const root = makeProject();
    applyHookInstall('project', root, { ide: 'claude-code' });
    const entries = readInstalledEntriesFromSettings(readSettings(root), 'claude-code');
    expect(entries).toContainEqual({
      matcher: HOOK_POST_EDIT_MATCHER,
      sentinel: HOOK_POST_EDIT_SENTINEL
    });
    const status = readHookStatus('project', root, { ide: 'claude-code' });
    expect(status.installed).toBe(true);
  });
});

describe('behavior — install / status / uninstall round-trip', () => {
  it('when installed, should write the entry after the existing entries and preserve foreign hooks', () => {
    // given: a settings file with an existing foreign PostToolUse entry
    // when: the install runs and runs again
    // then: the entry is present, the foreign entry is preserved and the re-run is a no-op
    const root = makeProject();
    writeSettings(root, {
      hooks: {
        PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }]
      }
    });
    const first = applyHookInstall('project', root, { ide: 'claude-code' });
    const afterFirst = readFileSync(settingsPath(root), 'utf8');
    const second = applyHookInstall('project', root, { ide: 'claude-code' });
    const afterSecond = readFileSync(settingsPath(root), 'utf8');
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(afterSecond).toBe(afterFirst);
    const postToolUse = postToolUseEntries(root);
    expect(postToolUse.some((entry) => entry.matcher === 'Bash')).toBe(true);
    const postEdit = findPostEdit(postToolUse);
    expect(postEdit?.matcher).toBe('Edit|Write|MultiEdit');
    const settings = readSettings(root) as {
      hooks?: { PreToolUse?: HookEntry[] };
    };
    expect(
      (settings.hooks?.PreToolUse ?? []).some((entry) =>
        (entry.hooks ?? []).some((h) => String(h.command ?? '').includes('peaks code-gate'))
      )
    ).toBe(true);
  });

  it('when uninstalled, should remove the post-edit entry and keep foreign hooks', () => {
    // given: an installed project carrying a foreign PostToolUse entry
    // when: the uninstall runs
    // then: the peaks entry is gone, the foreign entry remains
    const root = makeProject();
    writeSettings(root, {
      hooks: {
        PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }]
      }
    });
    applyHookInstall('project', root, { ide: 'claude-code' });
    expect(findPostEdit(postToolUseEntries(root))).toBeDefined();
    const result = removeHookInstall('project', root, { ide: 'claude-code' });
    expect(result.removed).toBe(true);
    const postToolUse = postToolUseEntries(root);
    expect(findPostEdit(postToolUse)).toBeUndefined();
    expect(postToolUse.some((entry) => entry.matcher === 'Bash')).toBe(true);
    expect(
      readInstalledEntriesFromSettings(readSettings(root), 'claude-code').some(
        (entry) => entry.sentinel === HOOK_POST_EDIT_SENTINEL
      )
    ).toBe(false);
  });

  it('when every other adapter is resolved, should carry no post-edit entry', () => {
    // given: every hookable adapter other than claude-code
    // when: their entry sets are inspected
    // then: none carries the post-edit entry or sentinel
    const otherIdes = listAdapterIds().filter((ide) => ide !== 'claude-code' && hasHookSpec(ide));
    expect(otherIdes.length).toBeGreaterThan(0);
    for (const ide of otherIdes) {
      const entries = resolveHookEntries(ide);
      expect(
        entries.some((entry) => entry.sentinel === HOOK_POST_EDIT_SENTINEL),
        ide
      ).toBe(false);
      expect(
        entries.some((entry) => entry.event === 'PostToolUse'),
        ide
      ).toBe(false);
    }
  });

  it('when the install is uninstalled, should the sentinel be in the removal set', () => {
    // given: the legacy sentinel set for claude-code
    // when: the sentinel set is inspected
    // then: uninstall/status find the entry by its sentinel
    const sentinels = resolveLegacySentinels('claude-code');
    expect(sentinels).toContain(HOOK_POST_EDIT_SENTINEL);
  });
});

describe('integration — CLI registration', () => {
  it('when the hooks command is registered, should expose post-edit with --project and no default', () => {
    // given: the registered hooks command tree
    // when: the post-edit subcommand is looked up
    // then: it is registered with an optional --project that carries no default
    const { io } = makeCapturedIo();
    const program = new Command();
    registerHooksCommands(program, io);
    const hooks = program.commands.find((cmd) => cmd.name() === 'hooks');
    const postEdit = hooks?.commands.find((cmd) => cmd.name() === 'post-edit');
    expect(postEdit).toBeDefined();
    const project = postEdit?.options.find((opt) => opt.long === '--project');
    expect(project).toBeDefined();
    expect(project?.mandatory).toBe(false);
    expect(project?.defaultValue).toBeUndefined();
  });

  it('when the descriptions are read, should name the post-edit entry', () => {
    // given: the registered hooks command tree
    // when: parent, install and uninstall descriptions are read
    // then: all three name the post-edit entry
    const { io } = makeCapturedIo();
    const program = new Command();
    registerHooksCommands(program, io);
    const hooks = program.commands.find((cmd) => cmd.name() === 'hooks');
    const install = hooks?.commands.find((cmd) => cmd.name() === 'install');
    const uninstall = hooks?.commands.find((cmd) => cmd.name() === 'uninstall');
    expect(hooks?.description()).toContain(HOOK_POST_EDIT_SENTINEL);
    expect(install?.description()).toContain(HOOK_POST_EDIT_SENTINEL);
    expect(uninstall?.description()).toContain(HOOK_POST_EDIT_SENTINEL);
  });
});

describe('a11y — command help text', () => {
  it('when the post-edit help is rendered, should describe format-then-report and the exit code', () => {
    // given: the post-edit command as Commander holds it
    // when: its help is rendered
    // then: it says PostToolUse, format, stderr and exit 2
    const { io } = makeCapturedIo();
    const program = new Command();
    registerHooksCommands(program, io);
    const postEdit = program.commands
      .find((cmd) => cmd.name() === 'hooks')
      ?.commands.find((cmd) => cmd.name() === 'post-edit');
    const help = postEdit?.helpInformation() ?? '';
    expect(help).toContain('PostToolUse');
    expect(help).toMatch(/format/i);
    expect(help).toMatch(/stderr/i);
    expect(help).toMatch(/exit\s+2/);
  });
});
