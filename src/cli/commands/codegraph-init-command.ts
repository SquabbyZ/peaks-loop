// src/cli/commands/codegraph-init-command.ts
//
// `peaks codegraph init` — the guarded init action.
//
// What it guarantees: it never reinitializes over a directory another tool
// owns (`--force` is the only way past that, and it refuses a link and a
// peaks-loop-marked directory); a successful init always stamps the peaks-loop
// marker; the config's exclude rules are reconciled before the command
// returns; and upstream's own output reaches the reader localized, the same
// way every other codegraph verb does.

import { statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  createCodegraphInvocation,
  defaultCodegraphInitGuard,
  executeCodegraphInvocation,
  writeCodegraphMarker
} from '../../services/codegraph/codegraph-service.js';
import { repairCodegraphExcludeFromProject } from '../../services/codegraph/codegraph-exclude-repair.js';
import { forcePastForeignConflict } from '../../services/codegraph/codegraph-foreign-removal.js';

import { redactSensitiveErrorMessage, type ProgramIO } from '../cli-helpers.js';
import {
  localizeUpstreamCodegraphText,
  printCodegraphFailure,
  type CommonCodegraphOptions
} from './codegraph-command-runtime.js';
import {
  printInitConflict,
  printInitNoop,
  printInitSuccess
} from './codegraph-init-command-output.js';

/** `peaks codegraph init`'s own flags. Upstream `init` takes none. */
export interface CodegraphInitOptions extends CommonCodegraphOptions {
  force?: boolean;
}

type InitGuardOutcome = ReturnType<typeof defaultCodegraphInitGuard>;

type InitContext = {
  projectRoot: string;
  guardOutcome: InitGuardOutcome;
  foreignRemoved: string | null;
};

async function runCodegraphInitCommand(
  io: ProgramIO,
  options: CodegraphInitOptions,
  asJson?: boolean
): Promise<void> {
  const resolved = resolveInitContext(io, options, asJson);
  if (resolved === null) return;
  const { projectRoot, guardOutcome, foreignRemoved } = resolved;

  if (guardOutcome.status === 'noop-already-peaks-loop') {
    printInitNoop(io, asJson, guardOutcome);
    return;
  }

  if (guardOutcome.status === 'conflict-foreign-schema') {
    printInitConflict(io, asJson, guardOutcome);
    return;
  }

  // guardOutcome.status === 'fresh' — proceed.
  try {
    const failedExit = await executeInitInvocation(io, options, asJson);
    if (failedExit !== null) {
      process.exitCode = failedExit;
      return;
    }
    await finalizeInit(io, projectRoot, guardOutcome, foreignRemoved, asJson);
  } catch (error) {
    printCodegraphFailure(io, 'codegraph.init', error, asJson);
  }
}

function resolveInitContext(
  io: ProgramIO,
  options: CodegraphInitOptions,
  asJson: boolean | undefined
): InitContext | null {
  let projectRoot: string;
  try {
    const candidate = resolve(options.project);
    if (!statSync(candidate).isDirectory()) {
      throw new Error('Project path must exist and be a directory');
    }
    projectRoot = candidate;
  } catch (error) {
    printCodegraphFailure(io, 'codegraph.init', error, asJson);
    return null;
  }

  let guardOutcome = defaultCodegraphInitGuard(projectRoot);
  // `--force` replaces a FOREIGN `.codegraph/` (never a link, never our own
  // marked index — codegraph-foreign-removal.ts). Re-running the guard after
  // the removal means everything below sees an ordinary fresh init.
  let foreignRemoved: string | null = null;
  if (guardOutcome.status === 'conflict-foreign-schema' && options.force === true) {
    try {
      const forced = forcePastForeignConflict(projectRoot);
      foreignRemoved = forced.removed;
      guardOutcome = forced.outcome;
    } catch (error) {
      printCodegraphFailure(io, 'codegraph.init', error, asJson);
      process.exitCode = 1;
      return null;
    }
  }
  return { projectRoot, guardOutcome, foreignRemoved };
}

async function executeInitInvocation(
  io: ProgramIO,
  options: CodegraphInitOptions,
  asJson: boolean | undefined
): Promise<number | null> {
  const invocation = createCodegraphInvocation({
    subcommand: 'init',
    project: options.project
  });
  const result = await executeCodegraphInvocation(invocation);
  const exitCode = result.exitCode;
  const didFail = exitCode !== null && exitCode !== 0;
  // This path forwarded upstream verbatim, so the SQLite-backend advice for a
  // dependency this project removed still reached the reader here.
  const upstreamStdout = localizeUpstreamCodegraphText(result.stdout);
  const upstreamStderr = localizeUpstreamCodegraphText(result.stderr);

  emitInitStream(upstreamStdout, didFail, (text) => io.stdout(text));
  emitInitStream(upstreamStderr, didFail, (text) => io.stderr(text));

  if (!didFail) return null;
  if (asJson === true) {
    printCodegraphFailure(
      io,
      'codegraph.init',
      new Error(upstreamStderr || upstreamStdout || `codegraph exited with code ${exitCode}`),
      true,
      exitCode ?? 1
    );
  }
  return exitCode ?? 1;
}

function emitInitStream(text: string, didFail: boolean, write: (text: string) => void): void {
  if (text.length === 0) return;
  write((didFail ? redactSensitiveErrorMessage(text) : text).trimEnd());
}

async function finalizeInit(
  io: ProgramIO,
  projectRoot: string,
  guardOutcome: InitGuardOutcome,
  foreignRemoved: string | null,
  asJson: boolean | undefined
): Promise<void> {
  // Upstream succeeded — stamp the marker so the next run hits the
  // noop branch. Best-effort: a marker-write failure must NOT undo
  // the upstream init (peaks-loop still owns the schema logically).
  try {
    writeCodegraphMarker(guardOutcome.codegraphDir);
  } catch {
    // intentionally swallowed — surface as warning below
  }

  // A project whose config excludes tracked source from its own index is
  // left silently short by upstream `init`, while `status` reports the
  // index up to date. Reconcile now, drop the offending rules, and rebuild
  // the index — a fresh init is the one moment this is both safe (nothing
  // has been indexed yet) and necessary (`.codegraph/` is gitignored, so
  // every clone starts from whatever the project committed).
  //
  // Never throws: a failure here is reported as a warning, not a
  // failed init (the init itself already succeeded).
  const configRepair = await repairCodegraphExcludeFromProject(projectRoot);
  printInitSuccess(io, asJson, { guardOutcome, foreignRemoved, configRepair });
}

export { runCodegraphInitCommand };
