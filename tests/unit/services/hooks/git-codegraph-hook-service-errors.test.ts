// tests/unit/services/hooks/git-codegraph-hook-service-errors.test.ts
//
// Error-path coverage for the managed post-commit hook: non-Error git throws,
// a failing git-common-dir lookup, a hooks directory allowed through the common
// git directory, and write failures (Error and non-Error) on install/uninstall.
//
// Dimensions covered: behavior, integration, a11y (error notes).
// Omitted: render — the hook text shape is covered by the sibling branch file.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CODEGRAPH_HOOK_BLOCK_START,
  installGitCodegraphHook,
  uninstallGitCodegraphHook
} from '../../../../src/services/hooks/git-codegraph-hook-service.js';

declareDimensions(
  'tests/unit/services/hooks/git-codegraph-hook-service-errors.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the managed script text is asserted in the sibling branch file' }]
);

const control = vi.hoisted(() => ({
  git: null as null | ((args: readonly string[]) => string),
  writeError: null as null | unknown
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: ((file: string, args?: readonly string[], options?: unknown): string => {
      if (control.git !== null) return control.git(args ?? []);
      return (actual.execFileSync as (f: string, a?: readonly string[], o?: unknown) => string)(
        file,
        args,
        options
      );
    }) as typeof actual.execFileSync
  };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    writeFileSync: ((file: unknown, data: unknown, options?: unknown): unknown => {
      if (control.writeError !== null) throw control.writeError;
      return (actual.writeFileSync as (f: unknown, d: unknown, o?: unknown) => unknown)(
        file,
        data,
        options
      );
    }) as typeof actual.writeFileSync
  };
});

const roots: string[] = [];

afterEach(() => {
  control.git = null;
  control.writeError = null;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function gitRepo(): string {
  const root = scratch('peaks-git-hook-error-');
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

describe('(integration) git resolution failures', () => {
  it('when git throws a non-Error value, should stringify it into the refusal note', () => {
    // given: git execution throwing a plain string
    // when: the installer resolves the hook target
    // then: it reports not-a-git-repo with the stringified note
    control.git = () => {
      throw 'plain git failure';
    };
    const result = installGitCodegraphHook(scratch('peaks-git-hook-nongit-plain-'));
    expect(result.status).toBe('not-a-git-repo');
    expect(result.hookPath).toBeNull();
    expect(result.note).toBe('plain git failure');
  });

  it('when git-common-dir lookup fails and hooks are outside the project, should refuse the external path', () => {
    // given: a hooks path outside the project and a failing common-dir lookup
    // when: the installer resolves the target
    // then: the external refusal is reported with the hook path
    const project = scratch('peaks-git-hook-common-fail-');
    const externalHooks = scratch('peaks-git-hook-common-fail-hooks-');
    control.git = (args) => {
      if (args.includes('--git-common-dir')) throw new Error('common dir unavailable');
      return externalHooks;
    };

    const result = installGitCodegraphHook(project);

    expect(result.status).toBe('skipped-external');
    expect(result.hookPath).toBe(join(externalHooks, 'post-commit'));
    expect(result.note).toContain('core.hooksPath resolves outside the project');
    expect(existsSync(join(externalHooks, 'post-commit'))).toBe(false);
  });

  it('when the hooks directory sits inside the common git dir, should allow writing the hook', () => {
    // given: a hooks directory outside the project but inside its common git directory
    // when: the installer resolves and writes the target
    // then: the hook is installed at that shared-common path
    const project = scratch('peaks-git-hook-common-ok-');
    const commonDir = scratch('peaks-git-hook-common-dir-');
    const hooksDir = join(commonDir, 'hooks');
    control.git = (args) => (args.includes('--git-common-dir') ? commonDir : hooksDir);

    const result = installGitCodegraphHook(project);

    expect(result.status).toBe('installed');
    expect(result.hookPath).toBe(join(hooksDir, 'post-commit'));
    expect(readFileSync(join(hooksDir, 'post-commit'), 'utf8')).toContain(
      CODEGRAPH_HOOK_BLOCK_START
    );
  });
});

describe('(a11y) write failure notes', () => {
  it('when installing and writing throws an Error, should report failed with its message', () => {
    // given: a fresh repository and a write that fails with an Error
    // when: the installer runs
    // then: it reports failed and carries the error message
    const root = gitRepo();
    control.writeError = new Error('disk full');
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('failed');
    expect(result.hookPath).toBe(hookPathOf(root));
    expect(result.note).toBe('disk full');
  });

  it('when installing and writing throws a non-Error value, should stringify the note', () => {
    // given: a fresh repository and a write that throws a plain string
    // when: the installer runs
    // then: the stringified failure is carried in the note
    const root = gitRepo();
    control.writeError = 'read-only file system';
    const result = installGitCodegraphHook(root);
    expect(result.status).toBe('failed');
    expect(result.note).toBe('read-only file system');
  });

  it('when uninstalling and writing throws an Error, should report failed with its message', () => {
    // given: a hook with user content and a managed block, then a failing write
    // when: the uninstaller runs
    // then: it reports failed and leaves the user content on disk
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(hookPath, '#!/usr/bin/env sh\necho keep\n');
    installGitCodegraphHook(root);
    control.writeError = new Error('locked by process');
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('failed');
    expect(result.hookPath).toBe(hookPath);
    expect(result.note).toBe('locked by process');
    expect(readFileSync(hookPath, 'utf8')).toContain(CODEGRAPH_HOOK_BLOCK_START);
  });

  it('when uninstalling and writing throws a non-Error value, should stringify the note', () => {
    // given: a hook with user content and a managed block, then a string failure
    // when: the uninstaller runs
    // then: it reports failed with the stringified note
    const root = gitRepo();
    const hookPath = hookPathOf(root);
    writeHook(hookPath, '#!/usr/bin/env sh\necho keep\n');
    installGitCodegraphHook(root);
    control.writeError = 'locked by policy';
    const result = uninstallGitCodegraphHook(root);
    expect(result.status).toBe('failed');
    expect(result.note).toBe('locked by policy');
  });
});
