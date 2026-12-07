// tests/unit/cli/commands/_web-lifecycle-helpers.ts
//
// Shared drivers for the two halves of `web-lifecycle-commands*.test.ts`:
// the session binding, the envelope parser and the commander invocation. The
// mutable per-test state (`ws`, `closers`) and the `vi.mock` for the install
// seam deliberately STAYED in each spec, because the hooks and `vi.mock`
// hoisting are per FILE.
//
// Not a spec: the leading `_` keeps it out of vitest's `*.test.ts` glob.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';

import { makeCapturedIo } from '../../_setup/io.js';
import { registerWebCommands } from '../../../../src/cli/commands/web-commands.js';

export const SESSION_ID = '2026-09-10-session-528a63';

/** Bind the tmp workspace as a peaks session root. */
export function bindSession(root: string, sessionId = SESSION_ID): void {
  const dir = join(root, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ sessionId, projectRoot: root }),
    'utf8'
  );
}

/** Parse the single JSON envelope the command wrote to stdout. */
export function envelope(captured: { text: () => string }): {
  ok: boolean;
  code?: string;
  data: Record<string, unknown>;
  warnings: string[];
} {
  return JSON.parse(captured.text()) as {
    ok: boolean;
    code?: string;
    data: Record<string, unknown>;
    warnings: string[];
  };
}

export async function runWeb(
  verb: string,
  asJson = true
): Promise<ReturnType<typeof makeCapturedIo>> {
  const captured = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerWebCommands(program, captured.io);
  await program.parseAsync(['web', verb, ...(asJson ? ['--json'] : [])], { from: 'user' });
  return captured;
}

/** The same runner, with extra argv (`--force`) in front of `--json`. */
export async function runWebArgv(
  argv: readonly string[]
): Promise<ReturnType<typeof makeCapturedIo>> {
  const captured = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerWebCommands(program, captured.io);
  await program.parseAsync(['web', ...argv, '--json'], { from: 'user' });
  return captured;
}
