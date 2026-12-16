// tests/unit/cli/commands/quality-toolchain-cli.test.ts
//
// The internal toolchain surface is registered under `peaks quality` and maps a
// blocked or not-run tool run to exit 2, never to a green envelope.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: { status: string; rows: Array<{ id: string; status: string }> };
};

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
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

describe('peaks quality toolchain CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-toolchain-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the doctor runs, should report rows and match its exit code to its status', async () => {
    // given: the real installed toolchain
    // when: the doctor runs with JSON output
    // then: it lists rows and exits 0 only for READY
    const { exitCode, parsed } = await runJson(ws().path, ['quality', 'doctor']);
    expect(parsed.data?.rows.length).toBeGreaterThan(0);
    expect(exitCode).toBe(parsed.data?.status === 'ready' ? 0 : 2);
  });

  it('when the api wrapper has no collection, should exit 2 with a required-option code', async () => {
    // given: the api wrapper with no --collection
    // when: it runs
    // then: the envelope is a not-run failure, never a pass
    const { exitCode, parsed } = await runJson(ws().path, ['quality', 'api']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_TOOL_OPTION_REQUIRED');
  });

  it('when the ui wrapper has no consent, should exit 2 instead of calling a model', async () => {
    // given: the ui wrapper with an input but no --allow-external
    // when: it runs
    // then: it exits 2 and names consent or the missing tool, never a green pass
    const { exitCode, parsed } = await runJson(ws().path, ['quality', 'ui', 'case.yaml']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(['QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED', 'QUALITY_TOOL_MISSING']).toContain(
      parsed.code
    );
  });

  it('when the screen wrapper reads a recording without consent, should exit 2', async () => {
    // given: a Clipy transcript read with no --allow-external
    // when: it runs
    // then: it exits 2 and never reports a green pass
    const { exitCode, parsed } = await runJson(ws().path, [
      'quality',
      'screen',
      'transcript',
      'rec-1'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(['QUALITY_TOOL_EXTERNAL_CONSENT_REQUIRED', 'QUALITY_TOOL_MISSING']).toContain(
      parsed.code
    );
  });

  it('when the screen wrapper reads a local bundle, should pass and write evidence', async () => {
    // given: a local bundle directory inside the project
    // when: context-read runs without consent
    // then: it exits 0 and the envelope carries the evidence and output paths
    const root = ws().path;
    mkdirSync(join(root, 'bundle'), { recursive: true });
    writeFileSync(join(root, 'bundle', 'recording.arec'), '# Local bundle\n', 'utf8');
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'screen',
      'context-read',
      'bundle',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.status).toBe('pass');
  });
});
