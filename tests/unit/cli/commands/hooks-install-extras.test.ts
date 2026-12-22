// tests/unit/cli/commands/hooks-install-extras.test.ts
//
// The two setup extras `peaks hooks install` writes: the statusLine entry and
// the per-repository codegraph post-commit hook. Covers every description arm
// and the dry-run, apply, conflict, unsupported-adapter, malformed-settings,
// global-scope and non-git-repository paths against throwaway directories.
//
// Dimensions covered: render, behavior, integration, a11y.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { InstallContext } from '../../../../src/cli/commands/hooks-command-shared.js';
import {
  describeGitCodegraphHook,
  describeStatusLine,
  installExtras,
  type StatusLineSummary
} from '../../../../src/cli/commands/hooks-install-extras.js';
import type { GitCodegraphHookResult } from '../../../../src/services/hooks/git-codegraph-hook-service.js';

declareDimensions('tests/unit/cli/commands/hooks-install-extras.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeDir(git: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-hooks-extras-'));
  roots.push(root);
  if (git) execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  return root;
}

function ctx(root: string | undefined, extra: Partial<InstallContext> = {}): InstallContext {
  return {
    scope: 'project',
    projectRoot: root,
    ide: 'claude-code',
    skipProgress: false,
    ...extra
  };
}

const BASE_STATUS: StatusLineSummary = {
  supported: true,
  applied: false,
  alreadyInstalled: false,
  conflict: false,
  conflictCommand: null,
  settingsPath: null,
  error: null
};

function hookResult(
  status: GitCodegraphHookResult['status'],
  overrides: Partial<GitCodegraphHookResult> = {}
): GitCodegraphHookResult {
  return { status, hookPath: '/repo/.git/hooks/post-commit', note: null, ...overrides };
}

describe('(render) statusLine description branches', () => {
  it('when the statusLine summary is unsupported, should describe nothing', () => {
    // given: a summary whose adapter does not support statusLine
    // when: describeStatusLine renders it
    // then: it returns null so no status line is advertised
    expect(describeStatusLine({ ...BASE_STATUS, supported: false }, false)).toBeNull();
  });

  it('when the summary carries an error or conflict, should name the refusal reason', () => {
    // given: error and conflict summaries, including missing optional fields
    // when: describeStatusLine renders each
    // then: the error text wins, and conflict falls back to placeholder values
    expect(describeStatusLine({ ...BASE_STATUS, error: 'boom' }, true)).toBe(
      'statusLine NOT installed — boom'
    );
    expect(
      describeStatusLine(
        { ...BASE_STATUS, conflict: true, settingsPath: null, conflictCommand: null },
        false
      )
    ).toBe(
      'statusLine NOT installed — the settings file already carries a different command (unknown)'
    );
    expect(
      describeStatusLine(
        {
          ...BASE_STATUS,
          conflict: true,
          settingsPath: '/p/.claude/settings.json',
          conflictCommand: 'other-cmd'
        },
        true
      )
    ).toBe(
      'statusLine NOT installed — /p/.claude/settings.json already carries a different command (other-cmd)'
    );
  });

  it('when the entry is installed or planned, should render the settings path and tense', () => {
    // given: already-installed, dry-run and applied summaries
    // when: describeStatusLine renders each
    // then: each sentence names the settings path and matches the run mode
    const settingsPath = '/p/.claude/settings.json';
    expect(describeStatusLine({ ...BASE_STATUS, alreadyInstalled: true, settingsPath }, true)).toBe(
      `statusLine already installed in ${settingsPath}`
    );
    expect(describeStatusLine({ ...BASE_STATUS, settingsPath }, true)).toBe(
      `would install the statusLine entry in ${settingsPath}`
    );
    expect(describeStatusLine({ ...BASE_STATUS, applied: true, settingsPath }, false)).toBe(
      `Installed the statusLine entry in ${settingsPath}`
    );
  });
});

