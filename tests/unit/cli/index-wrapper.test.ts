// tests/unit/cli/index-wrapper.test.ts
//
// Behaviour tests for the CLI entry wrapper in src/cli/index.ts. The wrapper
// runs at module import time, so each test sets process.argv, mocks the
// program factory to reject with a chosen error, imports the module fresh,
// and captures the default stdout/stderr sinks plus process.exit.
//
// Dimensions covered: behavior, render, integration, a11y.

import { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

interface FakeCommand {
  name: () => string;
  aliases: () => string[];
  commands: FakeCommand[];
}

const mockState = vi.hoisted(() => ({
  error: null as unknown,
  commands: [] as FakeCommand[]
}));

function fakeProgramForMock() {
  return {
    name: () => 'peaks',
    commands: mockState.commands,
    parseAsync: () =>
      mockState.error === null ? Promise.resolve() : Promise.reject(mockState.error)
  };
}

vi.mock('../../../src/cli/program.js', () => ({
  createProgram: () => fakeProgramForMock()
}));

// Fast-path entry (routed commands use the light program shell + lazy routes)
// gets the same fake program so the wrapper's error handling stays the subject.
vi.mock('../../../src/cli/program-shell.js', () => ({
  createProgramShell: () => fakeProgramForMock(),
  createRootProgram: () => fakeProgramForMock()
}));

declareDimensions('tests/unit/cli/index-wrapper.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let originalArgv: string[];
let savedExitCode: number | string | null | undefined;
let stdoutChunks: string[];
let stderrChunks: string[];
let exitCalls: number[];
let stdoutSpy: ReturnType<typeof vi.spyOn>;
let stderrSpy: ReturnType<typeof vi.spyOn>;
let exitSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  originalArgv = [...process.argv];
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  mockState.error = null;
  mockState.commands = [];
  stdoutChunks = [];
  stderrChunks = [];
  exitCalls = [];
  stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    stdoutChunks.push(String(chunk));
    return true;
  }) as never);
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    stderrChunks.push(String(chunk));
    return true;
  }) as never);
  exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCalls.push(code ?? 0);
    return undefined as never;
  }) as never);
  vi.resetModules();
});

afterEach(() => {
  stdoutSpy.mockRestore();
  stderrSpy.mockRestore();
  exitSpy.mockRestore();
  process.argv = originalArgv;
  process.exitCode = savedExitCode;
});

function makeCommand(name: string, children: FakeCommand[] = []): FakeCommand {
  return { name: () => name, aliases: () => [], commands: children };
}

