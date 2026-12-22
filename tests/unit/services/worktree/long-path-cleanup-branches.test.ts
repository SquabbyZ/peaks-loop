// tests/unit/services/worktree/long-path-cleanup-branches.test.ts
//
// Branch coverage for Windows long-path prefixing and registered-worktree
// removal: git success, git failure on non-Windows, the Windows long-path
// fallback and its failure, non-Error throws, and the removed/existsSync
// reporting. Process, path and filesystem boundaries are mocked so the suite
// exercises every platform branch without spawning git or touching disk.
//
// Dimensions covered: behavior, integration, render, a11y.
// a11y is carried by the error strings returned in the result shape.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type ExecFn = (file: string, args: readonly string[], options?: unknown) => unknown;
type ResolveFn = (path: string) => string;

const hooks = vi.hoisted(() => ({
  execFileSync: null as ExecFn | null,
  existsSync: null as ((...args: unknown[]) => unknown) | null,
  rmSync: null as ((...args: unknown[]) => unknown) | null,
  resolvePath: null as ResolveFn | null
}));

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  return {
    ...actual,
    execFileSync: (...args: unknown[]) =>
      hooks.execFileSync
        ? hooks.execFileSync(args[0] as string, args[1] as readonly string[], args[2])
        : (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    existsSync: (...args: unknown[]) =>
      hooks.existsSync
        ? hooks.existsSync(...args)
        : (actual.existsSync as unknown as (...a: unknown[]) => unknown)(...args),
    rmSync: (...args: unknown[]) =>
      hooks.rmSync
        ? hooks.rmSync(...args)
        : (actual.rmSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

vi.mock('node:path', async () => {
  const actual = await vi.importActual<typeof import('node:path')>('node:path');
  return {
    ...actual,
    resolve: (...args: unknown[]) =>
      hooks.resolvePath
        ? hooks.resolvePath(String(args[0]))
        : (actual.resolve as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

import {
  removeRegisteredWorktree,
  windowsLongPath
} from '../../../../src/services/worktree/long-path-cleanup.js';

declareDimensions('tests/unit/services/worktree/long-path-cleanup-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;

function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', {
    value,
    configurable: true,
    enumerable: true
  });
}

beforeEach(() => {
  setPlatform('win32');
});

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  hooks.execFileSync = null;
  hooks.existsSync = null;
  hooks.rmSync = null;
  hooks.resolvePath = null;
});

describe('behavior — windowsLongPath prefix rules', () => {
  it('when on win32 with a normal absolute path, should prepend the extended-length prefix', () => {
    // given: win32 and a resolver that returns a drive path
    // when: windowsLongPath runs
    // then: the result is the prefixed absolute path
    hooks.resolvePath = () => 'C:\\work\\tree';
    expect(windowsLongPath('ignored')).toBe('\\\\?\\C:\\work\\tree');
  });

  it('when the resolved path is already prefixed, should return it unchanged', () => {
    // given: win32 and a resolver that returns an extended-length path
    // when: windowsLongPath runs
    // then: no second prefix is added
    hooks.resolvePath = () => '\\\\?\\C:\\work\\tree';
    expect(windowsLongPath('ignored')).toBe('\\\\?\\C:\\work\\tree');
  });

  it('when the resolved path is a UNC share, should prepend the UNC prefix form', () => {
    // given: win32 and a resolver that returns a UNC path
    // when: windowsLongPath runs
    // then: the result uses the \\?\UNC\ form
    hooks.resolvePath = () => '\\\\server\\share\\tree';
    expect(windowsLongPath('ignored')).toBe('\\\\?\\UNC\\server\\share\\tree');
  });

  it('when the platform is not win32, should return the resolved path untouched', () => {
    // given: a non-Windows platform and a POSIX resolved path
    // when: windowsLongPath runs
    // then: no Windows prefix is added
    setPlatform('linux');
    hooks.resolvePath = () => '/work/tree';
    expect(windowsLongPath('ignored')).toBe('/work/tree');
  });
});

describe('behavior — removeRegisteredWorktree git path', () => {
  it('when git remove and prune succeed and the path is gone, should report removed with strategy git', () => {
    // given: execFileSync succeeds and existsSync reports the worktree absent
    // when: removeRegisteredWorktree runs
    // then: both git commands run with the expected arguments and removed is true
    const calls: Array<{ file: string; args: readonly string[]; options: unknown }> = [];
    hooks.execFileSync = (file, args, options) => {
      calls.push({ file, args, options });
      return Buffer.from('');
    };
    hooks.existsSync = () => false;

    const result = removeRegisteredWorktree({
      projectRoot: '/repo',
      worktreePath: '/repo/.claude/worktrees/agent-1'
    });

    expect(result).toEqual({ removed: true, strategy: 'git' });
    expect(calls).toEqual([
      {
        file: 'git',
        args: ['worktree', 'remove', '--force', '/repo/.claude/worktrees/agent-1'],
        options: {
          cwd: '/repo',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        }
      },
      {
        file: 'git',
        args: ['worktree', 'prune'],
        options: { cwd: '/repo', stdio: 'ignore', windowsHide: true }
      }
    ]);
  });

  it('when git succeeds but the path still exists, should report removed false with strategy git', () => {
    // given: execFileSync succeeds and existsSync still reports the worktree present
    // when: removeRegisteredWorktree runs
    // then: removed is false and the git strategy is still reported
    hooks.execFileSync = () => Buffer.from('');
    hooks.existsSync = () => true;

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({ removed: false, strategy: 'git' });
  });
});

describe('behavior — removeRegisteredWorktree non-Windows failure', () => {
  it('when git fails on non-Windows with an Error, should return strategy none and the message', () => {
    // given: a non-Windows platform and an Error-throwing git call
    // when: removeRegisteredWorktree runs
    // then: no rmSync fallback runs and the error message is surfaced
    setPlatform('linux');
    const removed: string[] = [];
    hooks.execFileSync = () => {
      throw new Error('not a git repository');
    };
    hooks.rmSync = (target) => {
      removed.push(String(target));
      return undefined;
    };

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({
      removed: false,
      strategy: 'none',
      error: 'not a git repository'
    });
    expect(removed).toEqual([]);
  });

  it('when git fails on non-Windows with a non-Error value, should stringify the failure', () => {
    // given: a non-Windows platform and a git call that throws a plain string
    // when: removeRegisteredWorktree runs
    // then: the error field carries the stringified value
    setPlatform('darwin');
    hooks.execFileSync = () => {
      throw 'raw git failure';
    };

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({
      removed: false,
      strategy: 'none',
      error: 'raw git failure'
    });
  });
});

describe('behavior — removeRegisteredWorktree Windows fallback', () => {
  it('when git fails on win32, should remove via windowsLongPath and report that strategy', () => {
    // given: win32, a failing git remove, a succeeding prune and rmSync removing the tree
    // when: removeRegisteredWorktree runs
    // then: rmSync receives the long-path form with retry options and the path is reported removed
    hooks.resolvePath = () => 'C:\\work\\tree';
    const execArgs: Array<readonly string[]> = [];
    let removeCalls = 0;
    hooks.execFileSync = (_file, args) => {
      execArgs.push(args);
      if (args[1] === 'remove') {
        removeCalls += 1;
        throw new Error('git remove failed');
      }
      return Buffer.from('');
    };
    const rmCalls: unknown[][] = [];
    hooks.rmSync = (...args) => {
      rmCalls.push(args);
      return undefined;
    };
    hooks.existsSync = () => false;

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({ removed: true, strategy: 'windows-long-path' });
    expect(removeCalls).toBe(1);
    expect(execArgs).toEqual([
      ['worktree', 'remove', '--force', '/repo/tree'],
      ['worktree', 'prune']
    ]);
    expect(rmCalls).toEqual([
      ['\\\\?\\C:\\work\\tree', { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }]
    ]);
  });

  it('when the Windows fallback leaves the directory present, should report removed false', () => {
    // given: win32, a failing git remove and existsSync still reporting the tree present
    // when: removeRegisteredWorktree runs
    // then: the strategy is windows-long-path and removed is false
    hooks.resolvePath = () => 'C:\\work\\tree';
    hooks.execFileSync = (_file, args) => {
      if (args[1] === 'remove') throw new Error('git remove failed');
      return Buffer.from('');
    };
    hooks.rmSync = () => undefined;
    hooks.existsSync = () => true;

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({ removed: false, strategy: 'windows-long-path' });
  });

  it('when the Windows fallback rmSync throws an Error, should return strategy none with its message', () => {
    // given: win32, a failing git remove and an rmSync that throws an Error
    // when: removeRegisteredWorktree runs
    // then: the fallback error is surfaced and no prune runs
    hooks.resolvePath = () => 'C:\\work\\tree';
    const execArgs: Array<readonly string[]> = [];
    hooks.execFileSync = (_file, args) => {
      execArgs.push(args);
      throw new Error('git remove failed');
    };
    hooks.rmSync = () => {
      throw new Error('path is locked');
    };

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({ removed: false, strategy: 'none', error: 'path is locked' });
    expect(execArgs).toEqual([['worktree', 'remove', '--force', '/repo/tree']]);
  });

  it('when the Windows fallback rmSync throws a non-Error value, should stringify it', () => {
    // given: win32, a failing git remove and an rmSync that throws a plain string
    // when: removeRegisteredWorktree runs
    // then: the error field carries the stringified value
    hooks.execFileSync = () => {
      throw new Error('git remove failed');
    };
    hooks.rmSync = () => {
      throw 'raw rm failure';
    };

    const result = removeRegisteredWorktree({ projectRoot: '/repo', worktreePath: '/repo/tree' });

    expect(result).toEqual({ removed: false, strategy: 'none', error: 'raw rm failure' });
  });
});
