// tests/unit/cli/code-control-retro.test.ts
//
// The `peaks code control retro` surface: a ticket that carries no mechanism,
// or one whose mechanism is unclear while it still wants to promote a
// criterion, is refused at the open entry point rather than at promotion. A
// valid ticket round-trips through the project-scoped store.
//
// Dimensions covered:
//   - behavior: which ticket shapes the validator refuses
//   - a11y: the exit code a refusal surfaces as
//   - integration: open then show over a real temp project root
// Dimensions omitted:
//   - render: output goes through an injected sink and no test asserts its shape

import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlRetroCommand } from '~/src/cli/commands/code-control-retro-command.js';
import type { RetroTicket } from '~/src/services/control/retro-ticket.js';
import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/cli/code-control-retro.test.ts',
  ['behavior', 'a11y', 'integration'],
  [{ dim: 'render', reason: 'output goes through an injected sink; no test asserts its shape' }]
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
  return mkdtempSync(join(tmpdir(), 'peaks-control-retro-'));
}

/** Write a ticket document to a file inside `root` and return its path. */
function writeTicketFile(root: string, document: unknown): string {
  const filePath = join(root, 'ticket.json');
  writeFileSync(filePath, JSON.stringify(document), 'utf8');
  return filePath;
}

/** The retro command mounted under `peaks code control`; the sink stays empty on purpose. */
function makeProgram(): Command {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  const control = code.command('control', { hidden: true });
  registerCodeControlRetroCommand(control, {} as never);
  program.exitOverride();
  return program;
}

describe('Scenario: a11y — an invalid retro ticket is refused with exit code 2', () => {
  it('when a ticket mechanism is only whitespace, should reject open with exit code 2', async () => {
    // given: a ticket file whose mechanism is three spaces
    // when: retro open reads it
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, mechanism: '   ' });
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'retro',
        'open',
        '--ticket-file',
        ticketFile,
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('when an unclear mechanism still promotes a criterion, should reject open with exit code 2', async () => {
    // given: a ticket whose clarity is reproducible-unclear and promotesCriterion is true
    // when: retro open reads it
    // then: the parse rejects with commander's exit code 2
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, {
      ...validTicket,
      clarity: 'reproducible-unclear',
      layer: 'execution',
      promotesCriterion: true
    });
    const program = makeProgram();

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'retro',
        'open',
        '--ticket-file',
        ticketFile,
        '--project',
        root
      ])
    ).rejects.toMatchObject({ exitCode: 2 });
  });
});

describe('Scenario: integration — a valid ticket round-trips through the retro store', () => {
  it('when a valid ticket is opened and then shown, should resolve and store it on disk', async () => {
    // given: a project root and a valid ticket file
    // when: retro open stores it and retro show reads the same rid back
    // then: both parses resolve and the ticket file exists under the project
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, validTicket);
    const program = makeProgram();

    await program.parseAsync([
      'node',
      'peaks',
      'code',
      'control',
      'retro',
      'open',
      '--ticket-file',
      ticketFile,
      '--project',
      root
    ]);

    await expect(
      program.parseAsync([
        'node',
        'peaks',
        'code',
        'control',
        'retro',
        'show',
        '--rid',
        'rid-514',
        '--project',
        root
      ])
    ).resolves.toBe(program);

    expect(existsSync(join(root, '.peaks', 'control', 'retro', 'rid-514.json'))).toBe(true);
  });
});
