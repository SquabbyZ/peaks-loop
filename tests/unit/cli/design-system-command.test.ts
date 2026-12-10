// tests/unit/cli/design-system-command.test.ts
//
// `peaks design system inspect`: the registered help surface and the read-only
// runner against the synthesized fixture, plus a refusal exit code.
//
// Dimensions covered:
//   - render:      the registered help and the success envelope
//   - behavior:    the fixture inspection and the refusal
//   - a11y:        a refusal exits 2 with a stable DESIGN_SYSTEM_* code
//   - integration: omitted — covered by open-design-inspect.test.ts on disk
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { registerDesignCommands } from '../../../src/cli/commands/design-commands.js';
import {
  registerDesignSystemCommand,
  runDesignSystemInspect
} from '../../../src/cli/commands/design-system-command.js';

declareDimensions(
  'tests/unit/cli/design-system-command.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the on-disk package matrix lives in open-design-inspect.test.ts'
    }
  ]
);

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'fixtures',
  'design',
  'open-design',
  'minimal'
);

let savedExitCode: typeof process.exitCode;
beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});
afterEach(() => {
  process.exitCode = savedExitCode;
});

function inspectCommand(): Command {
  const program = new Command();
  const io = makeCapturedIo().io;
  registerDesignCommands(program, io);
  registerDesignSystemCommand(program, io);
  const design = program.commands.find((command) => command.name() === 'design');
  const system = design?.commands.find((command) => command.name() === 'system');
  const inspect = system?.commands.find((command) => command.name() === 'inspect');
  if (inspect === undefined) throw new Error('design system inspect is not registered');
  return inspect;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: { id: string; tokens: Record<string, string>; sections: string[] };
};

describe('Scenario: render — the registered command', () => {
  it('when the command help renders, should list the project and package flags', () => {
    // given: the registered design system inspect command
    // when: its help is rendered
    // then: both input flags and --json appear
    const help = inspectCommand().helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).toContain('--path <package-dir>');
    expect(help).toContain('--json');
  });

  it('when the fixture is inspected, should print the advisory envelope and exit 0', async () => {
    // given: the synthesized package
    // when: the runner executes as JSON
    // then: the envelope names the package and exits 0
    const { io, captured } = makeCapturedIo();
    await runDesignSystemInspect({ project: FIXTURE, path: FIXTURE, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.system.inspect');
    expect(envelope.data.id).toBe('minimal');
    expect(envelope.data.tokens['--accent']).toBe('#2f6feb');
    expect(process.exitCode).toBe(0);
  });
});

describe('Scenario: behavior and a11y — the refusal', () => {
  it('when the package path is missing, should print the refusal and exit 2', async () => {
    // given: a path that names no package
    // when: the runner executes as JSON
    // then: the refusal code is stable and the exit code is 2
    const missing = join(FIXTURE, 'does-not-exist');
    const { io, captured } = makeCapturedIo();
    await runDesignSystemInspect({ project: FIXTURE, path: missing, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_SYSTEM_FILE_MISSING');
    expect(process.exitCode).toBe(2);
  });
});
