// tests/unit/hooks/git-codegraph-hook-service.test.ts
//
// `peaks hooks install` writes a managed post-commit block so a consumer's
// local commit refreshes the codegraph index. These tests pin the install and
// uninstall contract against real git repositories in temp dirs: the managed
// block, user-hook preservation, husky's generated shim directory, and the
// external-hooks-path refusal.

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CODEGRAPH_HOOK_BLOCK_END,
  CODEGRAPH_HOOK_BLOCK_START,
  CODEGRAPH_HOOK_SCRIPT,
  installGitCodegraphHook,
  uninstallGitCodegraphHook
} from '~/src/services/hooks/git-codegraph-hook-service';

const roots: string[] = [];

function scratch(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function gitRepo(): string {
  const root = scratch('peaks-git-hook-');
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  return root;
}

function defaultHookPath(root: string): string {
  return join(root, '.git', 'hooks', 'post-commit');
}

function requirePath(path: string | null): string {
  if (path === null) throw new Error('the service reported no hook path');
  return path;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('git codegraph post-commit hook', () => {
  it('when the project is not a git repository, should report not-a-git-repo and write nothing', () => {
    // given: a temp directory that is not a git repository
    // when: the installer runs against it
    // then: it reports the refusal and creates no git directory
    const root = scratch('peaks-git-hook-nongit-');
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('not-a-git-repo');
    expect(result.hookPath).toBeNull();
    expect(existsSync(join(root, '.git'))).toBe(false);
  });

  it('when the project is a fresh git repository, should create the delimited hook', () => {
    // given: a fresh git repository
    // when: the installer runs
    // then: the hook carries the shebang and the managed block
    const root = gitRepo();
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('installed');
    const hook = readFileSync(defaultHookPath(root), 'utf8');
    expect(hook.startsWith('#!/usr/bin/env sh\n')).toBe(true);
    expect(hook).toContain(CODEGRAPH_HOOK_BLOCK_START);
    expect(hook).toContain('peaks codegraph index --project . --quiet');
    expect(hook.trimEnd().endsWith(CODEGRAPH_HOOK_BLOCK_END)).toBe(true);
  });

  it('when the hook is already current, should report already-current and keep the bytes', () => {
    // given: a repository whose hook the installer already wrote
    // when: the installer runs a second time
    // then: it reports no change and the file is byte-identical
    const root = gitRepo();
    installGitCodegraphHook(root);
    const before = readFileSync(defaultHookPath(root), 'utf8');
    const second = installGitCodegraphHook(root);
    expect(second.status).toBe('already-current');
    expect(readFileSync(defaultHookPath(root), 'utf8')).toBe(before);
  });

  it('when a user hook already exists, should append the block and preserve the user content', () => {
    // given: a post-commit hook written by the user
    // when: the installer runs
    // then: the user's lines survive and the managed block is appended
    const root = gitRepo();
    const hookPath = defaultHookPath(root);
    mkdirSync(dirname(hookPath), { recursive: true });
    writeFileSync(hookPath, '#!/usr/bin/env sh\necho user-hook\n', 'utf8');
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('installed');
    const hook = readFileSync(hookPath, 'utf8');
    expect(hook).toContain('echo user-hook');
    expect(hook).toContain(CODEGRAPH_HOOK_BLOCK_START);
  });

  it('when the block is uninstalled, should remove only the block and preserve user content', () => {
    // given: a user hook the installer appended to
    // when: the uninstaller runs
    // then: the user's lines remain and the managed block is gone
    const root = gitRepo();
    const hookPath = defaultHookPath(root);
    mkdirSync(dirname(hookPath), { recursive: true });
    writeFileSync(hookPath, '#!/usr/bin/env sh\necho user-hook\n', 'utf8');
    installGitCodegraphHook(root);
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('removed');
    const hook = readFileSync(hookPath, 'utf8');
    expect(hook).toContain('echo user-hook');
    expect(hook).not.toContain(CODEGRAPH_HOOK_BLOCK_START);
  });

  it('when the block is the only content, should delete the hook it created', () => {
    // given: a repository whose hook the installer created from scratch
    // when: the uninstaller runs
    // then: the file is removed and the result says so
    const root = gitRepo();
    installGitCodegraphHook(root);
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('removed');
    expect(existsSync(defaultHookPath(root))).toBe(false);
  });

  it('when husky owns core.hooksPath, should write the user-facing hook, not the shim', () => {
    // given: a repository whose generated husky shim dispatches user hooks
    // when: the installer runs
    // then: the target is .husky/post-commit and the shim is untouched
    const root = gitRepo();
    const shimDir = join(root, '.husky', '_');
    mkdirSync(shimDir, { recursive: true });
    const shimPath = join(shimDir, 'h');
    writeFileSync(shimPath, '#!/usr/bin/env sh\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], {
      cwd: root,
      windowsHide: true
    });
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('installed');
    expect(result.hookPath).toBe(join(root, '.husky', 'post-commit'));
    expect(readFileSync(requirePath(result.hookPath), 'utf8')).toContain(
      CODEGRAPH_HOOK_BLOCK_START
    );
    expect(readFileSync(shimPath, 'utf8')).toBe('#!/usr/bin/env sh\n');
  });

  it('when core.hooksPath points outside the project, should refuse to write a shared hook', () => {
    // given: a repository sharing a hooks directory outside its own tree
    // when: the installer runs
    // then: it reports skipped-external and writes nothing there
    const root = gitRepo();
    const external = scratch('peaks-git-hook-external-');
    execFileSync('git', ['config', 'core.hooksPath', external], {
      cwd: root,
      windowsHide: true
    });
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('skipped-external');
    expect(existsSync(join(external, 'post-commit'))).toBe(false);
  });

  it('when the scope is global, should skip because the hook is per repository', () => {
    // given: a git repository and a user-global install
    // when: the installer runs with the global scope
    // then: it reports the skip and writes no hook
    const root = gitRepo();
    const result = installGitCodegraphHook(root, { scope: 'global' });
    expect(result.status).toBe('skipped-global-scope');
    expect(existsSync(defaultHookPath(root))).toBe(false);
  });

  it('when the install is a dry run, should report the install and write nothing', () => {
    // given: a fresh git repository
    // when: the installer runs as a dry run
    // then: the plan is reported and no hook file appears
    const root = gitRepo();
    const result = installGitCodegraphHook(root, { dryRun: true });
    expect(result.status).toBe('installed');
    expect(existsSync(defaultHookPath(root))).toBe(false);
  });

  it('when the uninstaller finds no block, should report absent and leave the file', () => {
    // given: a user hook without a managed block
    // when: the uninstaller runs
    // then: it reports absent and the file is unchanged
    const root = gitRepo();
    const hookPath = defaultHookPath(root);
    mkdirSync(dirname(hookPath), { recursive: true });
    writeFileSync(hookPath, '#!/usr/bin/env sh\necho untouched\n', 'utf8');
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('absent');
    expect(readFileSync(hookPath, 'utf8')).toBe('#!/usr/bin/env sh\necho untouched\n');
    unlinkSync(hookPath);
  });

  it('when this repository hook is read, should be the canonical managed script', () => {
    // given: this repository's tracked husky post-commit hook
    // when: its bytes are compared to the installer's canonical script
    // then: they match, so a `peaks hooks install` here reports already-current
    const hook = readFileSync(join(process.cwd(), '.husky', 'post-commit'), 'utf8');
    expect(hook).toBe(CODEGRAPH_HOOK_SCRIPT);
  });
});
