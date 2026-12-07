// tests/unit/cli/_job-exit-code-helpers.ts
//
// Shared drivers for the two halves of `job-exit-code*.test.ts`: the session
// binding, the invocation runner that reads `process.exitCode` the way a
// script does, and the envelope parser. Extracted so each half stays under the
// 500 raw-line test cap. The two `vi.mock` boundaries, the failure table and
// the lifecycle hooks deliberately STAYED in each spec, because `vi.mock` is
// hoisted per FILE.
//
// Not a spec: the leading `_` keeps it out of vitest's `*.test.ts` glob.

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';

import { makeCapturedIo } from '../_setup/io.js';
import type { TmpWorkspace } from '../_setup/tmp-workspace.js';
import { registerJobCommands } from '../../../src/cli/commands/job-commands.js';
import { parseCliEnvelope, type CliEnvelope } from '~/src/cli/cli-envelope';

export const JOB_ID = 'f1-job';
export const SESSION_ID = '2026-09-17-session-f1';
export const COMMIT_SHA = 'deadbeef1234567';

export type CapturedIo = ReturnType<typeof makeCapturedIo>['captured'];

/**
 * Bind the session the commands resolve through `getCurrentSessionId`.
 * The env tier is cleared per test, so a stray `PEAKS_SESSION_ID` in the
 * operator's shell cannot make a "no session" case green for the wrong reason.
 */
export function bindSession(wsPath: string): void {
  const runtimeDir = join(wsPath, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId: SESSION_ID, projectRoot: wsPath }, null, 2) + '\n',
    'utf8'
  );
}

/**
 * Run one `peaks job` invocation and return what a SCRIPT sees: the captured
 * channels AND `process.exitCode`.
 *
 * `process.exitCode` is process-global, so it is zeroed before the call and
 * restored after — otherwise one non-zero case would leak into the next and
 * into the test runner's own exit accounting.
 */
export async function runJobExit(
  args: readonly string[],
  projectPath: string,
  json = false
): Promise<{ captured: CapturedIo; exitCode: number }> {
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerJobCommands(program, io);
    const argv = ['job', ...args, '--project', projectPath];
    await program.parseAsync(json ? [...argv, '--json'] : argv, { from: 'user' });
    return { captured, exitCode: process.exitCode ?? 0 };
  } finally {
    process.exitCode = previousExitCode;
  }
}

/** Seed the job through the CLI itself, so the state under test is real. */
export async function seedJob(ws: TmpWorkspace): Promise<void> {
  bindSession(ws.path);
  const { exitCode } = await runJobExit(
    ['init', '--job-id', JOB_ID, '--slice-list', 's1,s2'],
    ws.path
  );
  expect(exitCode).toBe(0);
}

export function asEnvelope(captured: CapturedIo): CliEnvelope {
  return parseCliEnvelope(captured.stdout.join('\n'));
}
