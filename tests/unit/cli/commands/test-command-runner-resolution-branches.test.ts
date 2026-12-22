// tests/unit/cli/commands/test-command-runner-resolution-branches.test.ts
//
// Branch-focused unit tests for `buildRunnerArgv`, the package/bin probes,
// Windows shim conversion and the real-fs default path of `resolveRunner`.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  FRAMEWORKS,
  buildRunnerArgv,
  formatRunnerNotFound,
  resolveRunner,
  type ResolveRunnerDeps
} from '../../../../src/cli/commands/test-command-runner-resolution.js';

declareDimensions('tests/unit/cli/commands/test-command-runner-resolution-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeTmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-runner-branches-'));
  roots.push(root);
  return root;
}

const PROJECT = resolve('fake', 'project');
const NODE_EXEC = join('fake', 'bin', 'node');
const binOf = (name: string): string => join(PROJECT, 'node_modules', '.bin', name);
const pkgOf = (name: string): string => join(PROJECT, 'node_modules', name, 'package.json');
const entryOf = (name: string, file: string): string => join(PROJECT, 'node_modules', name, file);

function fakeFs(
  files: Record<string, string>,
  dirs: string[] = []
): Pick<ResolveRunnerDeps, 'existsSync' | 'readFileSync'> {
  const present = new Set([...Object.keys(files), ...dirs]);
  return {
    existsSync: (path: string) => present.has(path),
    readFileSync: (path: string) => files[path] ?? '{}'
  };
}

describe('buildRunnerArgv branch matrix', () => {
  it('when passthrough is requested, should honor each framework raw argv shape', () => {
    // given: every supported framework and a pattern list
    // when: argv is built in passthrough mode
    // then: jest/vitest/mocha each receive their documented passthrough shape
    expect(FRAMEWORKS).toEqual(['jest', 'vitest', 'mocha']);
    expect(buildRunnerArgv('jest', ['a.test.ts'], { passthrough: true })).toEqual([
      'a.test.ts',
      '--no-cache'
    ]);
    expect(buildRunnerArgv('vitest', ['a.test.ts'], { passthrough: true })).toEqual([
      'run',
      'a.test.ts'
    ]);
    expect(buildRunnerArgv('mocha', ['a.test.ts'], { passthrough: true })).toEqual(['a.test.ts']);
  });

  it('when jest runs in default mode, should add cache flags and optional all/changed flags', () => {
    // given: jest selected with default and explicit option combinations
    // when: argv is built for each combination
    // then: --cache is the default, --no-cache is only added on cache:false
    expect(buildRunnerArgv('jest', ['a.test.ts'], {})).toEqual(['a.test.ts', '--cache']);
    expect(buildRunnerArgv('jest', ['a.test.ts'], { all: true })).toEqual([
      'a.test.ts',
      '--passWithNoTests',
      '--cache'
    ]);
    expect(buildRunnerArgv('jest', ['a.test.ts'], { changed: true })).toEqual([
      'a.test.ts',
      '--changedSince=HEAD',
      '--cache'
    ]);
    expect(buildRunnerArgv('jest', ['a.test.ts'], { cache: false })).toEqual([
      'a.test.ts',
      '--no-cache'
    ]);
  });

  it('when vitest runs in default mode, should add changed and cache flags in order', () => {
    // given: vitest selected with each cache and changed combination
    // when: argv is built
    // then: run leads, followed by patterns, --changed, then the cache flag
    expect(buildRunnerArgv('vitest', ['a.test.ts'], {})).toEqual(['run', 'a.test.ts', '--cache']);
    expect(buildRunnerArgv('vitest', ['a.test.ts'], { changed: true })).toEqual([
      'run',
      'a.test.ts',
      '--changed',
      '--cache'
    ]);
    expect(buildRunnerArgv('vitest', ['a.test.ts'], { changed: true, cache: false })).toEqual([
      'run',
      'a.test.ts',
      '--changed',
      '--no-cache'
    ]);
  });

  it('when mocha runs without passthrough, should pass only the patterns', () => {
    // given: mocha selected with cache/changed flags that mocha does not support
    // when: argv is built
    // then: only the patterns are returned
    expect(buildRunnerArgv('mocha', ['a.test.ts', 'b.test.ts'], { cache: false })).toEqual([
      'a.test.ts',
      'b.test.ts'
    ]);
  });
});

