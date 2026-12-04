import { CommanderError, type Command } from 'commander';
import { createProgram } from './program.js';
import { getErrorMessage } from 'peaks-loop-shared/result';

import {
  printErrorEnvelope,
  printMissingRequiredOptionEnvelope,
  resolveInvokedCommandPath,
  type ProgramIO
} from './cli-helpers.js';

const defaultIo: ProgramIO = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`)
};

// D-013 wrapper exit-code fix (PART 2): Commander's `--help` short-circuit
// fires BEFORE `commander.unknownCommand` is raised, so `peaks xxx --help`
// (where `xxx` is not a registered command) prints the help banner and
// exits 0 instead of 1. Detect this case BEFORE Commander runs by scanning
// `process.argv` for a non-option positional token. If present AND
// `--help` is also present, the user asked for help on an unknown command
// — emit `COMMAND_NOT_FOUND` envelope + exit 1.
//
// This pre-check is intentionally conservative: only fires when BOTH a
// positional token AND `--help`/`-h` are present. Bare `--help` (no
// positional) is legitimate help → exit 0. Positional without `--help`
// is handled by the root `.action()` in `program.ts`.
//
// Fix-5 (2026-07-26): skip the pre-check when the first positional token
// matches a REGISTERED subcommand. `peaks slice --help` is legitimate
// help on a registered command (slice IS in the program.commands list) —
// the prior blind pre-check was a false positive that printed
// `COMMAND_NOT_FOUND` + exit 1 alongside the slice help banner. We
// still catch true unknowns (`peaks unknown-cmd --help`): `firstPositional`
// won't be in the registered set, so the pre-check fires and exits 1.
const argv = process.argv.slice(2);
const hasHelp = argv.some((arg) => arg === '--help' || arg === '-h');
const firstPositional = argv.find((arg) => !arg.startsWith('-'));
const program = createProgram();

if (hasHelp && firstPositional !== undefined) {
  const registered = new Set(program.commands.map((c) => c.name()));
  if (!registered.has(firstPositional)) {
    // Defer the check by 0ms so Commander's own help handler runs first
    // (it will print help text + try to exit 0). We then override.
    setImmediate(() => {
      printErrorEnvelope(
        defaultIo,
        'cli',
        'COMMAND_NOT_FOUND',
        `Unknown command: ${firstPositional}. Run \`peaks --help\` for available commands.`,
        { argv: firstPositional, combinedWithHelp: true },
        ['Run `peaks --help` to list available commands.']
      );
      process.exit(1);
    });
  }
}

/**
 * Terminate a CommanderError the named branches above did not claim.
 *
 * A command may refuse its input with its own code (for example
 * MISSING_SETPOINT_REASON) by throwing a CommanderError so tests can override
 * exit; the operator must see that exact code. Any other remaining
 * `commander.*` code is still surfaced as UNHANDLED_ERROR. Handling both here
 * keeps the wrapper's catch at the configured complexity bound.
 */
function handleRemainingCommanderError(
  program: Command,
  argv: readonly string[],
  error: CommanderError
): void {
  if (error.code.startsWith('commander.')) {
    printErrorEnvelope(defaultIo, 'cli', 'UNHANDLED_ERROR', getErrorMessage(error), {}, []);
    process.exitCode = 1;
    return;
  }
  printErrorEnvelope(
    defaultIo,
    resolveInvokedCommandPath(program, argv),
    error.code,
    getErrorMessage(error),
    {},
    []
  );
  process.exitCode = error.exitCode;
}

program.parseAsync(process.argv).catch((error: unknown) => {
  if (error instanceof CommanderError && error.code === 'commander.version') {
    return;
  }
  // D-013 wrapper exit-code fix: distinguish "bare `peaks --help` /
  // `peaks help <cmd>`" (legitimate help, exit 0) from
  // "`peaks <unknown> --help`" (user typed a non-existent command,
  // even if they added --help, the command itself is invalid → exit 1).
  // Commander only emits `commander.helpDisplayed` for the LEGITIMATE
  // help path (bare `--help` or a registered subcommand's help). For
  // unknown commands, Commander throws `commander.unknownCommand`
  // BEFORE the help text is rendered, so we route that case to the
  // unknownCommand branch below. This preserves the historical behavior
  // for valid help while fixing the unknown-command exit code.
  if (error instanceof CommanderError) {
    if (error.code === 'commander.help' || error.code === 'commander.helpDisplayed') {
      return;
    }
    if (error.code === 'commander.missingMandatoryOptionValue') {
      // See `printMissingRequiredOptionEnvelope` — the same builder backs the
      // in-process test runner, so the envelope a test asserts is the envelope
      // a user gets.
      printMissingRequiredOptionEnvelope(
        defaultIo,
        resolveInvokedCommandPath(program, argv),
        getErrorMessage(error)
      );
      return;
    }
    if (
      error.code === 'commander.missingArgument' ||
      error.code === 'commander.unknownCommand' ||
      error.code === 'commander.unknownOption'
    ) {
      // Emit a `COMMAND_NOT_FOUND` JSON envelope for the unknown-command
      // path. The error text already went to stderr via Commander's
      // default handler; we add a structured envelope for LLM-side
      // consumers (Human-NL-Choice-Only: don't tell the human to type
      // a CLI verb — say what the LLM can coordinate).
      printErrorEnvelope(defaultIo, 'cli', 'COMMAND_NOT_FOUND', getErrorMessage(error), {}, [
        'Run `peaks --help` to list available commands.'
      ]);
      process.exitCode = 1;
      return;
    }
    handleRemainingCommanderError(program, argv, error);
    return;
  }

  printErrorEnvelope(defaultIo, 'cli', 'UNHANDLED_ERROR', getErrorMessage(error), {}, []);
  process.exitCode = 1;
});
