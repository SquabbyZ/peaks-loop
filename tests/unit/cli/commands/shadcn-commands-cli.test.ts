// tests/unit/cli/commands/shadcn-commands-cli.test.ts
//
// `peaks shadcn init` dynamic wrapper: argv construction, spawn outcome states
// (ok / shadcn-missing / execution-failed), success and failure envelopes and
// the exit-code contract. The upstream `spawnSync` is mocked; no subprocess is
// ever started.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn()
}));

const { spawnSync } = await import('node:child_process');
const childMock = { spawnSync } as unknown as {
  spawnSync: {
    mockReset(): void;
    mockImplementation(fn: (...args: unknown[]) => unknown): void;
    mock: { calls: unknown[][] };
  };
};

import {
  SHADCN_PACKAGE,
  buildShadcnInitArgs,
  registerShadcnCommands,
  runShadcnInit
} from '../../../../src/cli/commands/shadcn-commands.js';

declareDimensions('tests/unit/cli/commands/shadcn-commands-cli.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-shadcn-cmd-');
  childMock.spawnSync.mockReset();
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function setSpawnResult(result: unknown): void {
  childMock.spawnSync.mockImplementation(() => result);
}

function lastSpawnArgs(): string[] {
  const call = childMock.spawnSync.mock.calls[childMock.spawnSync.mock.calls.length - 1];
  return (call?.[1] as string[] | undefined) ?? [];
}

