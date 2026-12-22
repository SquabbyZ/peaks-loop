// tests/unit/services/hooks/git-codegraph-hook-service-branches.test.ts
//
// Managed post-commit hook edge cases against real scratch git repositories:
// replacing a stale block in place, a start-only marker, whitespace-only and
// empty hooks, dry runs with an existing hook, husky's shim directory, and
// every uninstall outcome.
//
// Dimensions covered: behavior, integration, render, a11y (operator notes).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CODEGRAPH_HOOK_BLOCK_END,
  CODEGRAPH_HOOK_BLOCK_START,
  installGitCodegraphHook,
  uninstallGitCodegraphHook
} from '../../../../src/services/hooks/git-codegraph-hook-service.js';

declareDimensions('tests/unit/services/hooks/git-codegraph-hook-service-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function gitRepo(): string {
  const root = scratch('peaks-git-hook-branch-');
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  return root;
}

function hookPathOf(root: string): string {
  return join(root, '.git', 'hooks', 'post-commit');
}

function writeHook(hookPath: string, content: string): void {
  mkdirSync(dirname(hookPath), { recursive: true });
  writeFileSync(hookPath, content, 'utf8');
}

function requirePath(path: string | null): string {
  if (path === null) throw new Error('expected a resolved hook path');
  return path;
}

