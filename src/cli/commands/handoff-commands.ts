/**
 * `peaks handoff init|write|show|verify|prompt` — registrar for the thin CLI
 * wrappers around the single-handoff store and the role prompt builder in
 * `peaks-loop-mut`.
 *
 * One markdown file per request:
 * `.peaks/_runtime/<sessionId>/handoff/<rid>.md`.
 */
import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import {
  runHandoffInit,
  runHandoffPrompt,
  runHandoffShow,
  runHandoffVerify,
  runHandoffWrite
} from './handoff-runners.js';
import type {
  HandoffInitOptions,
  HandoffPromptOptions,
  HandoffShowOptions,
  HandoffVerifyCliOptions,
  HandoffWriteOptions
} from './handoff-command-shared.js';

const SESSION_ID_HELP = 'session id (default: resolve from .peaks/_runtime/session.json)';

function registerInit(handoff: Command, io: ProgramIO): void {
  addJsonOption(
    handoff
      .command('init')
      .description('Create the handoff file for a request (idempotent).')
      .requiredOption('--rid <rid>', 'request id')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--session-id <sid>', SESSION_ID_HELP)
  ).action((options: HandoffInitOptions) => runHandoffInit(io, options));
}

function registerWrite(handoff: Command, io: ProgramIO): void {
  addJsonOption(
    handoff
      .command('write')
      .description('Upsert one handoff section and recompute its sha256.')
      .requiredOption('--rid <rid>', 'request id')
      .requiredOption('--section <id>', 'section id (goal|plan|changes|review|qa|final)')
      .requiredOption('--owner <role>', 'section owner role')
      .option('--status <status>', 'draft|verified|failed (default: draft)')
      .requiredOption('--body <text|@file>', 'section body, or @<file> to read from disk')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--session-id <sid>', SESSION_ID_HELP)
  ).action((options: HandoffWriteOptions) => runHandoffWrite(io, options));
}

function registerShow(handoff: Command, io: ProgramIO): void {
  addJsonOption(
    handoff
      .command('show')
      .description('Show the handoff, one section, or a one-screen summary.')
      .requiredOption('--rid <rid>', 'request id')
      .option('--section <id>', 'show only this section')
      .option('--summary', 'print one-screen rid + owner/status per section')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--session-id <sid>', SESSION_ID_HELP)
  ).action((options: HandoffShowOptions) => runHandoffShow(io, options));
}

function registerVerify(handoff: Command, io: ProgramIO): void {
  addJsonOption(
    handoff
      .command('verify')
      .description('Verify section sha256 + required sections; exit 1 with structured errors.')
      .requiredOption('--rid <rid>', 'request id')
      .option('--require <ids>', 'comma-separated required section ids')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--session-id <sid>', SESSION_ID_HELP)
  ).action((options: HandoffVerifyCliOptions) => runHandoffVerify(io, options));
}

function registerPrompt(handoff: Command, io: ProgramIO): void {
  addJsonOption(
    handoff
      .command('prompt')
      .description('Build the cold-start prompt for rd|qa from the sliced handoff.')
      .requiredOption('--rid <rid>', 'request id')
      .requiredOption('--role <role>', 'rd|qa')
      .option('--error-file <path>', 'file listing previous verify errors, one per line')
      .option('--extra-file <path>', 'file with extra context appended to the prompt')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--session-id <sid>', SESSION_ID_HELP)
  ).action((options: HandoffPromptOptions) => runHandoffPrompt(io, options));
}

export function registerHandoffCommands(program: Command, io: ProgramIO): void {
  const handoff = program
    .command('handoff')
    .description(
      'Single handoff per request: one markdown file with per-section owner/status/sha256.'
    );

  registerInit(handoff, io);
  registerWrite(handoff, io);
  registerShow(handoff, io);
  registerVerify(handoff, io);
  registerPrompt(handoff, io);
}
