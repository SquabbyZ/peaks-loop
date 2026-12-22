// tests/unit/services/hooks/auto-compact-hook-install.test.ts
//
// The auto-compact PreToolUse hook installer and remover. Covers install /
// already-installed / updated / removed / absent transitions, preservation of
// unrelated entries and top-level keys, malformed and non-object settings
// files, the shell-key branch, and the default vs explicit settings paths.
//
// Dimensions covered:
//   - behavior:    action transitions, idempotency, migration and filtering
//   - render:      the written JSON shape, shell key presence and formatting
//   - integration: real settings files under temporary project roots
// Omitted:
//   - a11y: machine-facing settings JSON; no human-facing message surface

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/hooks/auto-compact-hook-install.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'machine-facing settings JSON; no human-facing message surface'
    }
  ]
);

const hookState = vi.hoisted(() => ({ shell: 'powershell' as string | undefined }));

vi.mock('../../../../src/services/skills/hooks-codegate-superpowers.js', () => ({
  resolveHookShell: () => hookState.shell
}));

import {
  AUTO_COMPACT_HOOK_COMMAND,
  AUTO_COMPACT_HOOK_MATCHER,
  AUTO_COMPACT_HOOK_SETTINGS_PATH,
  installAutoCompactHook,
  removeAutoCompactHook
} from '../../../../src/services/hooks/auto-compact-hook-install.js';

type HookHandler = { type: string; command: string; shell?: string };
type HookEntry = { matcher: string; hooks?: HookHandler[] };
type SettingsFile = {
  permissions?: unknown;
  hooks?: { PreToolUse?: HookEntry[] };
};

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-auto-compact-'));
  roots.push(root);
  return root;
}

function settingsAt(root: string): string {
  return join(root, AUTO_COMPACT_HOOK_SETTINGS_PATH);
}

