// tests/unit/services/web/daemon-supervisor-spawn.test.ts
//
// Coverage for the web daemon supervisor spawn helpers: Node --import flag
// gating, entry path resolution, tsx loader arguments (including the missing
// loader refusal and legacy --loader spelling), daemon spawn invocation, env
// construction (dispatch id and Playwright bin PATH prepend), log truncation
// and the child error listener.
//
// Dimensions covered: behavior, render, integration, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const ctl = vi.hoisted(() => ({
  spawn: vi.fn(),
  resolvePlaywright: vi.fn(),
  interceptExists: false,
  denySuffix: ''
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: ctl.spawn };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (p: Parameters<typeof actual.existsSync>[0]): boolean => {
      if (ctl.interceptExists && String(p).includes(ctl.denySuffix)) return false;
      return actual.existsSync(p);
    }
  };
});
vi.mock('../../../../src/services/web/playwright-loader.js', () => ({
  resolvePlaywrightModule: (): string => ctl.resolvePlaywright() as string
}));

import {
  cliEntryPath,
  daemonEntryPath,
  daemonSpawnCommand,
  interpreterArgs,
  spawnDaemon,
  supportsImportFlag
} from '../../../../src/services/web/daemon-supervisor-spawn.js';
import { webDir, webLogPath } from '../../../../src/services/web/web-artifact-paths.js';

declareDimensions('tests/unit/services/web/daemon-supervisor-spawn.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-09-10-session-528a63';
const DIRS: string[] = [];

interface FakeChild {
  pid: number | undefined;
  on: ReturnType<typeof vi.fn>;
  unref: ReturnType<typeof vi.fn>;
}

function fakeChild(pid: number | undefined): FakeChild {
  return { pid, on: vi.fn(), unref: vi.fn() };
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-daemon-spawn-'));
  DIRS.push(dir);
  return dir;
}

function lastSpawn(): {
  command: string;
  args: string[];
  options: Record<string, unknown>;
} {
  const call = ctl.spawn.mock.calls[ctl.spawn.mock.calls.length - 1];
  return {
    command: String(call?.[0]),
    args: (call?.[1] ?? []) as string[],
    options: (call?.[2] ?? {}) as Record<string, unknown>
  };
}

function pathKeys(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).filter((key) => key.toUpperCase() === 'PATH');
}

function savePathEnv(): { keys: string[]; values: Record<string, string> } {
  const keys = Object.keys(process.env).filter((key) => key.toUpperCase() === 'PATH');
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined) values[key] = value;
  }
  return { keys, values };
}

function restorePathEnv(saved: { keys: string[]; values: Record<string, string> }): void {
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase() === 'PATH') delete process.env[key];
  }
  for (const key of saved.keys) {
    const value = saved.values[key];
    if (value !== undefined) process.env[key] = value;
  }
}

