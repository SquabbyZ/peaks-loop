// tests/unit/services/design/designlang-branches.test.ts
//
// Branch coverage for the designlang adapter with the child-process and
// filesystem seams controlled: evidence refusals and page counts, both stream
// and exit-code shapes, error-vs-close settling, timeout with and without a
// pid, the win32 taskkill and POSIX group-kill paths, and the grade-report
// stat/read error branches.
//
// Dimensions covered:
//   - behavior:    parsing, exit classification, and timeout/error outcomes
//   - integration: mocked spawn/execFile/stat/readFile seams around real fs
//   - a11y:        refusal messages name the subcommand and unreadable path
// Omitted:
//   - render: argument vectors are covered in the existing designlang suite

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/design/designlang-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'argument vectors are asserted in tests/unit/design/designlang.test.ts'
    }
  ]
);

type SpawnFn = typeof import('node:child_process').spawn;
type ExecFileFn = typeof import('node:child_process').execFile;

const hooks = vi.hoisted(() => ({
  spawn: null as SpawnFn | null,
  execFile: null as ExecFileFn | null,
  readFile: null as ((...args: unknown[]) => Promise<unknown>) | null,
  stat: null as ((...args: unknown[]) => Promise<unknown>) | null
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = ((...args: unknown[]) => {
    const impl = hooks.spawn as unknown as ((...a: unknown[]) => unknown) | null;
    return impl !== null
      ? impl(...args)
      : (actual.spawn as unknown as (...a: unknown[]) => unknown)(...args);
  }) as unknown as SpawnFn;
  const execFile = ((...args: unknown[]) => {
    const impl = hooks.execFile as unknown as ((...a: unknown[]) => unknown) | null;
    return impl !== null
      ? impl(...args)
      : (actual.execFile as unknown as (...a: unknown[]) => unknown)(...args);
  }) as unknown as ExecFileFn;
  return { ...actual, spawn, execFile };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = ((...args: unknown[]) => {
    if (hooks.readFile !== null) return hooks.readFile(...args);
    return (actual.readFile as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
  }) as unknown as typeof actual.readFile;
  const stat = ((...args: unknown[]) => {
    if (hooks.stat !== null) return hooks.stat(...args);
    return (actual.stat as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
  }) as unknown as typeof actual.stat;
  return { ...actual, readFile, stat };
});

import {
  parseDesignlangEvidence,
  readGradeEvidence,
  runDesignlang
} from '../../../../src/services/design/designlang.js';

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const roots: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { configurable: true, value });
}

class FakeStream extends EventEmitter {
  setEncoding(_encoding: BufferEncoding): this {
    return this;
  }
}

class FakeChild extends EventEmitter {
  pid: number | undefined;
  readonly stdout = new FakeStream();
  readonly stderr = new FakeStream();

  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
  }
}

function useChild(child: FakeChild): { args: () => unknown[] } {
  let captured: unknown[] = [];
  hooks.spawn = ((...args: unknown[]) => {
    captured = args;
    return child;
  }) as unknown as SpawnFn;
  return { args: () => captured };
}

function useExecFile(error: Error | null): { args: () => unknown[] } {
  let captured: unknown[] = [];
  hooks.execFile = ((...args: unknown[]) => {
    captured = args;
    const callback = args[args.length - 1] as (err: Error | null) => void;
    callback(error);
  }) as unknown as ExecFileFn;
  return { args: () => captured };
}