async function runCli(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerShadcnCommands(program, io);
  await program.parseAsync(['shadcn', 'init', ...args], { from: 'user' });
  return {
    stdout: captured.text(),
    stderr: captured.stderrText(),
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

describe('(behavior) argv builder and spawn outcomes', () => {
  it('when template is empty and yes is absent, should omit both flags', () => {
    // given: a preset, an empty template string and no yes flag
    // when: buildShadcnInitArgs builds the upstream argv
    // then: only the pinned package and preset are forwarded
    const args = buildShadcnInitArgs({ preset: 'p', template: '', yes: false });
    expect(args).toEqual(['--package', SHADCN_PACKAGE, '--', 'shadcn', 'init', '--preset', 'p']);
    expect(args).not.toContain('--template');
    expect(args).not.toContain('--yes');
  });

  it('when spawn reports status 0, should return state ok with trimmed outputs', () => {
    // given: spawnSync returning status 0 with stdout and stderr strings
    // when: runShadcnInit runs with an explicit timeout
    // then: the result is ok, carries both streams and forwards the timeout
    setSpawnResult({ status: 0, stdout: 'scaffolded\n', stderr: 'notice\n' });
    const result = runShadcnInit({
      cwd: ws.path,
      preset: 'abc',
      template: 'vite',
      yes: true,
      timeoutMs: 1234
    });
    expect(result.state).toBe('ok');
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('scaffolded\n');
    expect(result.stderr).toBe('notice\n');
    expect(result.argv).toContain('--template');
    expect(result.argv).toContain('--yes');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    const call = childMock.spawnSync.mock.calls[0];
    const options = call?.[2] as { cwd?: string; timeout?: number } | undefined;
    expect(options?.cwd).toBe(ws.path);
    expect(options?.timeout).toBe(1234);
  });

  it('when spawn omits stdout, stderr and timeout, should use empty strings and the default timeout', () => {
    // given: spawnSync returning only status 0
    // when: runShadcnInit runs without timeoutMs
    // then: stdout/stderr are empty and spawn receives the 300000ms default
    setSpawnResult({ status: 0 });
    const result = runShadcnInit({ cwd: ws.path, preset: 'abc' });
    expect(result.state).toBe('ok');
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
    const options = childMock.spawnSync.mock.calls[0]?.[2] as { timeout?: number } | undefined;
    expect(options?.timeout).toBe(300_000);
  });

  it('when spawn reports a non-zero status, should return execution-failed with the exit code', () => {
    // given: spawnSync returning a failure status with non-string streams
    // when: runShadcnInit runs
    // then: the state is execution-failed, streams are empty and exitCode is preserved
    setSpawnResult({ status: 3, stdout: null, stderr: 42 });
    const result = runShadcnInit({ cwd: ws.path, preset: 'abc' });
    expect(result.state).toBe('execution-failed');
    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('when spawn reports an error without stderr, should fall back to the error message', () => {
    // given: spawnSync returning an error and an empty stderr
    // when: runShadcnInit runs
    // then: the state is shadcn-missing and stderr carries the error message
    setSpawnResult({ status: null, stdout: '', stderr: '', error: new Error('spawn npx ENOENT') });
    const result = runShadcnInit({ cwd: ws.path, preset: 'abc' });
    expect(result.state).toBe('shadcn-missing');
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toBe('spawn npx ENOENT');
  });

  it('when spawn reports an error with stderr text, should keep the stderr text', () => {
    // given: spawnSync returning an error and a non-empty stderr string
    // when: runShadcnInit runs
    // then: the result preserves the stderr text instead of the error message
    setSpawnResult({
      status: null,
      stdout: undefined,
      stderr: 'npm registry unreachable',
      error: new Error('spawn failed')
    });
    const result = runShadcnInit({ cwd: ws.path, preset: 'abc' });
    expect(result.state).toBe('shadcn-missing');
    expect(result.stderr).toBe('npm registry unreachable');
    expect(result.stdout).toBe('');
  });
});

describe('(render) CLI envelopes for success and failure', () => {
  it('when upstream succeeds with --json, should emit an ok envelope forwarding template and yes', async () => {
    // given: spawnSync succeeding and a preset/template/yes invocation
    // when: shadcn init runs with --json
    // then: the envelope reports ok with the argv on next actions
    setSpawnResult({ status: 0, stdout: 'done', stderr: '' });
    const result = await runCli([
      '--preset',
      'abc123',
      '--template',
      'vite',
      '--project',
      ws.path,
      '--yes',
      '--json'
    ]);
    const envelope = JSON.parse(result.stdout) as {
      ok: boolean;
      command: string;
      data: { state: string; argv: string[] };
      nextActions: string[];
    };
    expect(result.exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('shadcn.init');
    expect(envelope.data.state).toBe('ok');
    expect(envelope.data.argv).toContain('--template');
    expect(envelope.nextActions.join('\n')).toContain('Upstream argv: npx');
    expect(lastSpawnArgs()).toEqual(expect.arrayContaining(['--template', 'vite', '--yes']));
  });

  it('when upstream succeeds without --json, should print the data and next actions', async () => {
    // given: spawnSync succeeding and no template/yes flags
    // when: shadcn init runs without --json
    // then: stdout prints the data JSON and the next action lines omit template
    setSpawnResult({ status: 0, stdout: 'done', stderr: '' });
    const result = await runCli(['--preset', 'abc123', '--project', ws.path]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"state": "ok"');
    expect(result.stdout).toContain('next: Upstream argv: npx');
    expect(lastSpawnArgs()).not.toContain('--template');
    expect(lastSpawnArgs()).not.toContain('--yes');
  });

  it('when an empty template option is passed, should omit --template from the upstream argv', async () => {
    // given: an empty --template value
    // when: shadcn init runs with --json
    // then: the builder omits the template flag entirely
    setSpawnResult({ status: 0, stdout: '', stderr: '' });
    const result = await runCli([
      '--preset',
      'abc',
      '--template',
      '',
      '--project',
      ws.path,
      '--json'
    ]);
    expect(result.exitCode).toBe(0);
    expect(lastSpawnArgs()).not.toContain('--template');
  });

  it('when upstream is missing in JSON mode, should emit SHADCN_UNAVAILABLE and exit 1', async () => {
    // given: spawnSync returning an error
    // when: shadcn init runs with --json
    // then: the fail envelope names SHADCN_UNAVAILABLE and exit code is 1
    setSpawnResult({ status: null, error: new Error('spawn npx ENOENT') });
    const result = await runCli(['--preset', 'abc', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SHADCN_UNAVAILABLE');
    expect(envelope.message).toContain('could not resolve');
  });

  it('when upstream is missing in human mode, should write the failure to stderr', async () => {
    // given: spawnSync returning an error
    // when: shadcn init runs without --json
    // then: stderr names SHADCN_UNAVAILABLE and exit code is 1
    setSpawnResult({ status: null, error: new Error('spawn npx ENOENT') });
    const result = await runCli(['--preset', 'abc', '--project', ws.path]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SHADCN_UNAVAILABLE');
    expect(result.stderr).toContain(`could not resolve ${SHADCN_PACKAGE}`);
  });

  it('when upstream exits non-zero in JSON mode, should emit SHADCN_INIT_FAILED', async () => {
    // given: spawnSync returning status 2
    // when: shadcn init runs with --json
    // then: the fail envelope names SHADCN_INIT_FAILED with the exit code
    setSpawnResult({ status: 2, stdout: '', stderr: 'bad preset' });
    const result = await runCli(['--preset', 'abc', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as { ok: boolean; code: string; message: string };
    expect(result.exitCode).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SHADCN_INIT_FAILED');
    expect(envelope.message).toContain('exited with code 2');
  });

  it('when upstream exits non-zero in human mode, should write the failure to stderr', async () => {
    // given: spawnSync returning status 2
    // when: shadcn init runs without --json
    // then: stderr names SHADCN_INIT_FAILED and exit code is 1
    setSpawnResult({ status: 2, stdout: '', stderr: 'bad preset' });
    const result = await runCli(['--preset', 'abc', '--project', ws.path]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SHADCN_INIT_FAILED');
    expect(result.stderr).toContain('exited with code 2');
  });
});

describe('(integration) spawn narrowing and command wiring', () => {
  it('when spawn becomes available again, should keep the invocation cwd inside the project', async () => {
    // given: spawnSync succeeding and a project path
    // when: shadcn init runs with --project
    // then: spawnSync is called with that cwd and the default timeout
    setSpawnResult({ status: 0, stdout: '', stderr: '' });
    await runCli(['--preset', 'abc', '--project', ws.path, '--json']);
    const options = childMock.spawnSync.mock.calls[0]?.[2] as
      { cwd?: string; timeout?: number } | undefined;
    expect(options?.cwd).toBe(ws.path);
    expect(options?.timeout).toBe(300_000);
  });

  it('when the subcommand is registered, should default --project to the dot and --yes to false', () => {
    // given: a fresh program and a captured io
    // when: registerShadcnCommands registers shadcn init
    // then: the documented options exist with their defaults
    const { io } = makeCapturedIo();
    const program = new Command();
    registerShadcnCommands(program, io);
    const shadcn = program.commands.find((c) => c.name() === 'shadcn');
    const init = shadcn?.commands.find((c) => c.name() === 'init');
    const project = init?.options.find((o) => o.long === '--project');
    const yes = init?.options.find((o) => o.long === '--yes');
    expect(project?.defaultValue).toBe('.');
    expect(yes?.defaultValue).toBe(false);
  });
});

describe('(a11y) user-facing failure guidance', () => {
  it('when the upstream fails, should include the pinned package and retry guidance', async () => {
    // given: spawnSync failing with a non-zero status
    // when: shadcn init runs in JSON mode
    // then: next actions name the pinned package and a retry command
    setSpawnResult({ status: 1, stdout: '', stderr: 'nope' });
    const result = await runCli(['--preset', 'abc', '--project', ws.path, '--json']);
    const envelope = JSON.parse(result.stdout) as { nextActions: string[] };
    expect(envelope.nextActions).toContain(`Pinned package: ${SHADCN_PACKAGE}`);
    expect(envelope.nextActions.join('\n')).toContain(
      `Retry with: npx --package ${SHADCN_PACKAGE} -- shadcn init --preset <code>`
    );
  });

  it('when the preset option is omitted, should refuse with the required-option error', async () => {
    // given: a fresh program whose output is silenced
    // when: shadcn init runs without --preset
    // then: Commander rejects with the required option message
    const program = new Command();
    program.exitOverride();
    program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
    registerShadcnCommands(program, makeCapturedIo().io);
    await expect(program.parseAsync(['shadcn', 'init'], { from: 'user' })).rejects.toThrow(
      /required option/
    );
  });
});
