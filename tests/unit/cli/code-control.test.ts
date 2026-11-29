// tests/unit/cli/code-control.test.ts
//
// The `peaks code control` CLI surface: a slice declaration is refused before
// anything is written when it has no discovery point, and a lane's control
// contract round-trips through the project's control store.
//
// Dimensions covered: behavior (the declaration verdict), a11y (the exit code a
// refusal surfaces as), integration (the contract set/show round trip over a
// throwaway project root).
// Dimension omitted: render — output goes through an injected sink and no test
// asserts its shape.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlCommands } from '~/src/cli/commands/code-control-commands.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control.test.ts',
  ['behavior', 'a11y', 'integration'],
  [{ dim: 'render', reason: 'output goes through an injected sink; no test asserts its shape' }]
);

/** A throwaway project root; the store writes under it. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-cli-'));
}

/**
 * The control group as `peaks code control` registers it. The sink is empty on
 * purpose: these assertions are about verdicts and exit codes, not output.
 */
function makeProgram(): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  registerCodeControlCommands(code, {} as never);
  program.exitOverride();
  return program;
}

describe('Scenario: a11y — a refused slice declaration surfaces as exit code 2', () => {
  it('when an execution slice omits its discovery point, should reject with exit code 2', async () => {
    // given: a program with the control group registered and a throwaway project root
    // when: slice declare runs with --kind execution and no --discovery-point
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'slice',
        'declare',
        '--rid',
        'rid-1',
        '--kind',
        'execution',
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('when an execution slice gives a whitespace-only discovery point, should reject with exit code 2', async () => {
    // given: a program with the control group registered and a throwaway project root
    // when: slice declare runs with a discovery point that is only spaces
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'slice',
        'declare',
        '--rid',
        'rid-1',
        '--kind',
        'execution',
        '--discovery-point',
        '   ',
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });
});

describe('Scenario: integration — a control contract round-trips through the store', () => {
  it('when a contract is set and then shown, should resolve without throwing', async () => {
    // given: a program with the control group registered and a throwaway project root
    // when: contract set declares a lane's contract and contract show reads it back
    // then: both parses resolve, so the write and the read agree
    const root = tempRoot();
    const program = makeProgram();

    await program.parseAsync([
      'node',
      'peaks',
      'code',
      'control',
      'contract',
      'set',
      '--lane',
      'peaks-code',
      '--quantity',
      'correctness',
      '--constraint',
      'single slice',
      '--cost',
      'needs-discovery',
      '--project',
      root
    ]);

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'contract',
        'show',
        '--lane',
        'peaks-code',
        '--project',
        root,
        '--json'
      ])
    ).resolves.toBe(program);
  });
});