afterEach(() => {
  hooks.spawn = null;
  hooks.execFile = null;
  hooks.readFile = null;
  hooks.stat = null;
  vi.restoreAllMocks();
  if (originalPlatform !== undefined) {
    Object.defineProperty(process, 'platform', originalPlatform);
  }
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: behavior — evidence parsing and run outcomes', () => {
  it('when stdout is a valid grade object, should count pages or default to one', () => {
    // given: grade payloads with a pages array and without one
    // when: both are parsed
    // then: the page array length is used when present and one otherwise
    const withPages = parseDesignlangEvidence({
      kind: 'grade',
      stdout: JSON.stringify({ generatedAt: '2026-12-23T00:00:00.000Z', pages: [{}, {}, {}] })
    });
    const withoutPages = parseDesignlangEvidence({
      kind: 'grade',
      stdout: JSON.stringify({ generatedAt: '2026-12-23T00:00:00.000Z' })
    });
    expect(withPages.ok).toBe(true);
    expect(withPages.ok ? withPages.pages : 0).toBe(3);
    expect(withoutPages.ok).toBe(true);
    expect(withoutPages.ok ? withoutPages.pages : 0).toBe(1);
  });

  it('when the child streams data and closes successfully, should capture both streams', async () => {
    // given: a fake child with a pid and a spawn call capturing arguments
    // when: the child writes two stdout chunks, one stderr chunk, and closes 0
    // then: both streams are concatenated and the exit code is reported
    const child = new FakeChild(1234);
    const spawnArgs = useChild(child);
    const running = runDesignlang({ entryPath: '/entry.mjs', args: ['--x'] });
    child.stdout.emit('data', '{"a":');
    child.stdout.emit('data', '1}');
    child.stderr.emit('data', 'warning');
    child.emit('close', 0, null);
    const result = await running;
    expect(result).toEqual({
      exitCode: 0,
      stdout: '{"a":1}',
      stderr: 'warning',
      timedOut: false
    });
    expect(spawnArgs.args().slice(0, 2)).toEqual([process.execPath, ['/entry.mjs', '--x']]);
  });

  it('when the child closes with a non-zero code or a signal, should classify each exit', async () => {
    // given: close events with a non-zero code, a signal, and a null code/signal
    // when: each fake child closes with its code/signal pair
    // then: the code is kept, a signal maps to -1, and a null pair maps to 0
    const cases: ReadonlyArray<readonly [number | null, NodeJS.Signals | null, number]> = [
      [2, null, 2],
      [null, 'SIGTERM', -1],
      [null, null, 0]
    ];
    for (const [code, signal, expected] of cases) {
      const child = new FakeChild(99);
      useChild(child);
      const running = runDesignlang({ entryPath: '/entry.mjs', args: [] });
      child.emit('close', code, signal);
      const result = await running;
      expect(result.exitCode, `${String(code)}/${String(signal)}`).toBe(expected);
      expect(result.timedOut).toBe(false);
    }
  });

  it('when the child emits an error and then closes, should settle once with the error text', async () => {
    // given: a fake child that errors during spawn and later closes
    // when: the error arrives before the close event
    // then: the error settles the run at -1 and the late close is ignored
    const child = new FakeChild(77);
    useChild(child);
    const running = runDesignlang({ entryPath: '/entry.mjs', args: [] });
    child.emit('error', new Error('spawn exploded'));
    child.emit('close', 0, null);
    const result = await running;
    expect(result.exitCode).toBe(-1);
    expect(result.stderr).toBe('spawn exploded');
    expect(result.timedOut).toBe(false);
  });

  it('when a timed-out child has no pid, should settle abnormal and ignore later events', async () => {
    // given: a fake child without a pid
    // when: the short timeout elapses and late error/close events are emitted
    // then: the timeout settles once as abnormal and late events do not change it
    const child = new FakeChild(undefined);
    useChild(child);
    const running = runDesignlang({ entryPath: '/entry.mjs', args: [], timeoutMs: 10 });
    const result = await running;
    child.emit('error', new Error('late error'));
    child.emit('close', 0, null);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBe(-1);
    expect(result.stderr).toBe('');
  });
});

