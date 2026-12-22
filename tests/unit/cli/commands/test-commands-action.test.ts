// tests/unit/cli/commands/test-commands-action.test.ts
//
// `peaks test` command action and runner wrapper coverage: clear-cache short
// circuit, framework resolution refusals and detection, pattern/flag argv
// shaping, spawn stream collection, PATH-fallback notice, spawn error
// rejection and the action's caught-failure envelope. The subprocess spawn is
// mocked; the runner filesystem layout is seeded in a temp workspace.

import { EventEmitter } from 'node:events';
import type { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const spawnControl = vi.hoisted(() => ({
  replies: [] as Array<(cmd: string, args: string[]) => unknown>,
  calls: [] as Array<{ cmd: string; args: string[]; cwd: string | undefined }>
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: ((cmd: string, args: string[], options?: { cwd?: string }) => {
      spawnControl.calls.push({ cmd, args, cwd: options?.cwd });
      const reply = spawnControl.replies.shift();
      if (reply === undefined) throw new Error(`unexpected spawn: ${cmd}`);
      return reply(cmd, args);
    }) as unknown as typeof actual.spawn
  };
});

import {
  registerTestCommands,
  runRunner,
  type RunRunnerDeps
} from '../../../../src/cli/commands/test-commands.js';

declareDimensions('tests/unit/cli/commands/test-commands-action.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type FakeProc = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };

type ReplySpec = {
  stdoutChunks?: string[];
  stderrChunks?: string[];
  code?: number | null;
  emitError?: Error;
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-test-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  spawnControl.replies = [];
  spawnControl.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function replyOf(spec: ReplySpec): (cmd: string, args: string[]) => unknown {
  return () => {
    const proc = new EventEmitter() as FakeProc;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    queueMicrotask(() => {
      if (spec.emitError !== undefined) {
        proc.emit('error', spec.emitError);
        return;
      }
      for (const chunk of spec.stdoutChunks ?? []) {
        proc.stdout.emit('data', Buffer.from(chunk, 'utf8'));
      }
      for (const chunk of spec.stderrChunks ?? []) {
        proc.stderr.emit('data', Buffer.from(chunk, 'utf8'));
      }
      proc.emit('close', spec.code === undefined ? 0 : spec.code);
    });
    return proc;
  };
}

const PROJECT = resolve('fake', 'project');
const NODE_EXEC = join('fake', 'bin', 'node');
const VITEST_PKG = join(PROJECT, 'node_modules', 'vitest', 'package.json');
const VITEST_ENTRY = join(PROJECT, 'node_modules', 'vitest', 'vitest.mjs');

function localDeps(
  spec: ReplySpec,
  recorded: Array<{ cmd: string; args: string[] }> = []
): RunRunnerDeps {
  const files: Record<string, string> = {
    [VITEST_PKG]: JSON.stringify({ name: 'vitest', bin: { vitest: './vitest.mjs' } })
  };
  const present = new Set<string>([VITEST_PKG, VITEST_ENTRY]);
  const reply = replyOf(spec);
  return {
    platform: 'linux',
    nodeExecPath: NODE_EXEC,
    env: { PATH: join('fake', 'empty-path') },
    existsSync: (path: string) => present.has(path),
    readFileSync: (path: string) => files[path] ?? '{}',
    spawnFn: ((cmd: string, args: string[]) => {
      recorded.push({ cmd, args });
      return reply(cmd, args);
    }) as unknown as typeof spawn
  };
}

function seedLocalVitest(): void {
  const dir = join(ws.path, 'node_modules', 'vitest');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'vitest', bin: { vitest: './vitest.mjs' } }),
    'utf8'
  );
  writeFileSync(join(dir, 'vitest.mjs'), '// fake entry\n', 'utf8');
}

type CapturedOut = {
  stdout: string[];
  stderr: string[];
  text: () => string;
  stderrText: () => string;
};

