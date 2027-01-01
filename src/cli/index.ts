import { CommanderError, type Command } from 'commander';
import { getErrorMessage } from 'peaks-loop-shared/result';

import { classifyCliArgv, type CliRoute } from './argv-route.js';
import {
  printErrorEnvelope,
  printMissingRequiredOptionEnvelope,
  resolveInvokedCommandPath,
  type ProgramIO
} from './cli-helpers.js';
import { loadCommandRegistrars } from './lazy-routes.js';
import { createProgramShell, createRootProgram } from './program-shell.js';

const defaultIo: ProgramIO = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`)
};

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
    printErrorEnvelope(defaultIo, 'cli', 'UNHANDLED_ERROR', {
      message: getErrorMessage(error),
      data: {},
      nextActions: []
    });
    process.exitCode = 1;
    return;
  }
  printErrorEnvelope(defaultIo, resolveInvokedCommandPath(program, argv), error.code, {
    message: getErrorMessage(error),
    data: {},
    nextActions: []
  });
  process.exitCode = error.exitCode;
}

/**
 * D-013 wrapper exit-code fix: Commander's `--help` short-circuit fires BEFORE
 * `commander.unknownCommand` is raised, so `peaks xxx --help` prints the help
 * banner and exits 0 instead of 1. Fires only when BOTH a positional token AND
 * `--help`/`-h` are present, and skips registered subcommands (Fix-5).
 */
function checkUnknownCommandHelp(program: Command, argv: readonly string[]): void {
  const hasHelp = argv.some((arg) => arg === '--help' || arg === '-h');
  const firstPositional = argv.find((arg) => !arg.startsWith('-'));
  if (!hasHelp || firstPositional === undefined) return;
  const registered = new Set(program.commands.map((c) => c.name()));
  if (registered.has(firstPositional)) return;
  // Defer by 0ms so Commander's own help handler runs first; then override.
  setImmediate(() => {
    printErrorEnvelope(defaultIo, 'cli', 'COMMAND_NOT_FOUND', {
      message: `Unknown command: ${firstPositional}. Run \`peaks --help\` for available commands.`,
      data: { argv: firstPositional, combinedWithHelp: true },
      nextActions: ['Run `peaks --help` to list available commands.']
    });
    process.exit(1);
  });
}

function handleProgramRejection(program: Command, argv: readonly string[], error: unknown): void {
  if (error instanceof CommanderError && error.code === 'commander.version') {
    return;
  }
  // Route legitimate help to exit 0 and unknown-command help to exit 1.
  if (error instanceof CommanderError) {
    if (error.code === 'commander.help' || error.code === 'commander.helpDisplayed') {
      return;
    }
    if (error.code === 'commander.missingMandatoryOptionValue') {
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
      printErrorEnvelope(defaultIo, 'cli', 'COMMAND_NOT_FOUND', {
        message: getErrorMessage(error),
        data: {},
        nextActions: ['Run `peaks --help` to list available commands.']
      });
      process.exitCode = 1;
      return;
    }
    handleRemainingCommanderError(program, argv, error);
    return;
  }
  printErrorEnvelope(defaultIo, 'cli', 'UNHANDLED_ERROR', {
    message: getErrorMessage(error),
    data: {},
    nextActions: []
  });
  process.exitCode = 1;
}

async function runCliProgram(argv: string[], route: CliRoute): Promise<void> {
  // Fast path: only the routed command's modules are imported. `program.js`
  // statically imports the whole command graph, so it is loaded only for routes
  // the classifier cannot serve lazily. See `src/cli/argv-route.ts`.
  let program: Command;
  if (route.kind === 'command') {
    const registrars = await loadCommandRegistrars(route.command);
    program = createProgramShell(undefined, (shell, io) => {
      for (const register of registrars) register(shell, io);
    });
  } else if (route.kind === 'version') {
    program = createRootProgram();
  } else {
    const { createProgram } = await import('./program.js');
    program = createProgram();
  }
  checkUnknownCommandHelp(program, argv);
  program.parseAsync(process.argv).catch((error: unknown) => {
    handleProgramRejection(program, argv, error);
  });
}

async function runExecFastPath(argv: readonly string[]): Promise<number | null> {
  const { tryExecFastPath } = await import('./exec-fast-path.js');
  return tryExecFastPath(argv);
}

const argv = process.argv.slice(2);
const route = classifyCliArgv(argv);
// `peaks exec` may be served by the session daemon; every other invocation and
// every non-simple `exec` argv stays on the Commander path unchanged.
const fastExit =
  route.kind === 'command' && route.command === 'exec' ? await runExecFastPath(argv) : null;
if (fastExit !== null) {
  process.exitCode = fastExit;
} else {
  await runCliProgram(argv, route);
}