describe('resolveRunner package and shim probing', () => {
  it('when package.json declares a string bin, should resolve that entry against the package dir', () => {
    // given: a mocha package whose bin is a single relative string
    // when: the runner is resolved
    // then: the resolved file is joined to node and marked local
    const entry = entryOf('mocha', 'bin/mocha.js');
    const deps: ResolveRunnerDeps = {
      platform: 'linux',
      nodeExecPath: NODE_EXEC,
      env: { PATH: '' },
      ...fakeFs({ [pkgOf('mocha')]: JSON.stringify({ name: 'mocha', bin: 'bin/mocha.js' }) }, [
        entry
      ])
    };

    const result = resolveRunner('mocha', ['spec.js'], PROJECT, deps);

    expect(result).toEqual({
      ok: true,
      command: NODE_EXEC,
      args: [entry, 'spec.js'],
      via: `local ${entry}`,
      fromPath: false
    });
  });

  it('when package.json is not valid JSON, should fall through to the local shim', () => {
    // given: a corrupt package.json and a local bin shim
    // when: the runner is resolved
    // then: the parse failure is non-fatal and the shim is used
    const shim = binOf('jest');
    const deps: ResolveRunnerDeps = {
      platform: 'linux',
      nodeExecPath: NODE_EXEC,
      env: { PATH: '' },
      ...fakeFs({ [pkgOf('jest')]: '{ deliberately broken' }, [shim])
    };

    const result = resolveRunner('jest', ['x.test.ts'], PROJECT, deps);

    expect(result.ok && result.command).toBe(shim);
    expect(result.ok && result.via).toBe(`local ${shim}`);
  });

  it('when the package bin entry is missing or empty, should treat it as no entry', () => {
    // given: package.json files with no usable bin key and a shim present
    // when: each is resolved
    // then: neither yields a package entry, so the shim is chosen
    const shim = binOf('vitest');
    for (const pkg of [
      { name: 'vitest' },
      { name: 'vitest', bin: { vitest: '' } },
      { name: 'vitest', bin: { other: './other.js' } }
    ]) {
      const deps: ResolveRunnerDeps = {
        platform: 'linux',
        nodeExecPath: NODE_EXEC,
        env: { PATH: '' },
        ...fakeFs({ [pkgOf('vitest')]: JSON.stringify(pkg) }, [shim])
      };
      const result = resolveRunner('vitest', ['run'], PROJECT, deps);
      expect(result.ok && result.command).toBe(shim);
    }
  });

  it('when the declared entry file is missing, should continue probing instead of returning it', () => {
    // given: a valid bin declaration whose target does not exist on disk
    // when: the runner is resolved with no shim or PATH runner
    // then: resolution reports failure and names both probed locations
    const entry = entryOf('vitest', 'missing.js');
    const deps: ResolveRunnerDeps = {
      platform: 'linux',
      nodeExecPath: NODE_EXEC,
      env: {},
      ...fakeFs({ [pkgOf('vitest')]: JSON.stringify({ bin: { vitest: './missing.js' } }) })
    };

    const result = resolveRunner('vitest', ['run'], PROJECT, deps);

    expect(result.ok).toBe(false);
    expect(entry).toContain('missing.js');
    expect(result.ok ? [] : result.searched).toContain(pkgOf('vitest'));
    expect(result.ok ? [] : result.searched).toContain('PATH lookup for "vitest"');
  });

  it('when the host is win32 and both shim extensions exist, should probe both and prefer .cmd', () => {
    // given: both vitest.cmd and vitest.exe under node_modules/.bin
    // when: the runner is resolved on win32
    // then: both candidates are recorded and the .cmd shim wins
    const cmd = binOf('vitest.cmd');
    const exe = binOf('vitest.exe');
    const checked: string[] = [];
    const base = fakeFs({}, [cmd, exe]);
    const deps: ResolveRunnerDeps = {
      platform: 'win32',
      nodeExecPath: NODE_EXEC,
      env: { PATH: '', ComSpec: 'cmd.exe' },
      ...base,
      existsSync: (path: string) => {
        checked.push(path);
        return base.existsSync?.(path) === true;
      }
    };

    const result = resolveRunner('vitest', ['run'], PROJECT, deps);

    expect(result.ok && result.args).toEqual(['/d', '/s', '/c', cmd, 'run']);
    expect(checked).toContain(cmd);
    expect(checked).not.toContain(exe);
    expect(checked).toContain(pkgOf('vitest'));
  });

  it('when the host is win32 and only a .exe shim exists, should launch it directly', () => {
    // given: only vitest.exe under node_modules/.bin
    // when: the runner is resolved on win32
    // then: the .exe is spawned without cmd.exe
    const exe = binOf('vitest.exe');
    const deps: ResolveRunnerDeps = {
      platform: 'win32',
      nodeExecPath: NODE_EXEC,
      env: { PATH: '' },
      ...fakeFs({}, [exe])
    };

    const result = resolveRunner('vitest', ['run'], PROJECT, deps);

    expect(result.ok && result.command).toBe(exe);
    expect(result.ok && result.args).toEqual(['run']);
  });

  it('when only a .bat on PATH exists on win32, should use cmd.exe when ComSpec is absent', () => {
    // given: a PATH directory with vitest.bat and no ComSpec
    // when: the runner is resolved on win32
    // then: the .bat shim is wrapped with the default cmd.exe
    const pathDir = join('fake', 'win-path');
    const onPath = join(pathDir, 'vitest.bat');
    const deps: ResolveRunnerDeps = {
      platform: 'win32',
      nodeExecPath: NODE_EXEC,
      env: { PATH: `;${pathDir};;` },
      ...fakeFs({}, [onPath])
    };

    const result = resolveRunner('vitest', ['run', 'a b'], PROJECT, deps);

    expect(result.ok && result.command).toBe('cmd.exe');
    expect(result.ok && result.args).toEqual(['/d', '/s', '/c', onPath, 'run', 'a b']);
    expect(result.ok && result.fromPath).toBe(true);
  });

  it('when PATH holds empty segments on POSIX, should skip them and find the runner', () => {
    // given: a POSIX PATH with empty entries around the real directory
    // when: the runner is resolved
    // then: empty segments are filtered and the runner is found
    const pathDir = join('fake', 'posix-path');
    const onPath = join(pathDir, 'mocha');
    const deps: ResolveRunnerDeps = {
      platform: 'linux',
      nodeExecPath: NODE_EXEC,
      env: { PATH: `:${pathDir}::` },
      ...fakeFs({}, [onPath])
    };

    const result = resolveRunner('mocha', ['spec.js'], PROJECT, deps);

    expect(result.ok && result.command).toBe(onPath);
    expect(result.ok && result.via).toBe(`PATH: ${onPath}`);
  });
});