async function runTestCli(args: readonly string[]): Promise<{
  captured: CapturedOut;
  exitCode: number;
}> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    stdout.push(String(chunk));
    return true;
  }) as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    stderr.push(String(chunk));
    return true;
  }) as never);
  const io = { stdout: () => undefined, stderr: () => undefined };
  const program = new Command();
  program.exitOverride();
  registerTestCommands(program, io);
  process.exitCode = 0;
  try {
    await program.parseAsync(['test', ...args], { from: 'user' });
  } finally {
    vi.restoreAllMocks();
  }
  return {
    captured: {
      stdout,
      stderr,
      text: () => stdout.join(''),
      stderrText: () => stderr.join('')
    },
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function lastCallArgs(): string[] {
  return spawnControl.calls[spawnControl.calls.length - 1]?.args ?? [];
}

describe('(behavior) runRunner stream, fallback and error branches', () => {
  it('when a runner emits stdout and stderr chunks and closes with null, should collect output and default code 0', async () => {
    // given: a local vitest entry and a spawn that emits chunks then closes with null
    // when: runRunner executes the runner
    // then: both streams are concatenated, notice is null and code falls back to 0
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const deps = localDeps(
      { stdoutChunks: ['out1', ' out2'], stderrChunks: ['err'], code: null },
      calls
    );

    const result = await runRunner('vitest', ['run', 'a.test.ts'], PROJECT, deps);

    expect(calls).toEqual([{ cmd: NODE_EXEC, args: [VITEST_ENTRY, 'run', 'a.test.ts'] }]);
    expect(result).toEqual({ code: 0, stdout: 'out1 out2', stderr: 'err', notice: null });
  });

  it('when the runner is only on PATH, should return a visible fallback notice', async () => {
    // given: no local runner and a PATH directory containing vitest
    // when: runRunner resolves and executes it
    // then: the result carries the PATH fallback notice
    const pathDir = join('fake', 'path-dir');
    const onPath = join(pathDir, 'vitest');
    const reply = replyOf({ code: 0 });
    const deps: RunRunnerDeps = {
      platform: 'linux',
      nodeExecPath: NODE_EXEC,
      env: { PATH: pathDir },
      existsSync: (path: string) => path === onPath,
      readFileSync: () => '{}',
      spawnFn: reply as unknown as typeof spawn
    };

    const result = await runRunner('vitest', ['run'], PROJECT, deps);

    expect(result.notice).toContain('falling back');
    expect(result.notice).toContain(onPath);
    expect(result.code).toBe(0);
  });

  it('when spawn emits an error event, should reject with that error', async () => {
    // given: a spawn process that emits an Error event
    // when: runRunner executes the runner
    // then: the error escapes as the rejected value
    const boom = new Error('spawn exploded');
    const deps = localDeps({ emitError: boom });

    await expect(runRunner('vitest', ['run'], PROJECT, deps)).rejects.toBe(boom);
  });

  it('when no runner can be resolved, should reject with RUNNER_NOT_FOUND', async () => {
    // given: an empty project where no runner exists locally or on PATH
    // when: runRunner tries to resolve the runner
    // then: the rejection is the actionable RUNNER_NOT_FOUND message
    const deps: RunRunnerDeps = {
      platform: 'linux',
      env: { PATH: join('fake', 'empty-path') },
      existsSync: () => false,
      readFileSync: () => '{}'
    };

    await expect(runRunner('vitest', ['run'], PROJECT, deps)).rejects.toThrow(/RUNNER_NOT_FOUND/);
  });
});

describe('(render) test command action envelopes', () => {
  it('when a local runner passes in json mode, should report argv and cache status', async () => {
    // given: a project with a local vitest entry and a passing fake run
    // when: peaks test runs with a pattern, --framework vitest and --json
    // then: the JSON envelope reports the argv with --cache and exit code 0
    seedLocalVitest();
    spawnControl.replies.push(replyOf({ stdoutChunks: ['PASS\n'], code: 0 }));

    const { captured, exitCode } = await runTestCli([
      'a.test.ts',
      '--framework',
      'vitest',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(lastCallArgs()).toEqual([
      join(ws.path, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      'a.test.ts',
      '--cache'
    ]);
    const lines = captured.text().trim().split('\n');
    expect(lines[0]).toBe('PASS');
    const envelope = JSON.parse(lines[lines.length - 1] ?? '{}') as {
      ok: boolean;
      data: Record<string, unknown>;
    };
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        framework: 'vitest',
        argv: ['run', 'a.test.ts', '--cache'],
        exitCode: 0,
        fingerprintCache: 'enabled',
        cacheDir: '.peaks/_runtime/test-cache/'
      }
    });
  });

  it('when --all, --changed, --no-cache and --passthrough are set, should pass the expected argv', async () => {
    // given: a local vitest entry and a fake run
    // when: peaks test runs with passthrough and those flags
    // then: --all clears patterns and passthrough builds the run-only argv
    seedLocalVitest();
    spawnControl.replies.push(replyOf({ code: 0 }));

    const { captured, exitCode } = await runTestCli([
      'ignored.test.ts',
      '--all',
      '--changed',
      '--no-cache',
      '--no-cache-result',
      '--passthrough',
      '--framework',
      'vitest',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = JSON.parse(captured.text()) as {
      data: { argv: string[]; fingerprintCache: string };
    };
    expect(envelope.data.argv).toEqual(['run']);
    expect(envelope.data.fingerprintCache).toBe('bypassed');
  });

  it('when --no-cache and --changed are set without passthrough, should append both flags', async () => {
    // given: a local vitest entry and a fake run
    // when: peaks test runs with --no-cache and --changed
    // then: the runner argv keeps the pattern and adds --changed and --no-cache
    seedLocalVitest();
    spawnControl.replies.push(replyOf({ code: 0 }));

    const { captured, exitCode } = await runTestCli([
      'x.test.ts',
      '--no-cache',
      '--changed',
      '--framework',
      'vitest',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = JSON.parse(captured.text()) as { data: { argv: string[] } };
    expect(envelope.data.argv).toEqual(['run', 'x.test.ts', '--changed', '--no-cache']);
  });

  it('when no framework flag is passed, should detect vitest from package.json', async () => {
    // given: a project package.json declaring vitest and a local entry
    // when: peaks test runs without --framework
    // then: vitest is detected and the run proceeds with exit 0
    seedLocalVitest();
    writeFileSync(
      join(ws.path, 'package.json'),
      JSON.stringify({ devDependencies: { vitest: '^5.0.0' } }),
      'utf8'
    );
    spawnControl.replies.push(replyOf({ code: 0 }));

    const { captured, exitCode } = await runTestCli([
      'detected.test.ts',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    const envelope = JSON.parse(captured.text()) as { data: { framework: string } };
    expect(envelope.data.framework).toBe('vitest');
  });
});

describe('(a11y) action refusals and caught failures', () => {
  it('when --clear-cache is passed, should report the cache clear and skip the runner', async () => {
    // given: a temp project with no cache directory
    // when: peaks test runs with --clear-cache and --json
    // then: the cleared envelope is printed, exit stays 0 and nothing spawns
    const { captured, exitCode } = await runTestCli([
      '--clear-cache',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(0);
    expect(JSON.parse(captured.text())).toMatchObject({
      ok: true,
      data: { cleared: true, removed: 0, dir: '.peaks/_runtime/test-cache/' }
    });
    expect(spawnControl.calls).toEqual([]);
  });

  it('when --framework is unknown, should emit INVALID_FRAMEWORK and spawn nothing', async () => {
    // given: an unsupported framework name
    // when: peaks test runs with --framework nope and --json
    // then: the failure envelope names the valid frameworks, exit is 1 and nothing spawns
    const { captured, exitCode } = await runTestCli([
      '--framework',
      'nope',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(captured.text()) as { ok: boolean; error: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toContain('INVALID_FRAMEWORK');
    expect(parsed.error).toContain('jest, vitest, mocha');
    expect(spawnControl.calls).toEqual([]);
  });

  it('when no framework is detected in text mode, should print NO_TEST_FRAMEWORK on stderr', async () => {
    // given: a temp project without package.json or --framework
    // when: peaks test runs without --json
    // then: stderr names NO_TEST_FRAMEWORK and exit is 1
    const { captured, exitCode } = await runTestCli(['--project', ws.path]);

    expect(exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('NO_TEST_FRAMEWORK:');
    expect(spawnControl.calls).toEqual([]);
  });

  it('when the runner spawn fails, should emit the failure through the action catch', async () => {
    // given: a local vitest entry and a spawn that emits an error
    // when: peaks test runs in JSON mode
    // then: the JSON failure carries the error message and exit code is 1
    seedLocalVitest();
    spawnControl.replies.push(replyOf({ emitError: new Error('spawn exploded') }));

    const { captured, exitCode } = await runTestCli([
      '--framework',
      'vitest',
      '--project',
      ws.path,
      '--json'
    ]);

    expect(exitCode).toBe(1);
    expect(JSON.parse(captured.text())).toEqual({ ok: false, error: 'spawn exploded' });
  });
});
