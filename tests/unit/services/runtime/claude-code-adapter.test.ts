// tests/unit/services/runtime/claude-code-adapter.test.ts
//
// Vendor adapter behavior for Claude Code: environment detection and the
// compact subprocess contract (argv, stdout/stderr capture, exit code, spawn
// failures). The child process is mocked so no real binary runs.
//
// Dimensions covered: behavior, integration (env boundary), render (result
// shape), a11y (stderr carries the spawn error message).

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));

vi.mock('node:child_process', () => ({ spawn: mocks.spawn }));

import { declareDimensions } from '../../_setup/4dim-template.js';
import { ClaudeCodeAdapter } from '../../../../src/services/runtime/vendors/claude-code.js';

declareDimensions('tests/unit/services/runtime/claude-code-adapter.test.ts', [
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

const ENV_KEYS = ['CLAUDE_CODE', 'CLAUDE_CODE_ENTRYPOINT'] as const;
let saved: Record<string, string | undefined> = {};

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
});

describe('behavior — identity and environment detection', () => {
  it('when asked for identity, should expose the claude-code id and display name', () => {
    // given: a fresh adapter instance
    // when: its readonly identity fields are read
    // then: the stable id and human display name are returned
    const adapter = new ClaudeCodeAdapter();

    expect(adapter.id).toBe('claude-code');
    expect(adapter.displayName).toBe('Claude Code');
  });

  it('when CLAUDE_CODE is 1 or true, should detect the vendor', async () => {
    // given: each truthy CLAUDE_CODE sentinel spelling
    // when: detect runs
    // then: both sentinel spellings return true
    const adapter = new ClaudeCodeAdapter();
    for (const value of ['1', 'true']) {
      process.env.CLAUDE_CODE = value;
      await expect(adapter.detect()).resolves.toBe(true);
    }
  });

  it('when neither env var is set, should report not detected', async () => {
    // given: no CLAUDE_CODE or CLAUDE_CODE_ENTRYPOINT value
    // when: detect runs
    // then: the result is false
    await expect(new ClaudeCodeAdapter().detect()).resolves.toBe(false);
  });

  it('when CLAUDE_CODE is a non-truthy string and entrypoint is empty, should return false', async () => {
    // given: CLAUDE_CODE set to spelling variants that are not sentinels
    // when: detect runs with an empty entrypoint
    // then: none of the non-truthy spellings detect the vendor
    const adapter = new ClaudeCodeAdapter();
    process.env.CLAUDE_CODE_ENTRYPOINT = '';
    for (const value of ['false', '0', '']) {
      process.env.CLAUDE_CODE = value;
      await expect(adapter.detect()).resolves.toBe(false);
    }
  });
});

describe('integration — entrypoint environment boundary', () => {
  it('when CLAUDE_CODE_ENTRYPOINT is non-empty, should detect without the sentinel', async () => {
    // given: a non-empty entrypoint and a non-truthy CLAUDE_CODE
    // when: detect runs
    // then: the entrypoint length branch returns true
    process.env.CLAUDE_CODE = 'false';
    process.env.CLAUDE_CODE_ENTRYPOINT = 'cli';

    await expect(new ClaudeCodeAdapter().detect()).resolves.toBe(true);
  });
});

describe('behavior — compact invocation', () => {
  it('when force is omitted, should spawn claude compact without --force', async () => {
    // given: a mocked child process that closes with code 0
    // when: compact is called with no arguments
    // then: spawn receives only the compact verb and the result is empty
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new ClaudeCodeAdapter().compact();
    proc.emit('close', 0);

    await expect(pending).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect(mocks.spawn).toHaveBeenCalledWith('claude', ['--compact'], {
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
    const adapter = new ClaudeCodeAdapter();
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
    const pending = new ClaudeCodeAdapter().compact();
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
    const pending = new ClaudeCodeAdapter().compact();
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
    const pending = new ClaudeCodeAdapter().compact();
    proc.emit('error', new Error('spawn claude ENOENT'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: '',
      stderr: 'spawn claude ENOENT'
    });
  });

  it('when spawn fails after stderr was captured, should separate both messages with a newline', async () => {
    // given: a process that emits stderr data and then an error event
    // when: compact is awaited
    // then: stderr keeps the captured text above the error message
    const proc = makeProc();
    mocks.spawn.mockReturnValue(proc);
    const pending = new ClaudeCodeAdapter().compact();
    proc.stderr.emit('data', Buffer.from('warning'));
    proc.stdout.emit('data', Buffer.from('partial'));
    proc.emit('error', new Error('killed'));

    await expect(pending).resolves.toEqual({
      exitCode: 127,
      stdout: 'partial',
      stderr: 'warning\nkilled'
    });
  });
});