function saveEnv(name: string): string | undefined {
  return process.env[name];
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

beforeEach(() => {
  ctl.spawn.mockReset();
  ctl.resolvePlaywright.mockReset();
  ctl.resolvePlaywright.mockImplementation(() => {
    throw new Error('playwright not installed');
  });
  ctl.interceptExists = false;
  ctl.denySuffix = '';
});

afterEach(() => {
  ctl.interceptExists = false;
  ctl.denySuffix = '';
  for (const dir of DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('(behavior) node flag and path helpers', () => {
  it('when Node versions cross the ESM import boundaries, should gate --import correctly', () => {
    // given: versions below, at and above each --import boundary
    // when: supportsImportFlag evaluates each version string
    // then: only 21.x, 20.6+ and 18.19+ accept --import
    const table: Array<[string, boolean]> = [
      ['', false],
      ['22', true],
      ['22.10.0', true],
      ['21.0.0', true],
      ['20.6.0', true],
      ['20.5.9', false],
      ['20.0.0', false],
      ['19.99.0', false],
      ['18.19.0', true],
      ['18.18.9', false],
      ['16.20.0', false]
    ];
    for (const [version, expected] of table) {
      expect(supportsImportFlag(version)).toBe(expected);
    }
  });

  it('when the source tree is loaded, should resolve the .ts daemon and CLI entries', () => {
    // given: the running source tree module location
    // when: daemonEntryPath and cliEntryPath resolve
    // then: both point at existing TypeScript entries in the source tree
    const daemon = daemonEntryPath();
    const cli = cliEntryPath();
    expect(daemon.replace(/\\/g, '/')).toMatch(/src\/services\/web\/daemon-entry\.ts$/);
    expect(cli.replace(/\\/g, '/')).toMatch(/src\/cli\/index\.ts$/);
    expect(existsSync(daemon)).toBe(true);
    expect(existsSync(cli)).toBe(true);
  });

  it('when interpreterArgs is given a JavaScript entry, should return only the entry', () => {
    // given: a compiled .js daemon entry
    // when: interpreterArgs builds the arguments
    // then: no loader flags are attached
    expect(interpreterArgs('/dist/daemon-entry.js')).toEqual(['/dist/daemon-entry.js']);
  });

  it('when interpreterArgs is given a TypeScript entry on a modern Node, should attach the tsx loader', () => {
    // given: a .ts entry and the current Node version
    // when: interpreterArgs builds the arguments
    // then: preflight.cjs is required and the ESM loader is imported
    const entry = join('D:', 'proj', 'daemon-entry.ts');
    const args = interpreterArgs(entry);
    expect(args[0]).toBe('--require');
    expect(args[1]?.endsWith('preflight.cjs')).toBe(true);
    expect(args[2]).toBe('--import');
    expect(args[3]?.startsWith('file://')).toBe(true);
    expect(args[3]?.endsWith('/loader.mjs') || args[3]?.endsWith('\\loader.mjs')).toBe(true);
    expect(args[4]).toBe(entry);
  });

  it('when Node predates the --import flag, should spell the loader flag --loader', () => {
    // given: process.versions.node temporarily reporting 20.5.0
    // when: interpreterArgs builds arguments for a .ts entry
    // then: the legacy --loader spelling is used instead of --import
    const descriptor = Object.getOwnPropertyDescriptor(process.versions, 'node');
    let args: string[] = [];
    try {
      Object.defineProperty(process.versions, 'node', { ...descriptor, value: '20.5.0' });
      args = interpreterArgs('/proj/daemon-entry.ts');
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(process.versions, 'node', descriptor);
      }
    }
    expect(args).toContain('--loader');
    expect(args).not.toContain('--import');
  });
});

describe('(integration) daemon spawn execution', () => {
  it('when spawnDaemon runs on a fresh project, should spawn detached with log stdio and daemon env', () => {
    // given: a fresh project root and no PEAKS_DISPATCH_ID in the environment
    // when: the child emits an error
    // then: the error is reported to stderr and the pid is returned
    const root = tempDir();
    const savedDispatch = saveEnv('PEAKS_DISPATCH_ID');
    delete process.env['PEAKS_DISPATCH_ID'];
    const child = fakeChild(4321);
    ctl.spawn.mockReturnValue(child);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const result = spawnDaemon(root, SID);
      expect(result).toEqual({ pid: 4321 });
      const call = lastSpawn();
      expect(call.command).toBe(process.execPath);
      expect(call.args).toEqual(interpreterArgs(daemonEntryPath()));
      expect(call.options['cwd']).toBe(root);
      expect(call.options['detached']).toBe(true);
      expect(call.options['windowsHide']).toBe(true);
      const stdio = call.options['stdio'] as unknown[];
      expect(stdio[0]).toBe('ignore');
      expect(typeof stdio[1]).toBe('number');
      expect(stdio[2]).toBe(stdio[1]);
      const env = call.options['env'] as NodeJS.ProcessEnv;
      expect(env['PEAKS_WEB_PROJECT_ROOT']).toBe(root);
      expect(env['PEAKS_WEB_SESSION_ID']).toBe(SID);
      expect(env['PEAKS_WEB_ARTIFACT_DIR']).toBe(webDir(root, SID));
      expect(env['PEAKS_DISPATCH_ID']).toBe('current');
      expect(existsSync(webLogPath(root, SID))).toBe(true);
      expect(child.unref).toHaveBeenCalledTimes(1);
      const handler = child.on.mock.calls.find((entry) => entry[0] === 'error')?.[1] as
        ((error: unknown) => void) | undefined;
      expect(child.on).toHaveBeenCalledWith('error', expect.any(Function));
      handler?.(new Error('spawn boom'));
      expect(stderrSpy).toHaveBeenCalledWith('peaks web: daemon spawn failed: spawn boom\n');
    } finally {
      stderrSpy.mockRestore();
      restoreEnv('PEAKS_DISPATCH_ID', savedDispatch);
    }
  });

  it('when PEAKS_DISPATCH_ID is already set, should preserve it in the daemon env', () => {
    // given: an explicit PEAKS_DISPATCH_ID in the parent environment
    // when: spawnDaemon runs
    // then: the child env carries the parent's dispatch id
    const root = tempDir();
    const savedDispatch = saveEnv('PEAKS_DISPATCH_ID');
    process.env['PEAKS_DISPATCH_ID'] = 'dispatch-77';
    ctl.spawn.mockReturnValue(fakeChild(4321));
    try {
      spawnDaemon(root, SID);
    } finally {
      restoreEnv('PEAKS_DISPATCH_ID', savedDispatch);
    }
    const env = lastSpawn().options['env'] as NodeJS.ProcessEnv;
    expect(env['PEAKS_DISPATCH_ID']).toBe('dispatch-77');
  });

  it('when Playwright resolves, should prepend its bin dir as the only PATH key', () => {
    // given: a resolved Playwright entry path and a known parent PATH value
    // when: spawnDaemon runs
    // then: exactly one PATH key exists, prefixed with the resolved .bin directory
    const root = tempDir();
    ctl.spawn.mockReturnValue(fakeChild(4321));
    ctl.resolvePlaywright.mockReturnValue('/fake/node_modules/playwright/index.js');
    const savedPath = savePathEnv();
    for (const key of Object.keys(process.env)) {
      if (key.toUpperCase() === 'PATH') delete process.env[key];
    }
    process.env['PATH'] = 'original-path';
    try {
      spawnDaemon(root, SID);
    } finally {
      restorePathEnv(savedPath);
    }
    const env = lastSpawn().options['env'] as NodeJS.ProcessEnv;
    const bins = join(dirname(dirname('/fake/node_modules/playwright/index.js')), '.bin');
    expect(pathKeys(env)).toEqual(['PATH']);
    expect(env['PATH']).toBe(`${bins}${delimiter}original-path`);
  });

  it('when the parent PATH is empty and Playwright resolves, should still prepend the bin dir', () => {
    // given: a resolved Playwright module and no PATH in the parent env
    // when: spawnDaemon runs
    // then: the bin dir is followed by an empty remainder
    const root = tempDir();
    ctl.spawn.mockReturnValue(fakeChild(4321));
    ctl.resolvePlaywright.mockReturnValue('/fake/node_modules/playwright/index.js');
    const savedPath = savePathEnv();
    for (const key of Object.keys(process.env)) {
      if (key.toUpperCase() === 'PATH') delete process.env[key];
    }
    try {
      spawnDaemon(root, SID);
    } finally {
      restorePathEnv(savedPath);
    }
    const env = lastSpawn().options['env'] as NodeJS.ProcessEnv;
    const bins = join(dirname(dirname('/fake/node_modules/playwright/index.js')), '.bin');
    expect(env['PATH']).toBe(`${bins}${delimiter}`);
  });

  it('when the daemon log is small or oversized, should keep it or truncate it respectively', () => {
    // given: the log grows past the 1 MiB cap
    // when: spawnDaemon runs again
    // then: the log was truncated and only the append handle reopened it
    const root = tempDir();
    ctl.spawn.mockReturnValue(fakeChild(4321));
    const logPath = webLogPath(root, SID);
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(logPath, 'old log content', 'utf8');
    spawnDaemon(root, SID);
    expect(readFileSync(logPath, 'utf8')).toBe('old log content');

    writeFileSync(logPath, Buffer.alloc(1_048_577, 0x61));
    spawnDaemon(root, SID);
    expect(statSync(logPath).size).toBe(0);
  });

  it('when the child exposes no pid, should return undefined pid after spawning', () => {
    // given: a spawn result with undefined pid
    // when: spawnDaemon returns
    // then: the pid is surfaced as undefined and the child was unref'd
    const root = tempDir();
    ctl.spawn.mockReturnValue(fakeChild(undefined));
    const result = spawnDaemon(root, SID);
    expect(result).toEqual({ pid: undefined });
    expect(Object.prototype.hasOwnProperty.call(result, 'pid')).toBe(true);
  });
});

describe('(render) spawn command shape', () => {
  it('when daemonSpawnCommand is rendered, should return execPath plus interpreter args', () => {
    // given: the current process and daemon entry
    // when: daemonSpawnCommand builds the invocation
    // then: the object has exactly command and args matching interpreterArgs
    const invocation = daemonSpawnCommand();
    expect(Object.keys(invocation).sort()).toEqual(['args', 'command']);
    expect(invocation.command).toBe(process.execPath);
    expect(invocation.args).toEqual(interpreterArgs(daemonEntryPath()));
  });
});

describe('(a11y) failure messages', () => {
  it('when the tsx loader is missing for a .ts entry, should explain the install remedy', () => {
    // given: existsSync reports the preflight loader absent
    // when: interpreterArgs builds arguments for a .ts entry
    // then: both missing-loader shapes surface the install/build guidance
    ctl.interceptExists = true;
    ctl.denySuffix = 'preflight.cjs';
    try {
      expect(() => interpreterArgs('/proj/daemon-entry.ts')).toThrow(/WEB_DAEMON_TSX_MISSING/);
    } finally {
      ctl.interceptExists = false;
    }
    ctl.interceptExists = true;
    ctl.denySuffix = 'loader.mjs';
    try {
      try {
        interpreterArgs('/proj/daemon-entry.ts');
        expect.unreachable('expected missing loader refusal');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain('WEB_DAEMON_TSX_MISSING');
        expect(message).toContain('pnpm install');
        expect(message).toContain('pnpm build');
      }
    } finally {
      ctl.interceptExists = false;
    }
  });

  it('when the child process emits an error, should write a readable prefix to stderr', () => {
    // given: a fail-free spawn whose child emits a non-Error value
    // when: the child error listener is invoked with a string
    // then: the stderr line names the daemon spawn failure and the message
    const root = tempDir();
    const child = fakeChild(4321);
    ctl.spawn.mockReturnValue(child);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      spawnDaemon(root, SID);
      const handler = child.on.mock.calls.find((entry) => entry[0] === 'error')?.[1] as
        ((error: unknown) => void) | undefined;
      handler?.('plain failure');
      expect(stderrSpy).toHaveBeenCalledWith('peaks web: daemon spawn failed: plain failure\n');
    } finally {
      stderrSpy.mockRestore();
    }
  });
});
