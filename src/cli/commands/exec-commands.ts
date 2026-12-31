// src/cli/commands/exec-commands.ts
//
// `peaks exec` runs independent script/command tasks with OS-level concurrency.
// The Go runner is preferred when usable; the Node runner is the automatic
// fallback and can also be forced with --runner node.
//
// The action body lives in `exec-cli-action.ts` so the session daemon
// (`src/services/exec/exec-daemon-server.ts`) renders the exact same envelope.

import type { Command } from 'commander';

import {
  runExecCliAction,
  type ExecCliActionOptions
} from '../../services/exec/exec-cli-action.js';
import { EXEC_MAX_JOBS } from '../../services/exec/exec-types.js';
import { addJsonOption, type ProgramIO } from '../cli-helpers.js';

function registerSignalAbort(controller: AbortController): () => void {
  const onSignal = (): void => controller.abort();
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  return () => {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  };
}

async function runExecAction(io: ProgramIO, options: ExecCliActionOptions): Promise<void> {
  const controller = new AbortController();
  const unregisterSignals = registerSignalAbort(controller);
  try {
    process.exitCode = await runExecCliAction(io, options, { signal: controller.signal });
  } finally {
    unregisterSignals();
  }
}

/** Mount `peaks exec` as a top-level command. */
export function registerExecCommands(program: Command, io: ProgramIO): void {
  addJsonOption(
    program
      .command('exec')
      .description(
        'Run independent script or command tasks concurrently (Go runner when usable, Node fallback otherwise).'
      )
      .requiredOption('--manifest <file>', 'path to the JSON task manifest')
      .option('--project <path>', 'project root and session scope (default: git root or cwd)')
      .option('--jobs <n>', `maximum concurrent tasks from 1 to ${String(EXEC_MAX_JOBS)}`)
      .option('--runner <kind>', 'runner selection: auto, go, or node', 'auto')
      .option('--dry-run', 'validate and write plan.json without running tasks', false)
  ).action((options: ExecCliActionOptions) => runExecAction(io, options));
}