describe('Scenario: integration — tree kill and grade-file failure branches', () => {
  it('when timing out on win32, should invoke taskkill for the child pid', async () => {
    // given: the win32 platform and fake taskkill callbacks with success and failure
    // when: the timeout elapses and the tree kill is invoked
    // then: taskkill is called for the tree and the timeout still settles abnormal
    setPlatform('win32');
    for (const error of [null, new Error('taskkill denied')]) {
      const child = new FakeChild(4242);
      useChild(child);
      const execArgs = useExecFile(error);
      const result = await runDesignlang({ entryPath: '/entry.mjs', args: [], timeoutMs: 10 });
      expect(result.timedOut).toBe(true);
      expect(result.exitCode).toBe(-1);
      expect(execArgs.args()[0]).toBe('taskkill');
      expect(execArgs.args()[1]).toEqual(['/T', '/F', '/PID', '4242']);
      expect(execArgs.args()[2]).toEqual({ windowsHide: true });
    }
  });

  it('when timing out on POSIX, should signal the process group and tolerate failure', async () => {
    // given: the POSIX platform with a succeeding then throwing process.kill
    // when: the timeout elapses and the group kill runs
    // then: the group is signalled and even a kill failure settles the timeout
    setPlatform('linux');
    for (const shouldThrow of [false, true]) {
      const child = new FakeChild(4343);
      useChild(child);
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
        if (shouldThrow) throw new Error('no such group');
        return true;
      });
      const result = await runDesignlang({ entryPath: '/entry.mjs', args: [], timeoutMs: 10 });
      expect(result.timedOut).toBe(true);
      expect(result.exitCode).toBe(-1);
      expect(kill).toHaveBeenCalledWith(-4343, 'SIGKILL');
      kill.mockRestore();
    }
  });

  it('when a fresh grade report exists, should parse it as evidence', async () => {
    // given: an out dir holding a valid grade report with a fresh mtime
    // when: the grade evidence is read without a lower time bound
    // then: the report is accepted as positive evidence
    const outDir = tempDir('peaks-designlang-valid-');
    writeFileSync(
      join(outDir, 'run.grade.json'),
      JSON.stringify({ generatedAt: '2026-12-23T00:00:00.000Z', overall: 'A' }),
      'utf8'
    );
    const result = await readGradeEvidence(outDir, 0);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.raw.overall : null).toBe('A');
  });

  it('when stat fails for a grade candidate, should skip it and report no evidence', async () => {
    // given: a grade candidate whose stat call fails
    // when: the grade evidence is read
    // then: the stat failure is skipped and absence is reported instead
    const outDir = tempDir('peaks-designlang-stat-');
    writeFileSync(join(outDir, 'run.grade.json'), '{"generatedAt":"2026-12-23T00:00:00Z"}', 'utf8');
    hooks.stat = async () => {
      throw new Error('stat boom');
    };
    const result = await readGradeEvidence(outDir, 0);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected no evidence');
    expect(result.code).toBe('DESIGN_RENDER_NO_EVIDENCE');
    expect(result.message).toContain('no *.grade.json report');
  });

  it('when the newest grade report cannot be read, should report the error detail', async () => {
    // given: a grade candidate whose read fails with an Error and then a string
    // when: each read failure is raised while reading the grade evidence
    // then: the refusal names the unreadable path and the error detail
    const outDir = tempDir('peaks-designlang-read-');
    writeFileSync(join(outDir, 'run.grade.json'), '{"generatedAt":"2026-12-23T00:00:00Z"}', 'utf8');
    const details: Array<{ error: unknown; expected: string }> = [
      { error: new Error('read boom'), expected: 'read boom' },
      { error: 'string boom', expected: 'string boom' }
    ];
    for (const { error, expected } of details) {
      hooks.readFile = async () => {
        throw error;
      };
      const result = await readGradeEvidence(outDir, 0);
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected no evidence');
      expect(result.code).toBe('DESIGN_RENDER_NO_EVIDENCE');
      expect(result.message).toContain('could not read');
      expect(result.message).toContain(expected);
    }
  });
});

describe('Scenario: a11y — refusal messages name the subcommand', () => {
  it('when a verify-ui payload lacks a finite score, should refuse and name verify-ui', () => {
    // given: a verify-ui JSON object with a boolean pass but no onBrand score
    // when: the stdout evidence is parsed
    // then: the refusal names the subcommand and the missing field
    const result = parseDesignlangEvidence({ kind: 'verify-ui', stdout: '{"pass":true}' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected no evidence');
    expect(result.message).toContain('designlang verify-ui produced no evidence');
    expect(result.message).toContain('onBrand');
  });

  it('when stats emits JSON, should refuse it as a usability probe not a verdict', () => {
    // given: a stats JSON object
    // when: the stdout evidence is parsed
    // then: the refusal names stats as not a verdict document
    const result = parseDesignlangEvidence({ kind: 'stats', stdout: '{"pages":1}' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected no evidence');
    expect(result.message).toContain('designlang stats produced no evidence');
    expect(result.message).toContain('not a verdict document');
  });
});
