// tests/unit/cli/_codegraph-status-integrity-helpers.ts
//
// Shared prologue for the two halves of `codegraph-status-integrity`.
// Extracted verbatim from the spec so each half stays under the 500 raw-line
// test cap. `vi.mock` deliberately STAYED in each spec, because vitest hoists
// `vi.mock` per FILE — a mock declared here would not apply to the spec that
// imports it.
//
// Not a spec: the leading `_` keeps it out of vitest's `*.test.ts` glob.

import { Command } from 'commander';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';

import { makeCapturedIo } from '../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../_setup/tmp-workspace.js';
import { registerCodegraphCommands } from '../../../src/cli/commands/codegraph-commands.js';

export type CapturedIo = ReturnType<typeof makeCapturedIo>['captured'];

// Byte-for-byte the shape the real upstream binary prints on a clean run:
// ANSI-colored markers, an index-statistics block, then the `[OK]` marker.
// The defect this fixture guards is a *juxtaposition* defect, so the mock has
// to carry the color codes the real line carries — a plain string would let
// the fix pass without ever seeing the escape sequences.
export const UPSTREAM_CLEAN_STDOUT =
  '\x1b[1mIndex Statistics:\x1b[0m\n  Files:     1,133\n\n\x1b[32m[OK]\x1b[0m Index is up to date\n';

// Test-local oracle: strip SGR sequences so assertions read what the user
// sees, not what the terminal needs.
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

export function registerStatusLifecycle(invocation: InvocationMock): void {
  let savedExitCode: string | number | null | undefined;

  beforeEach(() => {
    ws = useTmpWorkspace('peaks-cg-status-');
    savedExitCode = process.exitCode;
    process.exitCode = 0;
    invocation.mockReset();
    invocation.mockResolvedValue({
      exitCode: 0,
      stdout: UPSTREAM_CLEAN_STDOUT,
      stderr: ''
    });
  });

  afterEach(() => {
    process.exitCode = savedExitCode;
    cleanupTmpWorkspace();
  });
}

// A real temp git work tree with a tracked source file inside the
// vendor directory. `mode` picks the `codegraph.json` it gets:
// one that blocks that file, one that blocks nothing, one that blocks it
// while ALSO carrying an empty rule (the pattern `picomatch` refuses to
// compile), or none at all (a project that never ran codegraph init).
//
// NOTE: glob literals contain the two-character sequence that ends a
// block comment, so every comment in this file uses `//` lines.
export type ProjectMode = 'gapped' | 'clean' | 'uninitialized' | 'gapped-empty-rule';

export function seedProject(target: TmpWorkspace, mode: ProjectMode): string {
  execFileSync('git', ['-C', target.path, 'init', '-q'], { stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['-C', target.path, 'config', 'user.email', 'peaks-test@example.com'], {
    stdio: 'ignore',
    windowsHide: true
  });
  execFileSync('git', ['-C', target.path, 'config', 'user.name', 'peaks test'], {
    stdio: 'ignore',
    windowsHide: true
  });

  mkdirSync(join(target.path, 'src'), { recursive: true });
  mkdirSync(join(target.path, 'vendor'), { recursive: true });
  writeFileSync(join(target.path, 'src', 'ok.ts'), 'export const ok = 1;\n', 'utf8');
  writeFileSync(join(target.path, 'vendor', 'lib.ts'), 'export const lib = 1;\n', 'utf8');
  execFileSync('git', ['-C', target.path, 'add', '-A'], { stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['-C', target.path, 'commit', '-qm', 'fixture'], {
    stdio: 'ignore',
    windowsHide: true
  });

  if (mode === 'uninitialized') {
    return target.path;
  }

  mkdirSync(join(target.path, '.codegraph'), { recursive: true });
  writeFileSync(
    join(target.path, 'codegraph.json'),
    `${JSON.stringify(
      {
        version: 1,
        include: ['**/*.ts'],
        exclude:
          mode === 'gapped'
            ? ['**/vendor/**', '**/node_modules/**']
            : mode === 'gapped-empty-rule'
              ? ['', '**/vendor/**', '**/node_modules/**']
              : ['**/node_modules/**']
      },
      null,
      2
    )}\n`,
    'utf8'
  );

  return target.path;
}

export function parseJson(captured: CapturedIo): {
  ok: boolean;
  code?: string;
  command?: string;
  warnings?: string[];
  data: {
    integrity?: { gap: boolean; rulesToRemove: string[]; excludedTrackedCount: number } | null;
    upstream?: { exitCode: number | null };
    applied?: boolean;
    rulesRemoved?: string[];
    filesRecovered?: number;
    reindexed?: boolean;
    forcedRebuild?: boolean;
    configPath?: string;
    backupPath?: string | null;
  };
} {
  return JSON.parse(captured.stdout.join('\n')) as ReturnType<typeof parseJson>;
}
