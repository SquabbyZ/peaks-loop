// src/cli/commands/codegraph-command-runtime.ts
//
// Shared invocation runtime for every `peaks codegraph <verb>`: the option
// shape they all extend, the failure envelope they all print, the two text
// localizations upstream output needs before it reaches the reader (bare
// `codegraph …` hints, and the SQLite-backend advice for a dependency this
// project removed), and the upstream proxy itself.
//
// Extracted verbatim from `codegraph-commands.ts` (rid
// line is byte-identical and no behaviour changed; `codegraph-commands.ts`
// re-exports the hint rewriter so its public surface is stable.
//
// This module is the BOTTOM of the codegraph CLI's import graph. It must not
// import `codegraph-commands.ts` or `codegraph-status-command.ts`, or the
// extraction would introduce a cycle.

import { rewriteSqliteBackendAdvice } from '../../services/codegraph/codegraph-backend-advice.js';
import {
  createCodegraphInvocation,
  executeCodegraphInvocation,
  type CodegraphInvocationOptions
} from '../../services/codegraph/codegraph-service.js';
import { fail } from 'peaks-loop-shared/result';

// Re-exported so the CLI surface keeps serving the tests and callers that
// import it from here; the implementation lives in the service layer because
// the failure-note builders need the same matcher and may not import `src/cli`.
export { rewriteSqliteBackendAdvice } from '../../services/codegraph/codegraph-backend-advice.js';

import {
  getErrorMessage,
  printResult,
  redactSensitiveErrorMessage,
  type ProgramIO
} from '../cli-helpers.js';

export interface CommonCodegraphOptions {
  project: string;
  peaksJson?: boolean;
}

export function printCodegraphFailure(
  io: ProgramIO,
  command: string,
  error: unknown,
  options: { asJson?: boolean | undefined; exitCode?: number | undefined } = {}
): void {
  const { asJson, exitCode = 1 } = options;
  printResult(
    io,
    fail(
      command,
      'CODEGRAPH_COMMAND_FAILED',
      redactSensitiveErrorMessage(getErrorMessage(error)),
      {},
      ['Check the codegraph command options and project path before retrying']
    ),
    asJson
  );
  process.exitCode = exitCode;
}

/**
 * Rewrites bare upstream `codegraph <subcommand>` hints to the peaks-loop
 * equivalent (`peaks codegraph <subcommand>`). The upstream binary is a
 * nested transitive dependency and is NOT on PATH, so an LLM that follows
 * a bare hint like `Run "codegraph init" to initialize` would hit
 * "command not found". Already-prefixed `peaks codegraph ...` hints and
 * other `codegraph` references (e.g. `@colbymchenry/codegraph`) are left
 * untouched.
 */
export function rewriteBareCodegraphHints(text: string): string {
  return text.replace(
    /(?<![\w-])(?<!peaks\s)codegraph(?=\s+(?:status|init|index|query|files|context|affected)\b)/g,
    'peaks codegraph'
  );
}

/**
 * Both localizations upstream output needs before it reaches the reader, in
 * the order the shipped pipeline applies them.
 */
export function localizeUpstreamCodegraphText(text: string): string {
  return rewriteSqliteBackendAdvice(rewriteBareCodegraphHints(text));
}

/**
 * Proxy one upstream invocation. Returns whether UPSTREAM FAILED — the
 * caller needs that to rank the exit-code precedence (an upstream failure
 * outranks every localized integrity verdict: see the tail of
 * `runCodegraphStatusCommand`), and it cannot re-derive it from
 * `process.exitCode` once a later branch has overwritten it.
 *
 * Callers that do not rank precedence (every command but `status`) simply
 * ignore the return value.
 */
export async function runCodegraphCommand(
  io: ProgramIO,
  command: string,
  options: CodegraphInvocationOptions,
  behavior: {
    asJson?: boolean | undefined;
    attributeStdout?: ((text: string) => string) | undefined;
  } = {}
): Promise<boolean> {
  const { asJson, attributeStdout } = behavior;
  try {
    const invocation = createCodegraphInvocation(options);
    const result = await executeCodegraphInvocation(invocation);
    const exitCode = result.exitCode;
    const didFail = exitCode !== null && exitCode !== 0;

    if (didFail && asJson === true) {
      printCodegraphFailure(
        io,
        command,
        new Error(result.stderr || result.stdout || `codegraph exited with code ${exitCode}`),
        { asJson: true, exitCode }
      );
      return true;
    }

    const rewritten = localizeUpstreamCodegraphText(result.stdout);
    const stdout = attributeStdout === undefined ? rewritten : attributeStdout(rewritten);
    const stderr = localizeUpstreamCodegraphText(result.stderr);

    emitLocalizedStream(stdout, didFail, (text) => io.stdout(text));
    emitLocalizedStream(stderr, didFail, (text) => io.stderr(text));

    if (didFail) {
      process.exitCode = exitCode;
    }

    return didFail;
  } catch (error) {
    printCodegraphFailure(io, command, error, { asJson });
    return true;
  }
}

function emitLocalizedStream(text: string, didFail: boolean, write: (text: string) => void): void {
  if (text.length === 0) return;
  write((didFail ? redactSensitiveErrorMessage(text) : text).trimEnd());
}