async function importWrapper(argv: string[]): Promise<void> {
  process.argv = ['node', 'peaks', ...argv];
  await import('../../../src/cli/index.js');
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

describe('(behavior) unknown-command help pre-check', () => {
  it('when an unknown command is combined with --help, should emit COMMAND_NOT_FOUND and exit 1', async () => {
    // given: a registered known command and an argv naming an unknown command with --help
    // when: the CLI wrapper is imported
    // then: the deferred pre-check writes an envelope and calls process.exit(1)
    mockState.commands = [makeCommand('known')];
    await importWrapper(['mystery', '--help']);
    expect(exitCalls).toEqual([1]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['ok']).toBe(false);
    expect(payload['code']).toBe('COMMAND_NOT_FOUND');
    expect(String(payload['message'])).toContain('Unknown command: mystery');
  });

  it('when a registered command is combined with --help, should not trigger the pre-check', async () => {
    // given: argv naming a registered command with -h
    // when: the CLI wrapper is imported
    // then: no exit is requested and no error envelope is written
    mockState.commands = [makeCommand('known')];
    await importWrapper(['known', '-h']);
    expect(exitCalls).toEqual([]);
    expect(stderrChunks).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when --help is given without a positional token, should not trigger the pre-check', async () => {
    // given: bare --help with no positional token
    // when: the CLI wrapper is imported
    // then: the pre-check is skipped and no envelope is written
    await importWrapper(['--help']);
    expect(exitCalls).toEqual([]);
    expect(stderrChunks).toEqual([]);
  });

  it('when no help flag is present, should skip the pre-check for a positional token', async () => {
    // given: a positional token without --help
    // when: the CLI wrapper is imported
    // then: the help pre-check does not fire
    mockState.commands = [makeCommand('known')];
    await importWrapper(['mystery']);
    expect(exitCalls).toEqual([]);
    expect(stderrChunks).toEqual([]);
  });
});

describe('(behavior) parseAsync rejection handling', () => {
  it('when parseAsync rejects with commander.version, should ignore the rejection', async () => {
    // given: the program rejects with a commander.version error
    // when: the CLI wrapper catches it
    // then: nothing is printed and exitCode stays 0
    mockState.error = new CommanderError(0, 'commander.version', 'version shown');
    await importWrapper([]);
    expect(stderrChunks).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when parseAsync rejects with commander.help, should ignore the rejection', async () => {
    // given: the program rejects with a commander.help error
    // when: the CLI wrapper catches it
    // then: nothing is printed and exitCode stays 0
    mockState.error = new CommanderError(0, 'commander.help', 'help shown');
    await importWrapper([]);
    expect(stderrChunks).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when parseAsync rejects with commander.helpDisplayed, should ignore the rejection', async () => {
    // given: the program rejects with a commander.helpDisplayed error
    // when: the CLI wrapper catches it
    // then: nothing is printed and exitCode stays 0
    mockState.error = new CommanderError(0, 'commander.helpDisplayed', 'help shown');
    await importWrapper([]);
    expect(stderrChunks).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when a required option is missing, should emit MISSING_REQUIRED_OPTION with the invoked command path', async () => {
    // given: a standards init command path and a missingMandatoryOptionValue error
    // when: the CLI wrapper catches it
    // then: stderr carries the missing-option envelope naming the command path
    mockState.commands = [makeCommand('standards', [makeCommand('init')])];
    mockState.error = new CommanderError(
      1,
      'commander.missingMandatoryOptionValue',
      "error: required option '--project <path>' not specified"
    );
    await importWrapper(['standards', 'init']);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('MISSING_REQUIRED_OPTION');
    expect(payload['command']).toBe('standards init');
    expect(String(payload['message'])).toContain("Missing required option '--project <path>'");
  });

  it('when parseAsync rejects with commander.missingArgument, should emit COMMAND_NOT_FOUND', async () => {
    // given: a missingArgument CommanderError
    // when: the CLI wrapper catches it
    // then: a COMMAND_NOT_FOUND envelope is written and exitCode is 1
    mockState.error = new CommanderError(1, 'commander.missingArgument', 'missing argument');
    await importWrapper([]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('COMMAND_NOT_FOUND');
  });

  it('when parseAsync rejects with commander.unknownCommand, should emit COMMAND_NOT_FOUND', async () => {
    // given: an unknownCommand CommanderError
    // when: the CLI wrapper catches it
    // then: a COMMAND_NOT_FOUND envelope is written and exitCode is 1
    mockState.error = new CommanderError(1, 'commander.unknownCommand', 'unknown command');
    await importWrapper([]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('COMMAND_NOT_FOUND');
  });

  it('when parseAsync rejects with commander.unknownOption, should emit COMMAND_NOT_FOUND', async () => {
    // given: an unknownOption CommanderError
    // when: the CLI wrapper catches it
    // then: a COMMAND_NOT_FOUND envelope is written and exitCode is 1
    mockState.error = new CommanderError(1, 'commander.unknownOption', 'unknown option');
    await importWrapper([]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('COMMAND_NOT_FOUND');
  });

  it('when a non-CommanderError rejects, should emit UNHANDLED_ERROR and set exitCode 1', async () => {
    // given: parseAsync rejects with a plain Error
    // when: the CLI wrapper catches it
    // then: an UNHANDLED_ERROR envelope is written and exitCode is 1
    mockState.error = new Error('kaboom');
    await importWrapper([]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('UNHANDLED_ERROR');
    expect(String(payload['message'])).toContain('kaboom');
  });
});

describe('(a11y) remaining Commander errors', () => {
  it('when a commander.* error is unclaimed, should emit UNHANDLED_ERROR', async () => {
    // given: a CommanderError whose code starts with commander. but is not named
    // when: the CLI wrapper catches it
    // then: the remaining handler reports UNHANDLED_ERROR and exitCode 1
    mockState.error = new CommanderError(1, 'commander.frobnicate', 'frobnicated');
    await importWrapper([]);
    expect(process.exitCode).toBe(1);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('UNHANDLED_ERROR');
    expect(payload['command']).toBe('cli');
  });

  it('when a command throws its own CommanderError code, should preserve the code and exitCode', async () => {
    // given: a non-commander.* CommanderError with a custom exit code
    // when: the CLI wrapper catches it
    // then: the envelope keeps the custom code and process.exitCode takes its exitCode
    mockState.commands = [makeCommand('code', [makeCommand('run')])];
    mockState.error = new CommanderError(3, 'MISSING_SETPOINT_REASON', 'reason required');
    await importWrapper(['code', 'run']);
    expect(process.exitCode).toBe(3);
    const payload = JSON.parse(stderrChunks.join('')) as Record<string, unknown>;
    expect(payload['code']).toBe('MISSING_SETPOINT_REASON');
    expect(payload['command']).toBe('code run');
  });
});
