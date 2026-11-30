// tests/unit/cli/code-control-retro-show.test.ts
//
// rid-514 (feat(cli): add retro ticket open and show commands): `retro show`
// reads a stored ticket back as the whole document under --json or as one
// summary line, refuses with exit code 1 when no valid ticket is stored, and
// the retro group mounts under the existing `peaks code control` group with
// open and show declaring their required options.
//
// Dimensions covered: behavior, render, a11y.
// Dimensions omitted:
//   - integration: the store is written directly by the test; the open->show
//     round-trip over a temp project is covered by code-control-retro.test.ts.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlRetroCommand } from '~/src/cli/commands/code-control-retro-command.js';
import { writeRetroTicket } from '~/src/services/control/retro-store.js';
import type { RetroTicket } from '~/src/services/control/retro-ticket.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions(
  'tests/unit/cli/code-control-retro-show.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the store is written by the test; the open->show round-trip is covered elsewhere'
    }
  ]
);

const validTicket: RetroTicket = {
  rid: 'rid-514',
  observedAt: '2026-11-29T00:00:00Z',
  mechanism: 'the gate read the wrong project root',
  clarity: 'clear',
  layer: 'execution',
  evidenceRefs: ['gate:verify-pipeline'],
  proposal: 'pin the project root before the gate',
  signature: {
    decidedBy: 'SquabbyZ',
    decidedAt: '2026-11-29T00:00:00Z',
    verbatimChoice: 'pin the project root before the gate'
  },
  promotesCriterion: true
};

/** A throwaway project root; the store writes under it. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-retro-show-'));
}

/** The retro command mounted under `peaks code control` with the given sink. */
function mount(io: unknown): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlRetroCommand(control, io as never);
  program.exitOverride();
  return program;
}

/** The `retro` group as registered under `peaks code control`. */
function retroGroup(): Command {
  const program = mount({});
  const retro = program.commands[0]?.commands[0]?.commands.find(
    (command) => command.name() === 'retro'
  );
  if (retro === undefined) throw new Error('retro group was not registered');
  return retro;
}

/** Run `retro show`; resolve to the rejection, or undefined when it settles. */
function runShow(program: Command, rid: string, root: string, json = false): Promise<unknown> {
  const argv = [
    'node',
    'peaks',
    'code',
    'control',
    'retro',
    'show',
    '--rid',
    rid,
    '--project',
    root
  ];
  if (json) argv.push('--json');
  return program.parseAsync(argv).then(
    () => undefined,
    (rejection: unknown) => rejection
  );
}

describe('Scenario: render — show prints the stored ticket', () => {
  it('when a stored ticket is shown in plain mode, should print the four-field summary line', async () => {
    // given: a project root with a valid ticket already stored
    // when: retro show runs without --json
    // then: the emitted line carries rid, clarity, layer and promotesCriterion
    const root = tempRoot();
    writeRetroTicket(root, validTicket);
    const { io, captured } = makeCapturedIo();

    await runShow(mount(io), 'rid-514', root);

    expect(captured.stdout).toEqual([
      'rid=rid-514 clarity=clear layer=execution promotesCriterion=true\n'
    ]);
  });

  it('when a stored ticket is shown with --json, should emit the whole ticket document', async () => {
    // given: a project root with a valid ticket already stored
    // when: retro show runs with --json
    // then: the emitted chunk parses to the whole validated ticket
    const root = tempRoot();
    writeRetroTicket(root, validTicket);
    const { io, captured } = makeCapturedIo();

    await runShow(mount(io), 'rid-514', root, true);

    expect(JSON.parse(captured.stdout.join(''))).toEqual(validTicket);
  });
});

describe('Scenario: a11y — show refuses a ticket it cannot trust', () => {
  it('when no ticket is stored, should refuse with exit code 1 and the missing rid', async () => {
    // given: a project root with no ticket stored for the rid
    // when: retro show reads it
    // then: the refusal carries exit code 1 and names the rid
    const root = tempRoot();
    const rejection = await runShow(mount({}), 'rid-404', root);

    expect(rejection).toMatchObject({ exitCode: 1, code: 'RETRO_TICKET_MISSING' });
    expect((rejection as Error).message).toContain('no retro ticket stored for rid "rid-404"');
  });

  it('when the stored document does not validate, should treat it as missing', async () => {
    // given: a ticket file on disk that is JSON but not a valid ticket
    // when: retro show reads it back
    // then: the fail-closed read resolves to no ticket and the command refuses with exit code 1
    const root = tempRoot();
    const dir = join(root, '.peaks', 'control', 'retro');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'rid-514.json'), JSON.stringify({ rid: 'rid-514' }), 'utf8');

    expect(await runShow(mount({}), 'rid-514', root)).toMatchObject({
      exitCode: 1,
      code: 'RETRO_TICKET_MISSING'
    });
  });
});

describe('Scenario: behavior — the retro group mounts under peaks code control', () => {
  it('when the group is registered, should expose open and show with their options', () => {
    // given: a program with the retro group registered under peaks code control
    // when: the command tree is inspected
    // then: both subcommands, their descriptions and their options are present
    const retro = retroGroup();
    const open = retro.commands.find((command) => command.name() === 'open');
    const show = retro.commands.find((command) => command.name() === 'show');
    const declaredOptions = (command: Command | undefined): unknown[] =>
      (command?.options ?? [])
        .filter((option) => option.flags.startsWith('--'))
        .map((option) => [option.flags, option.required, option.description]);

    expect(retro.name()).toBe('retro');
    expect(retro.parent?.name()).toBe('control');
    expect(retro.parent?.parent?.name()).toBe('code');
    expect(retro.description()).toBe('Open and read retrospective tickets');
    expect(open?.description()).toBe('Validate a retro ticket file and store it under the project');
    expect(show?.description()).toBe('Print the retro ticket stored for a rid');
    expect(declaredOptions(open)).toEqual([
      ['--ticket-file <path>', true, 'path to the ticket JSON file'],
      ['--project <path>', true, 'project root'],
      ['--json', false, 'emit machine-readable JSON']
    ]);
    expect(declaredOptions(show)).toEqual([
      ['--rid <rid>', true, 'slice request id'],
      ['--project <path>', true, 'project root'],
      ['--json', false, 'print the ticket JSON']
    ]);
  });
});
