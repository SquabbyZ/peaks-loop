// tests/unit/cli/cli-lazy-router.test.ts
//
// Contract tests for the CLI fast path: argv classification, route-table
// completeness against `createProgram()`, route-tree equivalence, and
// fast-vs-full stdout/exit equivalence.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Command } from 'commander';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../_setup/io.js';
import { withTmpWorkspacePerTest } from '../_setup/tmp-workspace.js';
import { classifyCliArgv } from '~/src/cli/argv-route';
import {
  LAZY_COMMAND_ROUTES,
  loadCommandRegistrars,
  type CommandRegistrar
} from '~/src/cli/lazy-routes';
import type { ProgramIO } from '~/src/cli/cli-helpers';
import {
  __resetBootstrapForTests,
  createProgramShell,
  createRootProgram
} from '~/src/cli/program-shell';
import { createProgram } from '~/src/cli/program';

declareDimensions('tests/unit/cli/cli-lazy-router.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

interface ParsedRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly errorCode: string | undefined;
  readonly exitCode: number;
}

async function captureParse(
  build: (io: ProgramIO) => Command,
  args: readonly string[]
): Promise<ParsedRun> {
  const { io, captured } = makeCapturedIo();
  __resetBootstrapForTests();
  process.exitCode = 0;
  const program = build(io);
  let errorCode: string | undefined;
  let thrownExit = 0;
  try {
    await program.parseAsync(['node', 'peaks', ...args], { from: 'node' });
  } catch (error) {
    const commanderError = error as { code?: string; exitCode?: number };
    errorCode = commanderError.code;
    thrownExit = commanderError.exitCode ?? 1;
  }
  const exitCode =
    process.exitCode !== undefined && process.exitCode !== 0 ? process.exitCode : thrownExit;
  process.exitCode = 0;
  return { stdout: captured.text(), stderr: captured.stderrText(), errorCode, exitCode };
}

function fastBuilder(registrars: readonly CommandRegistrar[]) {
  return (io: ProgramIO): Command =>
    createProgramShell(io, (shell, shellIo) => {
      for (const register of registrars) register(shell, shellIo);
    });
}

function commandTree(command: Command): unknown {
  return {
    name: command.name(),
    aliases: command.aliases(),
    options: command.options.map(
      (option) =>
        `${option.flags}:${option.description}:${option.mandatory}:${JSON.stringify(option.defaultValue)}`
    ),
    args: command.registeredArguments.map((arg) => `${arg.name()}:${arg.required}:${arg.variadic}`),
    children: command.commands.map(commandTree)
  };
}

