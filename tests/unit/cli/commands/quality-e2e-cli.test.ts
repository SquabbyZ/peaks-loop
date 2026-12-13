// tests/unit/cli/commands/quality-e2e-cli.test.ts
//
// The internal `quality check --kind e2e` primitive: the not-run arms surface
// as exit 2 with a named code, never as a pass. No real e2e run is spawned here;
// the service test owns the pass/fail arms through the injected runner.
//
// Dimensions covered:
//   - behavior: the kind resolves and the exit code follows the status
//   - render:   the JSON envelope carries kind, status and reasonCode
//   - a11y:     the error code and message name the missing input
//   - integration: omitted — no e2e process is spawned in the CLI test

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

declareDimensions(
  'tests/unit/cli/commands/quality-e2e-cli.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'no e2e process is spawned in the CLI test' }]
);

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: { kind?: string; status?: string; reasonCode?: string | null };
};

const ws = withTmpWorkspacePerTest('peaks-e2e-cli-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(e2e: unknown): void {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ e2e })}\n`);
}

async function runJson(
  rootDir: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', rootDir, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('(behavior) the e2e kind maps a not-run to exit 2', () => {
  it('when no suite is configured, should exit 2 with the no-suites code', async () => {
    // given: an empty e2e block
    // when: the e2e check runs through the CLI
    // then: the envelope is not-run and the exit code is 2
    config({ suites: [] });
    const { exitCode, parsed } = await runJson(root(), ['quality', 'check', '--kind', 'e2e']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_E2E_NO_SUITES');
  });

  it('when a live suite lacks config consent, should exit 2 even with the flag', async () => {
    // given: a live suite and no allowLiveAi in the config
    // when: the check is invoked with --allow-live-ai
    // then: it is still not-run, never a silent downgrade or a pass
    config({ suites: [{ name: 'checkout', file: 'e2e/checkout.e2e.ts', mode: 'live' }] });
    const { exitCode, parsed } = await runJson(root(), [
      'quality',
      'check',
      '--kind',
      'e2e',
      '--allow-live-ai'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_E2E_LIVE_NOT_ALLOWED');
  });

  it('when a suite file escapes the project, should exit 2 with a config refusal', async () => {
    // given: a suite file with a dot-dot segment
    // when: the config loads
    // then: the check refuses before anything spawns
    config({ suites: [{ name: 'escape', file: '../outside.e2e.ts' }] });
    const { exitCode, parsed } = await runJson(root(), ['quality', 'check', '--kind', 'e2e']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_CONFIG_CORRUPT');
  });
});

describe('(render) the envelope carries the e2e kind and reason', () => {
  it('when the check is not-run, should name the kind and the reason code', async () => {
    // given: an empty e2e block
    // when: the e2e check runs through the CLI
    // then: the data block carries kind e2e, status not-run and the reason
    config({ suites: [] });
    const { parsed } = await runJson(root(), ['quality', 'check', '--kind', 'e2e']);
    expect(parsed.data?.kind).toBe('e2e');
    expect(parsed.data?.status).toBe('not-run');
    expect(parsed.data?.reasonCode).toBe('QUALITY_E2E_NO_SUITES');
  });
});

describe('(a11y) the refusal message is human-readable', () => {
  it('when no suite is configured, should explain that there is nothing to run', async () => {
    // given: an empty e2e block
    // when: the check refuses
    // then: the message names the missing suite list in plain words
    config({ suites: [] });
    const { parsed } = await runJson(root(), ['quality', 'check', '--kind', 'e2e']);
    expect(parsed.message ?? '').toMatch(/suite/i);
  });
});
