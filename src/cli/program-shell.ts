// src/cli/program-shell.ts
//
// The light half of the CLI program: root options, the bootstrap log hook and
// the root action, with NO command registration. `program.ts` calls this with
// every registrar (the full program); `index.ts` calls it with only the
// registrars a single command needs, so `peaks --version` and fast-path
// commands never import the ~100-module command graph.

import { Command } from 'commander';
import { CLI_VERSION } from 'peaks-loop-shared/version';

import { applyRetention } from '../services/log/retention.js';
import { writeLogEntry, maybeWriteStderr } from '../services/log/logger.js';
import { printSuperCommandCatalog, type ProgramIO } from './cli-helpers.js';

export type CommandRegistrar = (program: Command, io: ProgramIO) => void;

function defaultStderrSink(text: string): void {
  process.stderr.write(`${text}\n`);
}
function defaultStdoutSink(text: string): void {
  process.stdout.write(`${text}\n`);
}

const DEFAULT_IO: ProgramIO = { stdout: defaultStdoutSink, stderr: defaultStderrSink };

/**
 * `peaks-loop start` entry per CLI invocation, plus a 7-day retention sweep.
 * Wired into the global program so EVERY peaks-loop command — even a bare
 * `peaks` quickstart — writes a log line.
 *
 * The logger NEVER writes to stdout; it touches only the log file (always) and
 * stderr (when `verbose` is true or `PEAKS_LOG_LEVEL=debug`). JSON envelopes
 * stay parseable.
 */
function bootstrapLogger(verbose: boolean): void {
  try {
    applyRetention({ retentionDays: 7 });
  } catch (error: unknown) {
    // Best-effort retention sweep: a cleanup failure must never block the CLI.
    void error;
  }
  const dateOverride = process.env.PEAKS_LOG_DATE_OVERRIDE;
  const entry = {
    ts: new Date().toISOString(),
    level: 'info' as const,
    command: 'main',
    msg: 'peaks-loop start',
    version: CLI_VERSION
  };
  try {
    writeLogEntry(entry, dateOverride !== undefined ? { dateOverride } : {});
  } catch (error: unknown) {
    // Best-effort bootstrap log: an unwritable log file must never block the CLI.
    void error;
  }
  if (verbose || process.env.PEAKS_LOG_LEVEL === 'debug') {
    maybeWriteStderr(entry, { verbose: true });
  }
}

// Process-scoped guard so the bootstrap log line is written AT MOST once per
// process, regardless of whether it fires from the `preAction` hook (subcommand
// path) or from the version action (`-v` / `--version` / `-V` path). Reset
// between test invocations via `__resetBootstrapForTests`.
let bootstrapRan = false;
export function __resetBootstrapForTests(): void {
  bootstrapRan = false;
}

const PROGRAM_DESCRIPTION = `Peaks Loop ${CLI_VERSION} — loop engineering CLI: workflow primitive / loop guards / evaluators / slice orchestration

Run peaks (no arguments) for a quickstart. You likely want one of:
 peaks doctor check your environment
 peaks skill list or manage skills
 peaks slice boundary check (tsc + vitest +3-way + verify-pipeline)
 peaks workflow plan workflow routing dry-run graphs
 peaks sop author your own workflow gates
 peaks hooks install the un-bypassable gate-enforcement hook
 peaks gate enforce/bypass SOP gates on Bash commands`;

// D-013 wrapper exit-code fix: when the user typed a command token but it
// didn't match any registered subcommand, exit non-zero with a JSON
// `COMMAND_NOT_FOUND` envelope. Without this check, Commander's root
// `.action()` runs whenever no subcommand matches (including unknown commands)
// and prints the help banner with exit 0 — which violates the PRD AC3.9/AC3.10
// contract. Detection uses `program.args` (Commander's parsed argv) for the
// first non-option token; it works under both `parseAsync(['node', 'peaks',
// ...])` and direct in-process calls.
function reportUnknownCommand(io: ProgramIO, firstNonOption: string): void {
  io.stdout(
    JSON.stringify(
      {
        ok: false,
        command: 'cli',
        code: 'COMMAND_NOT_FOUND',
        message: `Unknown command: ${firstNonOption}. Run \`peaks --help\` for available commands.`,
        data: { argv: firstNonOption },
        warnings: [],
        nextActions: ['Run `peaks --help` to list available commands.']
      },
      null,
      2
    )
  );
  process.exitCode = 1;
}

function handleRootAction(program: Command, io: ProgramIO): void {
  const firstNonOption = program.args.find((arg) => !arg.startsWith('-'));
  if (firstNonOption !== undefined) {
    reportUnknownCommand(io, firstNonOption);
    return;
  }

  const opts = program.opts<{ V?: boolean; version?: boolean; verbose?: boolean }>();
  if (opts.V || opts.version) {
    // AC1: write the peaks-loop start log line BEFORE printing the version, so
    // even a bare `--version` invocation creates the log file. `bootstrapRan`
    // dedupes when `preAction` already ran.
    if (!bootstrapRan) {
      bootstrapLogger(opts.verbose === true);
      bootstrapRan = true;
    }
    io.stdout(CLI_VERSION);
    return;
  }

  printSuperCommandCatalog(io);
}

/**
 * Build the root program and hand it to `registerCommands`.
 *
 * We DO NOT use Commander's built-in `.version()` here. Commander's built-in
 * version handler short-circuits the program BEFORE the `preAction` hook fires,
 * which means a bare `peaks --version` invocation skips the JSONL bootstrap.
 * Per PRD AC1 the log file MUST be created on every CLI invocation, including
 * `--version`. Instead we register `-V` and `-v, --version` as regular options
 * and handle them in the program-level action. The `preAction` hook below still
 * fires for subcommands; we deduplicate via a `bootstrapRan` guard.
 */
export function createProgramShell(
  io: ProgramIO = DEFAULT_IO,
  registerCommands: CommandRegistrar
): Command {
  const program = new Command();
  program
    .name('peaks')
    .description(PROGRAM_DESCRIPTION)
    .configureOutput({
      writeOut: (text) => io.stdout(text.trimEnd()),
      writeErr: (text) => io.stderr(text.trimEnd())
    })
    .option('-v, --version', 'output the version number')
    .option('-V', 'output the version number')
    // Long-only: `-v` is already bound to `--version`, so the env-var form
    // (PEAKS_LOG_LEVEL=debug) is the short-form equivalent.
    .option('--verbose', 'mirror log lines to stderr (also: PEAKS_LOG_LEVEL=debug)')
    .hook('preAction', () => {
      const opts = program.opts<{ verbose?: boolean }>();
      // the same `bootstrapRan` guard the version action uses, so a single
      // process that invokes the program twice does not emit duplicates.
      if (!bootstrapRan) {
        bootstrapLogger(opts.verbose === true);
        bootstrapRan = true;
      }
    })
    // Commander 15 flipped the default from true to false. The root command
    // declares no positional arguments, so the new default rejected an unknown
    // command as "too many arguments" BEFORE this action could emit the
    // COMMAND_NOT_FOUND envelope. Restoring the pre-upgrade default keeps the
    // unknown-command contract; commands that need strict arity still call
    // `.allowExcessArguments(false)` themselves.
    .allowExcessArguments(true)
    .action(() => {
      handleRootAction(program, io);
    })
    .exitOverride();

  registerCommands(program, io);
  return program;
}

/** Root options/action only — no command registrars (used for `--version`). */
export function createRootProgram(io: ProgramIO = DEFAULT_IO): Command {
  return createProgramShell(io, () => {});
}