describe('(behavior) argv classification', () => {
  it('when argv starts with a lazy command, should route to that command', () => {
    // given: argv naming the exec command first
    // when: the classifier runs
    // then: the route is the exec command
    expect(classifyCliArgv(['exec', '--manifest', 'm.json'])).toEqual({
      kind: 'command',
      command: 'exec'
    });
  });

  it('when global options precede the command, should still route to the command', () => {
    // given: --verbose before a lazy command
    // when: the classifier runs
    // then: the command is still routed
    expect(classifyCliArgv(['--verbose', 'exec', '--json'])).toEqual({
      kind: 'command',
      command: 'exec'
    });
  });

  it('when a help flag follows the command, should route to the command', () => {
    // given: `exec --help` and `skill -h`
    // when: the classifier runs for each
    // then: both route to their top-level command for fast help rendering
    expect(classifyCliArgv(['exec', '--help'])).toEqual({ kind: 'command', command: 'exec' });
    expect(classifyCliArgv(['skill', '-h'])).toEqual({ kind: 'command', command: 'skill' });
  });

  it('when a nested subcommand path is given, should route by the first positional token', () => {
    // given: `skill presence --json`
    // when: the classifier runs
    // then: the route is the skill top-level command
    expect(classifyCliArgv(['skill', 'presence', '--json'])).toEqual({
      kind: 'command',
      command: 'skill'
    });
  });

  it('when a bare version flag is given, should route to the root-only version program', () => {
    // given: each supported version spelling with no positional token
    // when: the classifier runs
    // then: all route to the version path
    expect(classifyCliArgv(['--version'])).toEqual({ kind: 'version' });
    expect(classifyCliArgv(['-v'])).toEqual({ kind: 'version' });
    expect(classifyCliArgv(['-V'])).toEqual({ kind: 'version' });
    expect(classifyCliArgv(['--verbose', '-V'])).toEqual({ kind: 'version' });
  });

  it('when no args, bare --help, help <cmd>, or an unknown command is given, should fall back to the full program', () => {
    // given: invocations that cannot be served by one lazy route
    // when: the classifier runs for each
    // then: each returns the full-program route
    expect(classifyCliArgv([])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['--help'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['-h'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['help', 'exec'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['mystery'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['mystery', '--help'])).toEqual({ kind: 'full' });
  });

  it('when argv is ambiguous or mixes version with a command, should fall back to the full program', () => {
    // given: ambiguous argv forms (unknown leading option, `--`, combined flags)
    // when: the classifier runs for each
    // then: each returns the full-program route
    expect(classifyCliArgv(['--project', 'x', 'exec'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['--', 'exec'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['-vV'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['--version', 'exec'])).toEqual({ kind: 'full' });
    expect(classifyCliArgv(['exec', '--version'])).toEqual({ kind: 'full' });
  });
});

describe('(render) route table completeness and tree parity', () => {
  it('when createProgram registers every top-level command, should have a lazy route for each and no stale route', () => {
    // given: the full program and the lazy route table
    // when: their top-level command names are compared
    // then: the sets match exactly (every command is routable, no fallback needed)
    const full = createProgram({ stdout: () => {}, stderr: () => {} });
    const fullNames = full.commands.map((command) => command.name()).sort();
    const lazyNames = Object.keys(LAZY_COMMAND_ROUTES).sort();
    expect(lazyNames).toEqual(fullNames);
  });

  it('when each lazy route is built alone, should reproduce the full command tree exactly', async () => {
    // given: the full program and every lazy route
    // when: each route builds a program shell with only its registrars
    // then: its command subtree equals the full program's subtree (order included)
    const io: ProgramIO = { stdout: () => {}, stderr: () => {} };
    const full = createProgram(io);
    for (const name of Object.keys(LAZY_COMMAND_ROUTES)) {
      const registrars = await loadCommandRegistrars(name);
      const fast = createProgramShell(io, (shell, shellIo) => {
        for (const register of registrars) register(shell, shellIo);
      });
      const fastCommand = fast.commands.find((command) => command.name() === name);
      const fullCommand = full.commands.find((command) => command.name() === name);
      expect(commandTree(fastCommand ?? fast), `route ${name}`).toEqual(
        commandTree(fullCommand ?? full)
      );
    }
  });
});

describe('(integration) fast path vs full program output', () => {
  withTmpWorkspacePerTest();
  withEnv('USERPROFILE', process.cwd());
  withEnv('HOME', process.cwd());
  withEnv('PEAKS_LOG_DATE_OVERRIDE', '2026-12-31');

  beforeEach(() => {
    __resetBootstrapForTests();
    process.exitCode = 0;
  });

  afterEach(() => {
    process.exitCode = 0;
  });

  it('when a routed command prints help, should match the full program stdout, stderr and exit code', async () => {
    // given: representative help invocations for grouped and flat commands
    // when: each runs through the fast route and through createProgram()
    // then: stdout, stderr, error code and exit code are identical
    const cases: readonly (readonly [string, readonly string[]])[] = [
      ['exec', ['exec', '--help']],
      ['skill', ['skill', '--help']],
      ['design', ['design', '--help']],
      ['skill', ['skill', 'presence', '--help']],
      ['doctor', ['doctor', '--help']]
    ];
    for (const [command, args] of cases) {
      const registrars = await loadCommandRegistrars(command);
      const fast = await captureParse(fastBuilder(registrars), args);
      const full = await captureParse((io) => createProgram(io), args);
      expect(fast, `fast ${args.join(' ')}`).toEqual(full);
    }
  });

  it('when a routed command rejects bad input, should match the full program stderr and error code', async () => {
    // given: exec without its required option, and exec with an unknown option
    // when: each runs through the fast route and through createProgram()
    // then: stderr, error code and exit code are identical
    const cases: readonly (readonly string[])[] = [['exec'], ['exec', '--bogus']];
    for (const args of cases) {
      const registrars = await loadCommandRegistrars('exec');
      const fast = await captureParse(fastBuilder(registrars), args);
      const full = await captureParse((io) => createProgram(io), args);
      expect(fast, `fast ${args.join(' ')}`).toEqual(full);
    }
  });

  it('when a bare version flag runs on the root-only program, should match the full program output and exit code', async () => {
    // given: bare --version and -V invocations
    // when: each runs through createRootProgram() and through createProgram()
    // then: stdout, stderr and exit code are identical
    for (const args of [['--version'], ['-V']] as const) {
      const fast = await captureParse((io) => createRootProgram(io), args);
      const full = await captureParse((io) => createProgram(io), args);
      expect(fast, `fast ${args.join(' ')}`).toEqual(full);
    }
  });
});
