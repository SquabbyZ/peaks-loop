// tests/unit/cli/commands/hooks-install-statusline-and-git-hook.test.ts
//
// `peaks hooks install` is the one setup command a consumer runs. A downstream
// report showed a project with no status bar at all, and another where commits
// never refreshed the codegraph index — both because setup needed a second,
// remembered verb. These tests pin the two extras on the command itself.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { registerHooksCommands } from '~/src/cli/commands/hooks-commands';
import { makeCapturedIo } from '../../_setup/io.js';

const roots: string[] = [];

function gitRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-cli-hooks-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  return root;
}

async function runHooks(
  verb: 'install' | 'uninstall',
  args: readonly string[],
  projectRoot: string
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerHooksCommands(program, io);
  await program.parseAsync([
    'node',
    'peaks',
    'hooks',
    verb,
    '--ide',
    'claude-code',
    '--project',
    projectRoot,
    '--json',
    ...args
  ]);
  return JSON.parse(captured.text()) as { ok: boolean; data: Record<string, unknown> };
}

const hookPath = (root: string): string => join(root, '.git', 'hooks', 'post-commit');
const settingsPath = (root: string): string => join(root, '.claude', 'settings.json');

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('hooks install — setup extras', () => {
  it('when a fresh git repo is installed, should write the statusLine entry and the managed hook', async () => {
    // given: a fresh git repository with no peaks setup
    // when: the project-scoped install runs
    // then: the statusLine entry and the codegraph post-commit block both exist
    const root = gitRepo();
    const result = await runHooks('install', [], root);
    expect(result.ok).toBe(true);
    const settings = JSON.parse(readFileSync(settingsPath(root), 'utf8')) as {
      statusLine?: { command?: string };
    };
    expect(settings.statusLine?.command).toBe('peaks statusline');
    const hook = readFileSync(hookPath(root), 'utf8');
    expect(hook).toContain('# >>> peaks codegraph post-commit >>>');
    expect(hook).toContain('peaks codegraph index --project . --quiet');
  });

  it('when the install is a dry run, should write neither the settings entry nor the hook', async () => {
    // given: a fresh git repository with no peaks setup
    // when: the install runs with --dry-run
    // then: it reports the plan and writes no file
    const root = gitRepo();
    const result = await runHooks('install', ['--dry-run'], root);
    expect(result.ok).toBe(true);
    expect(existsSync(settingsPath(root))).toBe(false);
    expect(existsSync(hookPath(root))).toBe(false);
  });

  it('when the tree is uninstalled, should remove both setup extras', async () => {
    // given: a repository the install just set up
    // when: the uninstall runs
    // then: the hook file and the statusLine entry are gone
    const root = gitRepo();
    await runHooks('install', [], root);
    const result = await runHooks('uninstall', [], root);
    expect(result.ok).toBe(true);
    expect(existsSync(hookPath(root))).toBe(false);
    const settings = JSON.parse(readFileSync(settingsPath(root), 'utf8')) as {
      statusLine?: unknown;
    };
    expect(settings.statusLine).toBeUndefined();
  });
});
