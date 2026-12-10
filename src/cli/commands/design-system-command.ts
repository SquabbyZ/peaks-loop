/**
 * `peaks design system inspect` — the CLI mount for the read-only OpenDesign
 * package reader. A refusal exits 2 and writes nothing; success is advisory.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { inspectOpenDesignPackage } from '../../services/design/open-design/inspect.js';

const COMMAND = 'design.system.inspect';
const REFUSAL_EXIT_CODE = 2;

export type DesignSystemInspectCliOptions = {
  project: string;
  path: string;
  json?: boolean;
};

/** Inspect one package and print its advisory envelope. */
export async function runDesignSystemInspect(
  options: DesignSystemInspectCliOptions,
  io: ProgramIO
): Promise<void> {
  const result = await inspectOpenDesignPackage({ packageDir: options.path });
  if (!result.ok) {
    printResult(
      io,
      fail(COMMAND, result.code, result.message, { packageDir: options.path }, result.actions),
      options.json === true
    );
    process.exitCode = REFUSAL_EXIT_CODE;
    return;
  }
  printResult(io, ok(COMMAND, result.inspection), options.json === true);
  process.exitCode = 0;
}

export function registerDesignSystemCommand(program: Command, io: ProgramIO): void {
  // Mount on the existing `design` parent, never a bare second `design` group.
  const design = program.commands.find((command) => command.name() === 'design');
  if (design === undefined) {
    throw new Error(
      'registerDesignSystemCommand: no `design` command on this program — ' +
        'design-commands must be registered first'
    );
  }
  const system = design.command('system').description('Read OpenDesign design-system packages');
  addJsonOption(
    system
      .command('inspect')
      .description('Validate and report an OpenDesign package read-only')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--path <package-dir>', 'OpenDesign package directory')
  ).action((options: DesignSystemInspectCliOptions) => runDesignSystemInspect(options, io));
}