describe('(a11y) git codegraph hook description branches', () => {
  it('when the hook installs, should report dry-run and installed wording with optional notes', () => {
    // given: installed results with and without a note, in dry-run and apply modes
    // when: describeGitCodegraphHook renders them
    // then: the dry run says would install and the apply says installed with any note
    const path = '/repo/.git/hooks/post-commit';
    expect(describeGitCodegraphHook(hookResult('installed'), true)).toBe(
      `would install the codegraph post-commit hook at ${path}`
    );
    expect(describeGitCodegraphHook(hookResult('installed'), false)).toBe(
      `Installed the codegraph post-commit hook at ${path}`
    );
    expect(
      describeGitCodegraphHook(hookResult('installed', { note: 'kept existing hook' }), false)
    ).toBe(`Installed the codegraph post-commit hook at ${path} (kept existing hook)`);
  });

  it('when the hook fails or is external, should fall back to a default reason', () => {
    // given: failed and skipped-external results with and without notes
    // when: describeGitCodegraphHook renders them
    // then: each names the fallback reason when note is null
    expect(describeGitCodegraphHook(hookResult('failed'), false)).toBe(
      'codegraph post-commit hook NOT installed — unknown error'
    );
    expect(
      describeGitCodegraphHook(hookResult('failed', { note: 'permission denied' }), false)
    ).toBe('codegraph post-commit hook NOT installed — permission denied');
    expect(describeGitCodegraphHook(hookResult('skipped-external'), false)).toBe(
      'codegraph post-commit hook NOT installed — core.hooksPath is outside the project'
    );
    expect(
      describeGitCodegraphHook(hookResult('skipped-external', { note: 'shared hooks dir' }), false)
    ).toBe('codegraph post-commit hook NOT installed — shared hooks dir');
  });

  it('when the hook status needs no detail, should map the fixed lines', () => {
    // given: fixed-status results for all statuses that have fixed lines
    // when: describeGitCodegraphHook renders each
    // then: the status line is the exact fixed text and silent statuses return null
    expect(describeGitCodegraphHook(hookResult('already-current'), false)).toBe(
      'codegraph post-commit hook already current'
    );
    expect(describeGitCodegraphHook(hookResult('not-a-git-repo'), false)).toBe(
      'codegraph post-commit hook NOT installed — not a git repository'
    );
    expect(describeGitCodegraphHook(hookResult('skipped-global-scope'), false)).toBe(
      'codegraph post-commit hook left to the project scope (a --global install has no repository to own)'
    );
    expect(describeGitCodegraphHook(hookResult('absent'), false)).toBeNull();
    expect(describeGitCodegraphHook(hookResult('removed'), false)).toBeNull();
  });
});

describe('(behavior) adapter capability and scope decisions', () => {
  it('when the adapter has no statusline capability, should skip statusLine installation', () => {
    // given: a codex adapter, which declares no statusline capability
    // when: installExtras runs in a git repository
    // then: the statusLine summary is unsupported and describes as null
    const root = makeDir(true);
    const result = installExtras(ctx(root, { ide: 'codex' }), true);
    expect(result.statusLine).toEqual({
      supported: false,
      applied: false,
      alreadyInstalled: false,
      conflict: false,
      conflictCommand: null,
      settingsPath: null,
      error: null
    });
    expect(describeStatusLine(result.statusLine, true)).toBeNull();
    expect(result.gitCodegraphHook.status).toBe('installed');
  });

  it('when the scope is global and projectRoot is absent, should leave the git hook to projects', () => {
    // given: a global install context with no project root and a codex adapter
    // when: installExtras runs
    // then: statusLine is skipped and the git hook reports skipped-global-scope
    const result = installExtras(ctx(undefined, { scope: 'global', ide: 'codex' }), true);
    expect(result.statusLine.supported).toBe(false);
    expect(result.gitCodegraphHook.status).toBe('skipped-global-scope');
    expect(result.gitCodegraphHook.hookPath).toBeNull();
    expect(result.gitCodegraphHook.note).toContain('installed per repository');
    expect(describeGitCodegraphHook(result.gitCodegraphHook, true)).toBe(
      'codegraph post-commit hook left to the project scope (a --global install has no repository to own)'
    );
  });

  it('when the project is not a git repository, should report not-a-git-repo', () => {
    // given: a plain directory that is not a git repository
    // when: installExtras runs with an adapter without statusline support
    // then: the git hook result is not-a-git-repo with a note and no hook path
    const root = makeDir(false);
    const result = installExtras(ctx(root, { ide: 'codex' }), true);
    expect(result.gitCodegraphHook.status).toBe('not-a-git-repo');
    expect(result.gitCodegraphHook.hookPath).toBeNull();
    expect(result.gitCodegraphHook.note).not.toBeNull();
    expect(describeGitCodegraphHook(result.gitCodegraphHook, true)).toBe(
      'codegraph post-commit hook NOT installed — not a git repository'
    );
  });
});

