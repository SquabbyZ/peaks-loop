// tests/unit/cli/commands/quality-report-cli.test.ts
//
// The aggregate report surface is registered and maps a not-run/blocked state
// to exit 2, never to a green envelope.

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = { ok: boolean; code?: string; message?: string };

async function runJson(
  root: string,
  args: string[]
): Promise<{
  exitCode: number | undefined;
  parsed: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks quality report CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-report-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when no frozen scope exists, should exit 2 and not claim a pass', async () => {
    // given: an empty project
    // when: the aggregate report runs
    // then: exit 2 with a named error, never green
    const root = ws().path;
    const { exitCode, parsed } = await runJson(root, ['quality', 'report', '--release', 'rel-1']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBeTruthy();
  });
});
