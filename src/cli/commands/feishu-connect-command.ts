/**
 * `peaks feishu connect` — start or finish the official device-authorization
 * flow. The command returns the link the person must approve; it never opens
 * the link and never writes credentials.
 */
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import type { FeishuResult } from '../../services/feishu/feishu-errors.js';
import { connectFeishu, type FeishuDeps } from '../../services/feishu/feishu-service.js';

/** Print one Feishu result through the canonical envelope and exit code. */
export function emitFeishuResult<T>(
  io: ProgramIO,
  command: string,
  result: FeishuResult<T>,
  asJson: boolean
): void {
  if (result.ok) {
    printResult(io, ok(command, result.data, [...result.warnings]), asJson);
    return;
  }
  printResult(
    io,
    fail(command, result.code, result.message, result.data, [...result.nextActions]),
    asJson
  );
  process.exitCode = 1;
}

export async function runFeishuConnect(
  options: {
    deviceCode?: string | undefined;
    scope?: string | undefined;
    json?: boolean | undefined;
  },
  io: ProgramIO,
  deps: FeishuDeps = {}
): Promise<void> {
  const result = await connectFeishu(
    { deviceCode: options.deviceCode, scope: options.scope },
    deps
  );
  emitFeishuResult(io, 'feishu connect', result, options.json === true);
}

export function registerFeishuConnectCommand(parent: Command, io: ProgramIO): void {
  addJsonOption(
    parent
      .command('connect')
      .description(
        'Start the official lark-cli device-authorization flow and return the link the user must approve.'
      )
      .option(
        '--scope <scopes>',
        'comma-separated lark-cli scope tokens to request (e.g. minutes:minutes.basic:read,vc:note:read)'
      )
      .option(
        '--device-code <code>',
        'finish a pending authorization with the device code from a previous connect'
      )
  ).action(async (opts: { deviceCode?: string; scope?: string; json?: boolean }) => {
    await runFeishuConnect(opts, io);
  });
}
