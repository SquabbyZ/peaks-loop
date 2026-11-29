/**
 * `peaks code control retro` — the analysis-layer surface of the control loop.
 * It hangs under the existing `peaks code control` group and adds no top-level
 * verb.
 *
 * `open` validates a ticket document before anything is stored: a ticket with
 * no mechanism, or one whose mechanism is unclear while it still wants to
 * promote a criterion, is refused at this entry point rather than at promotion.
 * `show` reads the stored ticket for a rid back.
 *
 * Refusals are raised as `CommanderError`, never `process.exit`: a caller that
 * overrides exit (the real program, and every test) observes a rejection
 * instead of a terminated process.
 */

import { readFileSync } from 'node:fs';

import { CommanderError, type Command } from 'commander';

import type { ProgramIO } from '../cli-helpers.js';
import {
  resolveCanonicalProjectRoot,
  resolveWritableProjectRoot
} from '../../services/config/config-safety.js';
import {
  readRetroTicket,
  retroTicketPath,
  writeRetroTicket
} from '../../services/control/retro-store.js';
import { validateRetroTicket, type RetroTicket } from '../../services/control/retro-ticket.js';

const SAFE_RID = /^[A-Za-z0-9._-]+$/;

type OpenOptions = {
  ticketFile: string;
  project: string;
  json?: boolean;
};

type ShowOptions = {
  rid: string;
  project: string;
  json?: boolean;
};

function emit(io: ProgramIO, text: string): void {
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
}

/** The parsed ticket file, or a refusal naming the file that could not be read. */
function readTicketFile(filePath: string): unknown {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch {
    throw new CommanderError(2, 'INVALID_RETRO_TICKET', `cannot read ticket file: ${filePath}`);
  }
}

/** The validated ticket, or a refusal carrying every collected ticket error. */
function requireValidTicket(input: unknown): RetroTicket {
  const verdict = validateRetroTicket(input);
  if (!verdict.ok) {
    throw new CommanderError(
      2,
      'INVALID_RETRO_TICKET',
      `invalid retro ticket: ${verdict.errors.join(', ')}`
    );
  }
  const { rid } = verdict.value;
  if (!SAFE_RID.test(rid) || rid === '.' || rid === '..') {
    throw new CommanderError(2, 'INVALID_RETRO_TICKET', `rid must be a safe path segment: ${rid}`);
  }
  return verdict.value;
}

function openTicket(opts: OpenOptions, io: ProgramIO): void {
  const ticket = requireValidTicket(readTicketFile(opts.ticketFile));
  const projectRoot = resolveWritableProjectRoot(opts.project);
  writeRetroTicket(projectRoot, ticket);
  const filePath = retroTicketPath(projectRoot, ticket.rid);
  emit(
    io,
    opts.json === true
      ? `${JSON.stringify({ ok: true, data: { path: filePath } }, null, 2)}\n`
      : `${filePath}\n`
  );
}

/** One human line: the four fields a reader checks first. */
function summaryLine(ticket: RetroTicket): string {
  return `rid=${ticket.rid} clarity=${ticket.clarity} layer=${ticket.layer} promotesCriterion=${String(ticket.promotesCriterion)}`;
}

function showTicket(opts: ShowOptions, io: ProgramIO): void {
  const projectRoot = resolveCanonicalProjectRoot(opts.project);
  const ticket = readRetroTicket(projectRoot, opts.rid);
  if (ticket === null) {
    throw new CommanderError(
      1,
      'RETRO_TICKET_MISSING',
      `no retro ticket stored for rid "${opts.rid}"`
    );
  }
  emit(
    io,
    opts.json === true ? `${JSON.stringify(ticket, null, 2)}\n` : `${summaryLine(ticket)}\n`
  );
}

/** Registers `peaks code control retro` and its subcommands. */
export function registerCodeControlRetroCommand(control: Command, io: ProgramIO): void {
  const retro = control.command('retro').description('Open and read retrospective tickets');

  retro
    .command('open')
    .description('Validate a retro ticket file and store it under the project')
    .requiredOption('--ticket-file <path>', 'path to the ticket JSON file')
    .requiredOption('--project <path>', 'project root')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: OpenOptions) => openTicket(opts, io));

  retro
    .command('show')
    .description('Print the retro ticket stored for a rid')
    .requiredOption('--rid <rid>', 'slice request id')
    .requiredOption('--project <path>', 'project root')
    .option('--json', 'print the ticket JSON')
    .action((opts: ShowOptions) => showTicket(opts, io));
}
