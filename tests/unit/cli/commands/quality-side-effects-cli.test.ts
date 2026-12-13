// tests/unit/cli/commands/quality-side-effects-cli.test.ts
//
// The internal `quality check --kind side-effects` primitive: the kind resolves
// through the shared measurement dispatch, a refused write or unsupported
// client exits 1, and a not-run exits 2 with a named code, never a pass. The
// passing envelope is covered at the service layer (side-effects-evidence.test.ts)
// because the allow-listed client runner is injectable there.
//
// Dimensions covered:
//   - behavior: the kind resolves and the exit code follows the status
//   - render:   the JSON envelope carries kind, status and code

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

declareDimensions(
  'tests/unit/cli/commands/quality-side-effects-cli.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'a11y', reason: 'side-effects-evidence.test.ts asserts the envelope message' },
    { dim: 'integration', reason: 'side-effects-check.test.ts spawns the real command' }
  ]
);

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: { kind?: string; status?: string; reasonCode?: string | null };
};

const ws = withTmpWorkspacePerTest('peaks-side-effects-cli-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(sideEffects: unknown): void {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ sideEffects })}\n`);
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

describe('(behavior) the side-effects kind maps status to the exit code', () => {
  it('when no probe is configured, should exit 2 with the no-probes code', async () => {
    // given: an empty sideEffects block
    // when: the check runs through the CLI
    // then: the envelope is not-run and the exit code is 2
    config({ probes: [] });
    const { exitCode, parsed } = await runJson(root(), [
      'quality',
      'check',
      '--kind',
      'side-effects'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_SIDE_EFFECT_NO_PROBES');
  });

  it('when a write form is configured, should exit 1 with the fail code', async () => {
    // given: a psql write attempt
    // when: the check runs through the CLI
    // then: it is refused before any spawn and the exit code is 1
    config({
      probes: [
        {
          kind: 'command',
          name: 'write',
          command: ['psql', '-c', 'DELETE FROM users'],
          expect: { exitCode: 0 }
        }
      ]
    });
    const { exitCode, parsed } = await runJson(root(), [
      'quality',
      'check',
      '--kind',
      'side-effects'
    ]);
    expect(exitCode).toBe(1);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_SIDE_EFFECT_FAIL');
  });

  it('when a shell or interpreter is configured, should exit 1 with the fail code', async () => {
    // given: a node one-liner, which is not an allow-listed read-only client
    // when: the check runs through the CLI
    // then: the envelope fails and the exit code is 1
    config({
      probes: [
        {
          kind: 'command',
          name: 'interpreter',
          command: [process.execPath, '-e', 'process.stdout.write("{}")'],
          expect: { exitCode: 0 }
        }
      ]
    });
    const { exitCode, parsed } = await runJson(root(), [
      'quality',
      'check',
      '--kind',
      'side-effects'
    ]);
    expect(exitCode).toBe(1);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_SIDE_EFFECT_FAIL');
  });
});

describe('(render) the envelope carries the side-effects kind', () => {
  it('when the check is not-run, should name the kind and the reason', async () => {
    // given: an empty sideEffects block
    // when: the check runs through the CLI
    // then: the data block carries kind side-effects and the reason code
    config({ probes: [] });
    const { parsed } = await runJson(root(), ['quality', 'check', '--kind', 'side-effects']);
    expect(parsed.data?.kind).toBe('side-effects');
    expect(parsed.data?.status).toBe('not-run');
    expect(parsed.data?.reasonCode).toBe('QUALITY_SIDE_EFFECT_NO_PROBES');
  });
});