function writeRaw(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

function readSettings(path: string): SettingsFile {
  return JSON.parse(readFileSync(path, 'utf8')) as SettingsFile;
}

function entry(command = AUTO_COMPACT_HOOK_COMMAND): HookEntry {
  return {
    matcher: AUTO_COMPACT_HOOK_MATCHER,
    hooks: [{ type: 'command', command, shell: 'powershell' }]
  };
}

beforeEach(() => {
  hookState.shell = 'powershell';
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('behavior — install and remove transitions', () => {
  it('when the hook is absent, should install it once and then report already-installed', () => {
    // given: a temp project with no settings file
    // when: the hook is installed twice
    // then: the first installs and the second is a no-op that preserves the bytes
    const root = makeRoot();
    const first = installAutoCompactHook({ projectRoot: root });
    const afterFirst = readFileSync(settingsAt(root), 'utf8');
    const second = installAutoCompactHook({ projectRoot: root });
    expect(first).toEqual({ action: 'installed', settingsPath: settingsAt(root) });
    expect(second).toEqual({ action: 'already-installed', settingsPath: settingsAt(root) });
    expect(readFileSync(settingsAt(root), 'utf8')).toBe(afterFirst);
  });

  it('when an existing matcher entry has a stale command, should update it and keep other entries', () => {
    // given: a settings file whose auto-compact entry still carries an old command
    // when: the hook is installed again
    // then: it is reported as updated, the command is repaired and the other entry survives
    const root = makeRoot();
    const path = settingsAt(root);
    const other = { matcher: 'Edit', hooks: [{ type: 'command', command: 'other-hook' }] };
    writeRaw(
      path,
      JSON.stringify({
        permissions: { allow: ['Bash'] },
        hooks: { PreToolUse: [other, entry('peaks code auto-compact')] }
      })
    );
    const result = installAutoCompactHook({ projectRoot: root });
    expect(result.action).toBe('updated');
    const written = readSettings(path);
    const entries = written.hooks?.PreToolUse ?? [];
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual(other);
    expect(entries[1]?.hooks?.[0]?.command).toBe(AUTO_COMPACT_HOOK_COMMAND);
    expect(entries[1]?.hooks?.[0]?.shell).toBe('powershell');
  });

  it('when the matching entry has missing or empty hooks, should treat it as stale and repair it', () => {
    // given: two stale entries, one with hooks omitted and one with an empty hooks list
    // when: an entry with no hooks is installed over
    // then: it is updated to the current single command hook
    const root = makeRoot();
    const path = settingsAt(root);
    writeRaw(
      path,
      JSON.stringify({ hooks: { PreToolUse: [{ matcher: AUTO_COMPACT_HOOK_MATCHER }] } })
    );
    const noHooks = installAutoCompactHook({ projectRoot: root });
    expect(noHooks.action).toBe('updated');
    expect(readSettings(path).hooks?.PreToolUse?.[0]?.hooks).toHaveLength(1);
    writeRaw(
      path,
      JSON.stringify({ hooks: { PreToolUse: [{ matcher: AUTO_COMPACT_HOOK_MATCHER, hooks: [] }] } })
    );
    const emptyHooks = installAutoCompactHook({ projectRoot: root });
    expect(emptyHooks.action).toBe('updated');
    expect(readSettings(path).hooks?.PreToolUse?.[0]?.hooks?.[0]?.command).toBe(
      AUTO_COMPACT_HOOK_COMMAND
    );
  });

  it('when removing an installed hook beside another entry, should remove only the auto hook', () => {
    // given: a settings file with one unrelated entry and the auto-compact entry
    // when: the hook is removed twice
    // then: the first removes it, the second reports absent, and unrelated data survives
    const root = makeRoot();
    const path = settingsAt(root);
    const other = { matcher: 'Edit', hooks: [{ type: 'command', command: 'other-hook' }] };
    writeRaw(
      path,
      JSON.stringify({
        permissions: { allow: ['Bash'] },
        hooks: { PreToolUse: [other, entry()] }
      })
    );
    const first = removeAutoCompactHook({ projectRoot: root });
    const second = removeAutoCompactHook({ projectRoot: root });
    expect(first).toEqual({ action: 'removed', settingsPath: path });
    expect(second).toEqual({ action: 'absent', settingsPath: path });
    const written = readSettings(path);
    expect(written.hooks?.PreToolUse).toEqual([other]);
    expect(written.permissions).toEqual({ allow: ['Bash'] });
  });

  it('when the hook entry is absent but other entries exist, should report absent without rewriting', () => {
    // given: a settings file with only an unrelated PreToolUse entry
    // when: the auto hook is removed
    // then: nothing was removed and the file is byte-identical
    const root = makeRoot();
    const path = settingsAt(root);
    const text = JSON.stringify({
      hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'other' }] }] }
    });
    writeRaw(path, text);
    const result = removeAutoCompactHook({ projectRoot: root });
    expect(result.action).toBe('absent');
    expect(readFileSync(path, 'utf8')).toBe(text);
  });
});

describe('render — written settings JSON shape', () => {
  it('when the shell resolver returns a value, should include the shell key on the hook handler', () => {
    // given: a platform shell resolver that returns powershell
    // when: the hook is installed
    // then: the written handler carries the shell value
    const root = makeRoot();
    hookState.shell = 'powershell';
    installAutoCompactHook({ projectRoot: root });
    const handler = readSettings(settingsAt(root)).hooks?.PreToolUse?.[0]?.hooks?.[0];
    expect(handler).toEqual({
      type: 'command',
      command: AUTO_COMPACT_HOOK_COMMAND,
      shell: 'powershell'
    });
  });

  it('when the shell resolver returns undefined, should omit the shell key entirely', () => {
    // given: a platform shell resolver that returns no shell
    // when: the hook is installed
    // then: the handler has no shell property at all
    const root = makeRoot();
    hookState.shell = undefined;
    installAutoCompactHook({ projectRoot: root });
    const handler = readSettings(settingsAt(root)).hooks?.PreToolUse?.[0]?.hooks?.[0];
    expect(handler).toEqual({ type: 'command', command: AUTO_COMPACT_HOOK_COMMAND });
    expect(Object.prototype.hasOwnProperty.call(handler, 'shell')).toBe(false);
  });

  it('when written, should format with two-space JSON and a trailing newline', () => {
    // given: a temp project with pre-existing top-level permissions
    // when: the hook is installed
    // then: the raw file is two-space JSON ending in a newline and keeps permissions
    const root = makeRoot();
    const path = settingsAt(root);
    writeRaw(path, JSON.stringify({ permissions: { allow: ['Read'] } }));
    installAutoCompactHook({ projectRoot: root });
    const raw = readFileSync(path, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw).toBe(`${JSON.stringify(JSON.parse(raw), null, 2)}\n`);
    expect(readSettings(path).permissions).toEqual({ allow: ['Read'] });
    expect(readSettings(path).hooks?.PreToolUse?.[0]?.matcher).toBe(AUTO_COMPACT_HOOK_MATCHER);
  });
});

