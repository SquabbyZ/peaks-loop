/**
 * `peaks feishu status|doc read|tasks list` — the read-only Feishu command
 * family. `connect` lives beside this file so the authorization flow stays
 * small. The adapter is optional: an absent lark-cli fails soft with an
 * install hint and never installs or configures anything itself.
 */
import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import { emitFeishuResult, registerFeishuConnectCommand } from './feishu-connect-command.js';
import {
  getFeishuStatus,
  listFeishuTasks,
  readFeishuDoc,
  type FeishuDeps
} from '../../services/feishu/feishu-service.js';

type JsonOptions = { readonly json?: boolean | undefined };

export async function runFeishuStatus(
  options: JsonOptions,
  io: ProgramIO,
  deps: FeishuDeps = {}
): Promise<void> {
  const result = await getFeishuStatus(deps);
  emitFeishuResult(io, 'feishu status', result, options.json === true);
}

export async function runFeishuDocRead(
  url: string,
  options: JsonOptions,
  io: ProgramIO,
  deps: FeishuDeps = {}
): Promise<void> {
  const result = await readFeishuDoc(url, deps);
  emitFeishuResult(io, 'feishu doc read', result, options.json === true);
}

export async function runFeishuTasksList(
  options: JsonOptions,
  io: ProgramIO,
  deps: FeishuDeps = {}
): Promise<void> {
  const result = await listFeishuTasks(deps);
  emitFeishuResult(io, 'feishu tasks list', result, options.json === true);
}

export function registerFeishuCommands(program: Command, io: ProgramIO): void {
  const feishu = program
    .command('feishu')
    .description(
      'Optional, read-only Feishu/Lark access through the official lark-cli (never installs, never writes credentials).'
    );

  registerFeishuConnectCommand(feishu, io);

  addJsonOption(
    feishu
      .command('status')
      .description('Report whether lark-cli is installed and a user identity is authenticated.')
  ).action(async (opts: { json?: boolean }) => {
    await runFeishuStatus(opts, io);
  });

  const doc = feishu.command('doc').description('Read a Feishu cloud document (read-only).');

  addJsonOption(
    doc
      .command('read')
      .description('Fetch a Feishu document and return its markdown content.')
      .argument('<url>', 'Feishu document URL (/docx/ or /wiki/)')
  ).action(async (url: string, opts: { json?: boolean }) => {
    await runFeishuDocRead(url, opts, io);
  });

  const tasks = feishu
    .command('tasks')
    .description('Read the current user’s Feishu tasks (read-only).');

  addJsonOption(
    tasks.command('list').description('List the tasks assigned to the current user.')
  ).action(async (opts: { json?: boolean }) => {
    await runFeishuTasksList(opts, io);
  });
}