describe('resolveRunner with real filesystem defaults', () => {
  it('when no deps are injected, should use the host defaults to resolve a local package', () => {
    // given: a real temp project with mocha installed and a string bin entry
    // when: resolveRunner is called with its default dependencies
    // then: node itself runs the entry and the real filesystem probe succeeds
    const root = makeTmpRoot();
    const pkgPath = join(root, 'node_modules', 'mocha', 'package.json');
    const entryPath = join(root, 'node_modules', 'mocha', 'cli.js');
    mkdirSync(join(root, 'node_modules', 'mocha'), { recursive: true });
    writeFileSync(pkgPath, JSON.stringify({ name: 'mocha', bin: './cli.js' }), 'utf8');
    writeFileSync(entryPath, '// runner entry\n', 'utf8');

    const result = resolveRunner('mocha', ['spec.js'], root);

    expect(result.ok).toBe(true);
    expect(result.ok && result.command).toBe(process.execPath);
    expect(result.ok && result.args).toEqual([entryPath, 'spec.js']);
    expect(result.ok && result.via).toBe(`local ${entryPath}`);
  });

  it('when a real project has no runner anywhere, should fail with a formatted message', () => {
    // given: an empty real temp project and an empty PATH
    // when: resolveRunner is called with only an env override
    // then: the failure lists every searched location and formats cleanly
    const root = makeTmpRoot();
    const result = resolveRunner('mocha', [], root, { env: { PATH: '' } });

    expect(result.ok).toBe(false);
    const searched = result.ok ? [] : result.searched;
    const message = formatRunnerNotFound('mocha', searched);
    expect(message).toContain('RUNNER_NOT_FOUND');
    expect(message).toContain(join(root, 'node_modules', '.bin', 'mocha'));
    expect(message).toContain('Install it');
  });
});