describe('integration — files, paths and malformed input', () => {
  it('when installed with the default path, should create the .claude directory under the project', () => {
    // given: a fresh temp project with no .claude directory
    // when: the hook is installed
    // then: the default path is created and exists
    const root = makeRoot();
    const path = join(root, '.claude', 'settings.local.json');
    const result = installAutoCompactHook({ projectRoot: root });
    expect(result.settingsPath).toBe(path);
    expect(existsSync(path)).toBe(true);
  });

  it('when an explicit settingsPath is given, should write there and leave the default untouched', () => {
    // given: a temp project and a custom nested settings path
    // when: the hook is installed and then removed at the custom path
    // then: only the custom path is used and the removal empties its hook list
    const root = makeRoot();
    const custom = join(root, 'custom', 'ide', 'settings.json');
    const installed = installAutoCompactHook({ projectRoot: root, settingsPath: custom });
    const removed = removeAutoCompactHook({ projectRoot: root, settingsPath: custom });
    expect(installed.settingsPath).toBe(custom);
    expect(installed.action).toBe('installed');
    expect(existsSync(custom)).toBe(true);
    expect(existsSync(join(root, '.claude'))).toBe(false);
    expect(removed).toEqual({ action: 'removed', settingsPath: custom });
  });

  it('when the settings file is malformed or not an object, should start fresh on install', () => {
    // given: five settings files with invalid JSON or non-object JSON values
    // when: the hook is installed over each file
    // then: the install succeeds and writes a valid object with the hook entry
    const values = ['{broken', 'null', '[]', '"text"', '42'];
    for (const value of values) {
      const root = makeRoot();
      const path = settingsAt(root);
      writeRaw(path, value);
      const result = installAutoCompactHook({ projectRoot: root });
      expect(result.action).toBe('installed');
      const written = readSettings(path);
      expect(written.hooks?.PreToolUse).toHaveLength(1);
      expect(written.hooks?.PreToolUse?.[0]?.matcher).toBe(AUTO_COMPACT_HOOK_MATCHER);
    }
  });

  it('when the settings file is malformed on remove, should treat it as absent', () => {
    // given: a settings file that is not valid JSON
    // when: the hook is removed
    // then: it is reported absent and the file is not overwritten
    const root = makeRoot();
    const path = settingsAt(root);
    writeRaw(path, '{broken');
    const result = removeAutoCompactHook({ projectRoot: root });
    expect(result.action).toBe('absent');
    expect(readFileSync(path, 'utf8')).toBe('{broken');
  });

  it('when a settings file lacks hooks or PreToolUse, should treat removal as absent', () => {
    // given: a settings file with neither hooks nor PreToolUse
    // when: the hook is removed
    // then: it reports absent and leaves the file unchanged
    const root = makeRoot();
    const path = settingsAt(root);
    const text = JSON.stringify({ permissions: { allow: ['Read'] } });
    writeRaw(path, text);
    const result = removeAutoCompactHook({ projectRoot: root });
    expect(result.action).toBe('absent');
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('when remove targets a missing settings file, should return absent', () => {
    // given: a temp project with no settings file
    // when: the hook is removed
    // then: it reports absent at the default settings path
    const root = makeRoot();
    const result = removeAutoCompactHook({ projectRoot: root });
    expect(result).toEqual({ action: 'absent', settingsPath: settingsAt(root) });
  });
});
