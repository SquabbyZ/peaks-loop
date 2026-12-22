// tests/unit/services/runtime/copilot.test.ts
//
// Vendor adapter behavior for GitHub Copilot: environment + home-directory
// detection and the compact subprocess contract (stdout/stderr capture, exit
// code, spawn failures). The child process is mocked so no real binary runs.
//
// Dimensions covered: behavior, integration (real temp home directories),
// render (result shape), a11y (stderr carries the spawn error message).
// Omitted: none.

import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));

vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { CopilotAdapter } from '../../../../src/services/runtime/vendors/copilot.js';

declareDimensions('tests/unit/services/runtime/copilot.test.ts', [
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

const ENV_KEYS = ['GITHUB_COPILOT', 'HOME', 'USERPROFILE'] as const;
let saved: Record<string, string | undefined> = {};
let roots: string[] = [];

function tempHome(withCopilotDir: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-copilot-'));
  roots.push(root);
  if (withCopilotDir) mkdirSync(join(root, '.copilot'), { recursive: true });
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
  vi.unstubAllEnvs();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('behavior — identity and environment detection', () => {
  it('when asked for identity, should expose the copilot id and display name', () => {
    // given: a fresh adapter instance
    // when: its readonly identity fields are read
    // then: the stable id and human display name are returned
    const adapter = new CopilotAdapter();

    expect(adapter.id).toBe('copilot');
    expect(adapter.displayName).toBe('GitHub Copilot');
  });

  it('when GITHUB_COPILOT is 1 or true, should detect without touching home', async () => {
    // given: each truthy GITHUB_COPILOT sentinel and an unset home
    // when: detect runs
    // then: both sentinel spellings return true
    const adapter = new CopilotAdapter();
    for (const value of ['1', 'true']) {
      process.env.GITHUB_COPILOT = value;
      await expect(adapter.detect()).resolves.toBe(true);
    }
  });

  it('when GITHUB_COPILOT is not truthy and home has no .copilot, should return false', () => {
    // given: a non-truthy GITHUB_COPILOT and a HOME directory without .copilot
    // when: detect runs
    // then: the result is false
    const adapter = new CopilotAdapter();
    process.env.GITHUB_COPILOT = 'false';
    process.env.HOME = tempHome(false);

    return expect(adapter.detect()).resolves.toBe(false);
  });
});

describe('integration — home-directory sentinel lookup', () => {
  it('when HOME contains .copilot, should detect even without the env sentinel', async () => {
    // given: a temp HOME with a .copilot directory
    // when: detect runs with no GITHUB_COPILOT value
    // then: the filesystem sentinel yields true
    process.env.HOME = tempHome(true);

    await expect(new CopilotAdapter().detect()).resolves.toBe(true);
  });

  it('when HOME is unset and USERPROFILE contains .copilot, should fall back to USERPROFILE', async () => {
    // given: HOME absent and USERPROFILE pointing at a temp home with .copilot
    // when: detect runs
    // then: the USERPROFILE sentinel yields true
    process.env.USERPROFILE = tempHome(true);

    await expect(new CopilotAdapter().detect()).resolves.toBe(true);
  });

  it('when both HOME and USERPROFILE are absent, should treat home as empty and skip fs', async () => {
    // given: neither HOME nor USERPROFILE is set and no env sentinel exists
    // when: detect runs
    // then: no filesystem lookup makes it true
    await expect(new CopilotAdapter().detect()).resolves.toBe(false);
  });
});

describe('behavior — compact invocation', () => {
  it('when force is omitted, should spawn copilot compact without --force', async () => {
    // given: a mocked child process that closes with code 0
    // when: compact is called with no arguments
    // then: spawn receives only the compact subcommand and the captured result is empty
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CopilotAdapter().compact();
    proc.emit('close', 0);

    await expect(pending).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect(mocks.spawn).toHaveBeenCalledWith('copilot', ['compact'], {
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
    const adapter = new CopilotAdapter();
    const p1 = adapter.compact({ force: true });
    first.emit('close', 0);
    const p2 = adapter.compact({ force: false });
    second.emit('close', 0);

    await Promise.all([p1, p2]);
    expect(mocks.spawn.mock.calls[0]?.[1]).toEqual(['compact', '--force']);
    expect(mocks.spawn.mock.calls[1]?.[1]).toEqual(['compact']);
  });
});

describe('render — stream capture and exit code shape', () => {
  it('when stdout and stderr emit chunks, should concatenate UTF-8 and report the code', async () => {
    // given: a process that emits two stdout chunks, one stderr chunk and exits 2
    // when: compact is called and the events fire
    // then: the result carries the joined streams and non-zero exit code
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CopilotAdapter().compact();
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
    const pending = new CopilotAdapter().compact();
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
    const pending = new CopilotAdapter().compact();
    proc.emit('error', new Error('spawn copilot ENOENT'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: '',
      stderr: 'spawn copilot ENOENT'
    });
  });

  it('when spawn fails after stderr was captured, should separate both messages with a newline', async () => {
    // given: a process that emits stderr data and then an error event
    // when: compact is awaited
    // then: stderr keeps the captured text above the error message
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new CopilotAdapter().compact();
    proc.stderr.emit('data', Buffer.from('warning'));
    proc.emit('error', new Error('killed'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: '',
      stderr: 'warning\nkilled'
    });
  });
});