describe('(behavior) install rewrites and preserves hooks', () => {
  it('when a stale managed block exists, should replace it in place and keep surrounding lines', () => {
    // given: a hook with a stale managed block between user lines
    // when: the installer runs
    // then: the stale block is replaced and both surrounding lines survive
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(
      hookPath,
      [
        '#!/usr/bin/env sh',
        'echo before',
        CODEGRAPH_HOOK_BLOCK_START,
        '# old block',
        CODEGRAPH_HOOK_BLOCK_END,
        'echo after',
        ''
      ].join('\n')
    );

    const result = installGitCodegraphHook(root);

    expect(result.status).toBe('installed');
    const hook = readFileSync(requirePath(result.hookPath), 'utf8');
    expect(hook).toContain('echo before');
    expect(hook).toContain('echo after');
    expect(hook).not.toContain('# old block');
    expect(hook).toContain('peaks codegraph index');
  });

  it('when only a start marker exists, should append a complete block', () => {
    // given: a hook carrying a start marker with no matching end marker
    // when: the installer runs
    // then: it appends the managed block and keeps the user lines
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(
      hookPath,
      `#!/usr/bin/env sh\necho before\n${CODEGRAPH_HOOK_BLOCK_START}\necho trailing\n`
    );

    const result = installGitCodegraphHook(root);

    expect(result.status).toBe('installed');
    expect(result.note).toContain('kept the existing post-commit hook');
    const hook = readFileSync(requirePath(result.hookPath), 'utf8');
    expect(hook).toContain('echo trailing');
    expect(hook).toContain(CODEGRAPH_HOOK_BLOCK_END);
    expect(hook).toContain('peaks codegraph index');
  });

  it('when the existing hook is whitespace only, should write the shebang and block with no note', () => {
    // given: a post-commit file containing only whitespace
    // when: the installer runs
    // then: it writes a fresh shebang and block and reports no appended note
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(hookPath, '   \n');

    const result = installGitCodegraphHook(root);

    expect(result.status).toBe('installed');
    expect(result.note).toBeNull();
    const hook = readFileSync(requirePath(result.hookPath), 'utf8');
    expect(hook.startsWith('#!/usr/bin/env sh\n')).toBe(true);
    expect(hook).toContain(CODEGRAPH_HOOK_BLOCK_START);
    expect(hook).toContain(CODEGRAPH_HOOK_BLOCK_END);
  });

  it('when a user hook exists during a dry run, should report the append without writing', () => {
    // given: a user hook and a dry-run install
    // when: the installer runs
    // then: it reports the kept-hook note and leaves the bytes untouched
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    const original = '#!/usr/bin/env sh\necho user\n';
    writeHook(hookPath, original);

    const result = installGitCodegraphHook(root, { dryRun: true });

    expect(result.status).toBe('installed');
    expect(result.note).toContain('kept the existing post-commit hook');
    expect(readFileSync(hookPath, 'utf8')).toBe(original);
  });

  it('when husky owns the hooks directory, should target the user-facing hook', () => {
    // given: a repository whose hooks path is husky's generated shim directory
    // when: the installer runs
    // then: it writes .husky/post-commit and leaves the shim alone
    const root = gitRepo();
    const shimDir = join(root, '.husky', '_');
    mkdirSync(shimDir, { recursive: true });
    writeFileSync(join(shimDir, 'h'), '#!/usr/bin/env sh\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: root, windowsHide: true });

    const result = installGitCodegraphHook(root);

    expect(result.status).toBe('installed');
    expect(result.hookPath).toBe(join(root, '.husky', 'post-commit'));
    expect(readFileSync(requirePath(result.hookPath), 'utf8')).toContain(
      CODEGRAPH_HOOK_BLOCK_START
    );
  });
});

describe('(integration) uninstall outcomes', () => {
  it('when the project is not a git repository, should report not-a-git-repo', () => {
    // given: a plain temp directory
    // when: the uninstaller runs
    // then: it reports the failure with no hook path
    const root = scratch('peaks-git-hook-nongit-uninstall-');
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('not-a-git-repo');
    expect(result.hookPath).toBeNull();
    expect(result.note).toContain('fatal');
  });

  it('when core.hooksPath points outside the project, should refuse the uninstall', () => {
    // given: a repository sharing an external hooks directory
    // when: the uninstaller runs
    // then: it reports skipped-external with the refused path and writes nothing
    const root = gitRepo();
    const external = scratch('peaks-git-hook-uninstall-external-');
    execFileSync('git', ['config', 'core.hooksPath', external], { cwd: root, windowsHide: true });

    const result = uninstallGitCodegraphHook(root);

    expect(result.status).toBe('skipped-external');
    expect(result.hookPath).toBe(join(external, 'post-commit'));
    expect(result.note).toContain('core.hooksPath resolves outside the project');
    expect(existsSync(join(external, 'post-commit'))).toBe(false);
  });

  it('when no hook file exists, should report absent', () => {
    // given: a fresh repository with no post-commit hook
    // when: the uninstaller runs
    // then: it reports absent and creates no file
    const root = gitRepo();
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('absent');
    expect(result.note).toBeNull();
    expect(existsSync(hookPathOf(root))).toBe(false);
  });

  it('when the hook file has no managed block, should report absent and keep the file', () => {
    // given: a user hook without the managed markers
    // when: the uninstaller runs
    // then: the file bytes are unchanged
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(hookPath, '#!/usr/bin/env sh\necho untouched\n');

    const result = uninstallGitCodegraphHook(root);

    expect(result.status).toBe('absent');
    expect(result.hookPath).toBe(hookPath);
    expect(readFileSync(hookPath, 'utf8')).toBe('#!/usr/bin/env sh\necho untouched\n');
  });

  it('when the hook holds only the managed block, should delete the file', () => {
    // given: a hook whose only lines are the managed block
    // when: the uninstaller runs
    // then: removal leaves no shebang, so the file is deleted
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(hookPath, `${CODEGRAPH_HOOK_BLOCK_START}\n# body\n${CODEGRAPH_HOOK_BLOCK_END}\n`);

    const result = uninstallGitCodegraphHook(root);

    expect(result.status).toBe('removed');
    expect(existsSync(hookPath)).toBe(false);
  });

  it('when the hook holds a /bin/sh shebang and the block, should delete the file', () => {
    // given: a hook with the /bin/sh shebang and the managed block
    // when: the uninstaller runs
    // then: the shebang-only remainder is deleted
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(
      hookPath,
      `#!/bin/sh\n${CODEGRAPH_HOOK_BLOCK_START}\n# body\n${CODEGRAPH_HOOK_BLOCK_END}\n`
    );

    const result = uninstallGitCodegraphHook(root);

    expect(result.status).toBe('removed');
    expect(existsSync(hookPath)).toBe(false);
  });

  it('when blank lines precede the block, should strip them and preserve the rest', () => {
    // given: a hook with a blank line before the block and a line after it
    // when: the uninstaller runs
    // then: the block and its leading blank line are gone while user lines remain
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(
      hookPath,
      [
        '#!/usr/bin/env sh',
        'echo body',
        '',
        CODEGRAPH_HOOK_BLOCK_START,
        '# body',
        CODEGRAPH_HOOK_BLOCK_END,
        'echo after',
        ''
      ].join('\n')
    );

    const result = uninstallGitCodegraphHook(root);

    expect(result.status).toBe('removed');
    const hook = readFileSync(requirePath(result.hookPath), 'utf8');
    expect(hook).toBe('#!/usr/bin/env sh\necho body\necho after\n');
  });
});

describe('(render) managed script text', () => {
  it('when the installer creates a hook from scratch, should end with the block end marker', () => {
    // given: a fresh git repository
    // when: the installer runs
    // then: the file begins with the shebang and ends with the closing marker
    const root = gitRepo();
    const result = installGitCodegraphHook(root);
    const hook = readFileSync(requirePath(result.hookPath), 'utf8');
    expect(hook).toMatch(/^#!\/usr\/bin\/env sh\n/);
    expect(hook.trimEnd().endsWith(CODEGRAPH_HOOK_BLOCK_END)).toBe(true);
  });
});

describe('(a11y) operator-facing notes', () => {
  it('when a global install is requested, should explain that the hook is per repository', () => {
    // given: a git repository and a global-scope install
    // when: the installer runs
    // then: the note explains the project-scope rule
    const root = gitRepo();
    const result = installGitCodegraphHook(root, { scope: 'global' });
    expect(result.status).toBe('skipped-global-scope');
    expect(result.note).toContain('installed per repository');
  });
});
