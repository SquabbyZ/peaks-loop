// tests/unit/services/runtime/codex-adapter.test.ts
//
// Vendor adapter behavior for Codex: CODEX_HOME / ~/.codex detection and the
// compact subprocess contract (argv, stdout/stderr capture, exit code, spawn
// failures). Uses real temp home directories and a mocked child process.
//
// Dimensions covered: behavior, integration (real temp homes + env boundary),
// render (result shape), a11y (stderr carries the spawn error message).

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));

vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { CodexAdapter } from '../../../../src/services/runtime/vendors/codex.js';

declareDimensions('tests/unit/services/runtime/codex-adapter.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type FakeStream = EventEmitter;
type FakeProc = EventEmitter & { stdout: FakeStream; stderr: FakeStream };

function makeProc(): FakeProc {
  const proc = new EventEmitter() as FakeProc;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  return proc;
}

const ENV_KEYS = ['CODEX_HOME', 'HOME', 'USERPROFILE'] as const;
let saved: Record<string, string | undefined> = {};
let roots: string[] = [];

function tempHome(withCodexDir: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-codex-'));
  roots.push(root);
  if (withCodexDir) mkdirSync(join(root, '.codex'), { recursive: true });
  return root;
}

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  mocks.spawn.mockReset();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('behavior — identity and environment detection', () => {
  it('when asked for identity, should expose the codex id and display name', () => {
    // given: a fresh adapter instance
    // when: its readonly identity fields are read
    // then: the stable id and human display name are returned
    const adapter = new CodexAdapter();

    expect(adapter.id).toBe('codex');
    expect(adapter.displayName).toBe('Codex');
  });

  it('when CODEX_HOME is non-empty, should detect without touching the filesystem', async () => {
    // given: a non-empty CODEX_HOME and no home directories
    // when: detect runs
    // then: the env sentinel yields true
    process.env.CODEX_HOME = '/some/codex-home';

    await expect(new CodexAdapter().detect()).resolves.toBe(true);
  });

  it('when CODEX_HOME is empty and home has no .codex, should return false', async () => {
    // given: an empty CODEX_HOME and a HOME directory without .codex
    // when: detect runs
    // then: the empty sentinel is ignored and the fs check yields false
    process.env.CODEX_HOME = '';
    process.env.HOME = tempHome(false);

    await expect(new CodexAdapter().detect()).resolves.toBe(false);
  });
});

describe('integration — home-directory sentinel lookup', () => {
  it('when HOME contains .codex, should detect even without CODEX_HOME', async () => {
    // given: a temp HOME with a .codex directory
    // when: detect runs with no CODEX_HOME value
    // then: the filesystem sentinel yields true
    process.env.HOME = tempHome(true);

    await expect(new CodexAdapter().detect()).resolves.toBe(true);
  });

  it('when HOME is unset and USERPROFILE contains .codex, should fall back to USERPROFILE', async () => {
    // given: HOME absent and USERPROFILE pointing at a temp home with .codex
    // when: detect runs
    // then: the USERPROFILE sentinel yields true
    process.env.USERPROFILE = tempHome(true);

    await expect(new CodexAdapter().detect()).resolves.toBe(true);
  });

  it('when both HOME and USERPROFILE are absent, should treat home as empty and skip fs', async () => {
    // given: neither HOME nor USERPROFILE is set and no env sentinel exists
    // when: detect runs
    // then: no filesystem lookup makes it true
    await expect(new CodexAdapter().detect()).resolves.toBe(false);
  });
});

describe('behavior — compact invocation', () => {
  it('when force is omitted, should spawn codex compact without --force', async () => {
    // given: a mocked child process that closes with code 0
    // when: compact is called with no arguments
    // then: spawn receives only the compact verb and the result is empty
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CodexAdapter().compact();
    proc.emit('close', 0);

    await expect(pending).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect(mocks.spawn).toHaveBeenCalledWith('codex', ['--compact'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
  });

  it('when force is true, should append --force and keep force false inert', async () => {
    // given: two mocked child processes
    // when: compact is called with force true and force false
    // then: only the truthy call carries --force in argv
    const first = makeProc();
    const second = makeProc();
    mocks.spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const adapter = new CodexAdapter();
    const p1 = adapter.compact({ force: true });
    first.emit('close', 0);
    const p2 = adapter.compact({ force: false });
    second.emit('close', 0);

    await Promise.all([p1, p2]);
    expect(mocks.spawn.mock.calls[0]?.[1]).toEqual(['--compact', '--force']);
    expect(mocks.spawn.mock.calls[1]?.[1]).toEqual(['--compact']);
  });
});

describe('render — stream capture and exit code shape', () => {
  it('when stdout and stderr emit chunks, should concatenate UTF-8 and report the code', async () => {
    // given: a process that emits two stdout chunks, one stderr chunk and exits 2
    // when: compact is called and the events fire
    // then: the result carries the joined streams and non-zero exit code
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CodexAdapter().compact();
    proc.stdout.emit('data', Buffer.from('hello '));
    proc.stdout.emit('data', Buffer.from('world'));
    proc.stderr.emit('data', Buffer.from('bad'));
    proc.emit('close', 2);

    await expect(pending).resolves.toEqual({ exitCode: 2, stdout: 'hello world', stderr: 'bad' });
  });

  it('when the process closes with a null code, should default exitCode to zero', async () => {
    // given: a process that emits close with null
    // when: compact is awaited
    // then: the result normalises the missing exit code to 0
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CodexAdapter().compact();
    proc.emit('close', null);

    await expect(pending).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });
});

describe('a11y — spawn failure diagnostic', () => {
  it('when spawn fails without prior stderr, should report 127 and the error message', async () => {
    // given: a process that emits an ENOENT error with empty stderr
    // when: compact is awaited
    // then: exitCode is 127 and stderr carries the failure text
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CodexAdapter().compact();
    proc.emit('error', new Error('spawn codex ENOENT'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: '',
      stderr: 'spawn codex ENOENT'
    });
  });

  it('when spawn fails after stderr was captured, should separate both messages with a newline', async () => {
    // given: a process that emits stderr data and then an error event
    // when: compact is awaited
    // then: stderr keeps the captured text above the error message
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CodexAdapter().compact();
    proc.stderr.emit('data', Buffer.from('warning'));
    proc.emit('error', new Error('killed'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: '',
      stderr: 'warning\nkilled'
    });
  });
});
