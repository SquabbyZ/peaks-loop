// tests/unit/cli/_codegraph-status-index-integrity-helpers.ts
//
// Shared prologue for the two halves of `codegraph-status-index-integrity`.
// Extracted verbatim from the spec so each half stays under the 500 raw-line
// test cap. `vi.mock` deliberately STAYED in each spec, because vitest hoists
// `vi.mock` per FILE — a mock declared here would not apply to the spec that
// imports it.
//
// Not a spec: the leading `_` keeps it out of vitest's `*.test.ts` glob.

import { Command } from 'commander';
import { afterEach, beforeEach } from 'vitest';

import { makeCapturedIo } from '../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../_setup/tmp-workspace.js';
import { registerCodegraphCommands } from '../../../src/cli/commands/codegraph-commands.js';
import { CODEGRAPH_INDEX_STRICT_ENV_VAR } from '../../../src/services/codegraph/codegraph-index-integrity.js';

export type CapturedIo = ReturnType<typeof makeCapturedIo>['captured'];

// Byte-for-byte the shape the real upstream binary prints on a clean run.
export const UPSTREAM_CLEAN_STDOUT =
  '\x1b[1mIndex Statistics:\x1b[0m\n  Files:     2\n\n\x1b[32m[OK]\x1b[0m Index is up to date\n';

export const stripAnsi = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, '');

/** The temp workspace for the current test, assigned by the lifecycle hooks. */
export let ws: TmpWorkspace;

export async function runCodegraph(argv: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerCodegraphCommands(program, io);
  await program.parseAsync(['codegraph', ...argv], { from: 'user' });
  return captured;
}

type InvocationMock = {
  mockReset(): void;
  mockResolvedValue(value: unknown): void;
};

/**
 * Register the per-test lifecycle both halves share: a fresh temp workspace,
 * a reset upstream mock answering the clean run, and an isolated exit code.
 */
export function registerStatusIndexLifecycle(invocation: InvocationMock): void {
  let savedExitCode: string | number | null | undefined;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-cg-index-status-');
    savedExitCode = process.exitCode;
    process.exitCode = 0;
    delete process.env[CODEGRAPH_INDEX_STRICT_ENV_VAR];
    invocation.mockReset();
    invocation.mockResolvedValue({
      exitCode: 0,
      stdout: UPSTREAM_CLEAN_STDOUT,
      stderr: ''
    });
  });

  afterEach(() => {
    process.exitCode = savedExitCode;
    delete process.env[CODEGRAPH_INDEX_STRICT_ENV_VAR];
    cleanupTmpWorkspace();
  });
}