describe('(integration) filesystem installs, idempotence and errors', () => {
  it('when installing with dry-run, should plan both extras without writing files', () => {
    // given: a fresh git repository with a claude-code adapter
    // when: installExtras runs with dryRun true
    // then: both extras report planned states and neither file exists
    const root = makeDir(true);
    const result = installExtras(ctx(root), true);
    expect(result.statusLine.supported).toBe(true);
    expect(result.statusLine.applied).toBe(false);
    expect(result.statusLine.settingsPath).toBe(join(root, '.claude', 'settings.json'));
    expect(result.gitCodegraphHook.status).toBe('installed');
    expect(result.gitCodegraphHook.hookPath).toBe(join(root, '.git', 'hooks', 'post-commit'));
    expect(result.gitCodegraphHook.note).toBeNull();
    expect(describeStatusLine(result.statusLine, true)).toBe(
      `would install the statusLine entry in ${join(root, '.claude', 'settings.json')}`
    );
    expect(existsSync(join(root, '.claude', 'settings.json'))).toBe(false);
    expect(existsSync(join(root, '.git', 'hooks', 'post-commit'))).toBe(false);
  });

  it('when installing twice for real, should write both extras and report them already current', () => {
    // given: a fresh git repository
    // when: installExtras applies twice with dryRun false
    // then: files land on the first run and the second reports already installed/current
    const root = makeDir(true);
    const first = installExtras(ctx(root), false);
    expect(first.statusLine.applied).toBe(true);
    expect(first.statusLine.alreadyInstalled).toBe(false);
    expect(first.gitCodegraphHook.status).toBe('installed');
    expect(existsSync(join(root, '.claude', 'settings.json'))).toBe(true);
    expect(existsSync(join(root, '.git', 'hooks', 'post-commit'))).toBe(true);

    const second = installExtras(ctx(root), false);
    expect(second.statusLine.applied).toBe(false);
    expect(second.statusLine.alreadyInstalled).toBe(true);
    expect(describeStatusLine(second.statusLine, false)).toBe(
      `statusLine already installed in ${join(root, '.claude', 'settings.json')}`
    );
    expect(second.gitCodegraphHook.status).toBe('already-current');
    expect(describeGitCodegraphHook(second.gitCodegraphHook, false)).toBe(
      'codegraph post-commit hook already current'
    );
  });

  it('when a foreign statusLine already exists, should leave it and report the conflict', () => {
    // given: a project settings file carrying another statusLine command
    // when: installExtras applies the statusLine entry
    // then: it reports the conflict with the foreign command and writes no change
    const root = makeDir(true);
    mkdirSync(join(root, '.claude'), { recursive: true });
    const settingsPath = join(root, '.claude', 'settings.json');
    const original = JSON.stringify({
      statusLine: { type: 'command', command: 'my-statusline' }
    });
    writeFileSync(settingsPath, original, 'utf8');
    const result = installExtras(ctx(root), false);
    expect(result.statusLine.conflict).toBe(true);
    expect(result.statusLine.conflictCommand).toBe('my-statusline');
    expect(result.statusLine.applied).toBe(false);
    expect(describeStatusLine(result.statusLine, false)).toContain(
      'already carries a different command (my-statusline)'
    );
  });

  it('when the settings file is malformed JSON, should report the statusLine error', () => {
    // given: a corrupt JSON settings file
    // when: installExtras applies the statusLine entry
    // then: the catch arm returns a supported summary carrying the error message
    const root = makeDir(true);
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(join(root, '.claude', 'settings.json'), '{ not json', 'utf8');
    const result = installExtras(ctx(root), false);
    expect(result.statusLine.supported).toBe(true);
    expect(result.statusLine.applied).toBe(false);
    expect(result.statusLine.error).not.toBeNull();
    expect(describeStatusLine(result.statusLine, false)).toContain('statusLine NOT installed —');
  });
});
