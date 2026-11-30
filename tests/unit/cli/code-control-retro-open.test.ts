// tests/unit/cli/code-control-retro-open.test.ts
//
// rid-514 (feat(cli): add retro ticket open and show commands): `retro open`
// refuses a ticket before anything is written and emits the stored location as
// a plain path or as the ok JSON envelope. Every refusal is a CommanderError,
// so a caller that overrides exit observes a rejection, not a terminated
// process.
//
// Dimensions covered: behavior, render, a11y.
// Dimensions omitted:
//   - integration: the store round-trip is covered by code-control-retro.test.ts.

import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { registerCodeControlRetroCommand } from '~/src/cli/commands/code-control-retro-command.js';
import { retroTicketPath } from '~/src/services/control/retro-store.js';
import type { RetroTicket } from '~/src/services/control/retro-ticket.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions(
  'tests/unit/cli/code-control-retro-open.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the store round-trip is covered by code-control-retro.test.ts'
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
  return mkdtempSync(join(tmpdir(), 'peaks-control-retro-open-'));
}

/** Write a ticket document to a file inside `root` and return its path. */
function writeTicketFile(root: string, document: unknown): string {
  const filePath = join(root, 'ticket.json');
  writeFileSync(filePath, JSON.stringify(document), 'utf8');
  return filePath;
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

/** A program whose sink a test can read back. */
function makeProgram(): Command {
  return mount(makeCapturedIo().io);
}

/** Run `retro open`; resolve to the rejection, or undefined when it settles. */
function runOpen(
  program: Command,
  ticketFile: string,
  root: string,
  json = false
): Promise<unknown> {
  const argv = [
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
  ];
  if (json) argv.push('--json');
  return program.parseAsync(argv).then(
    () => undefined,
    (rejection: unknown) => rejection
  );
}

/** The open refusals are all exit code 2 with the same code; only the text differs. */
function expectRefusal(rejection: unknown, messagePart: string): void {
  expect(rejection).toMatchObject({ exitCode: 2, code: 'INVALID_RETRO_TICKET' });
  expect((rejection as Error).message).toContain(messagePart);
}

describe('Scenario: a11y — open refuses with exit code 2 before it writes', () => {
  it('when the ticket file is missing, should name the file it could not read', async () => {
    // given: a project root and a ticket path that does not exist
    // when: retro open reads it
    // then: the refusal carries exit code 2 and names the file
    const root = tempRoot();
    const missing = join(root, 'missing-ticket.json');

    expectRefusal(
      await runOpen(makeProgram(), missing, root),
      `cannot read ticket file: ${missing}`
    );
  });

  it('when the ticket file is not JSON, should name the file it could not read', async () => {
    // given: a ticket file that holds text rather than a JSON document
    // when: retro open parses it
    // then: the refusal carries exit code 2 and names the file
    const root = tempRoot();
    const broken = join(root, 'broken.json');
    writeFileSync(broken, '{not json', 'utf8');

    expectRefusal(await runOpen(makeProgram(), broken, root), `cannot read ticket file: ${broken}`);
  });

  it('when several fields are invalid, should name every collected error at once', async () => {
    // given: a ticket whose rid and mechanism are both whitespace
    // when: retro open validates it
    // then: the message carries both error codes, joined, not only the first
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, rid: '   ', mechanism: '   ' });

    expectRefusal(
      await runOpen(makeProgram(), ticketFile, root),
      'invalid retro ticket: MISSING_RID, EMPTY_MECHANISM'
    );
  });

  it('when an unclear mechanism promotes a criterion, should name CRITERION_FORBIDDEN', async () => {
    // given: a ticket whose clarity is reproducible-unclear and promotesCriterion is true
    // when: retro open validates it
    // then: the message names CRITERION_FORBIDDEN
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, clarity: 'reproducible-unclear' });

    expectRefusal(await runOpen(makeProgram(), ticketFile, root), 'CRITERION_FORBIDDEN');
  });
});

describe('Scenario: a11y — open refuses an unsafe rid before any write', () => {
  it('when the rid is the parent directory, should refuse and write nothing', async () => {
    // given: a valid ticket whose rid is '..'
    // when: retro open checks the rid before writing
    // then: the refusal names the unsafe rid and no retro directory exists
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, rid: '..' });

    expectRefusal(await runOpen(makeProgram(), ticketFile, root), 'safe path segment: ..');
    expect(existsSync(join(root, '.peaks', 'control', 'retro'))).toBe(false);
  });

  it('when the rid is the current directory, should refuse with a safe-path-segment message', async () => {
    // given: a valid ticket whose rid is '.'
    // when: retro open checks the rid
    // then: the refusal names the unsafe rid
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, rid: '.' });

    expectRefusal(await runOpen(makeProgram(), ticketFile, root), 'safe path segment: .');
  });

  it('when the rid contains a path separator, should refuse with a safe-path-segment message', async () => {
    // given: a valid ticket whose rid carries a slash
    // when: retro open checks the rid
    // then: the rid cannot escape the retro directory
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, rid: 'rid/bad' });

    expectRefusal(await runOpen(makeProgram(), ticketFile, root), 'safe path segment: rid/bad');
  });

  it('when the rid has a space inside it, should refuse with a safe-path-segment message', async () => {
    // given: a valid ticket whose rid is 'bad rid'
    // when: retro open checks the whole rid against the pattern
    // then: a valid-looking tail does not make the rid safe
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, { ...validTicket, rid: 'bad rid' });

    expectRefusal(await runOpen(makeProgram(), ticketFile, root), 'safe path segment: bad rid');
  });
});

describe('Scenario: render — open emits the stored location', () => {
  it('when a valid ticket is opened in plain mode, should print the path and a newline', async () => {
    // given: a project root, a valid ticket and a capturing sink
    // when: retro open runs without --json
    // then: the single emitted chunk is the retro ticket path plus a newline
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, validTicket);
    const { io, captured } = makeCapturedIo();

    await runOpen(mount(io), ticketFile, root);

    expect(captured.stdout).toEqual([`${retroTicketPath(root, 'rid-514')}\n`]);
  });

  it('when a valid ticket is opened with --json, should emit the ok envelope with the path', async () => {
    // given: a project root, a valid ticket and a capturing sink
    // when: retro open runs with --json
    // then: the emitted chunk parses to the ok envelope naming the stored path
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, validTicket);
    const { io, captured } = makeCapturedIo();

    await runOpen(mount(io), ticketFile, root, true);

    expect(JSON.parse(captured.stdout.join(''))).toEqual({
      ok: true,
      data: { path: retroTicketPath(root, 'rid-514') }
    });
  });
});

describe('Scenario: a11y — an output sink with no writer is silent, not fatal', () => {
  it('when the sink has no stdout function, should store the ticket without throwing', async () => {
    // given: a project root, a valid ticket and a group mounted with an empty sink
    // when: retro open runs
    // then: the parse resolves and the ticket is on disk
    const root = tempRoot();
    const ticketFile = writeTicketFile(root, validTicket);
    const program = mount({});

    await expect(runOpen(program, ticketFile, root)).resolves.toBeUndefined();
    expect(existsSync(retroTicketPath(root, 'rid-514'))).toBe(true);
  });
});
