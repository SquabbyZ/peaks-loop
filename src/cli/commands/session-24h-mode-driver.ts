/**
 * Driver ownership for the shared 24h state: the `claim` sub-action. The
 * ownership guard itself lives in the 24h-mode service, so the session CLI and
 * `peaks code run --24h` apply one rule.
 */

import type { Command } from 'commander';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import {
  DRIVER_INVALID_CODE,
  claimDriver,
  read24hState,
  write24hState,
  type State24hSnapshot
} from '../../services/24h-mode/index.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';
import {
  printDriverConflict,
  printError,
  printJson,
  resolveSessionIdAsync,
  type Session24hParentOptions
} from './session-24h-mode-support.js';

export type ClaimOptions = Session24hParentOptions & {
  skill?: string;
  takeOver?: boolean;
};

function emitClaimSuccess(
  io: ProgramIO,
  options: ClaimOptions,
  result: { snapshot: State24hSnapshot; tookOver: boolean; path: string | undefined }
): void {
  printJson(
    io,
    {
      ok: true,
      command: 'session.24h-mode.claim',
      data: {
        ...result.snapshot,
        ...(result.path !== undefined ? { path: result.path } : {}),
        tookOver: result.tookOver,
        changed: result.path !== undefined
      }
    },
    options
  );
}

async function runClaim(cmd: Command, io: ProgramIO, subOpts: ClaimOptions): Promise<void> {
  const parentOpts = cmd.opts<Session24hParentOptions>();
  const merged: ClaimOptions = { ...parentOpts, ...subOpts };
  const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
  const sid = await resolveSessionIdAsync(merged);
  if (!sid) {
    printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
    process.exitCode = 1;
    return;
  }
  const skill = typeof merged.skill === 'string' ? merged.skill.trim() : '';
  if (skill.length === 0) {
    printError(io, DRIVER_INVALID_CODE, '--skill must be a non-empty skill name', merged);
    process.exitCode = 1;
    return;
  }
  let current: State24hSnapshot;
  try {
    current = read24hState(projectRoot, sid);
  } catch (error) {
    printError(io, '24H_STATE_READ_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
    return;
  }
  try {
    const result = claimDriver({ snapshot: current, skill, takeOver: merged.takeOver === true });
    if (result.kind === 'conflict') {
      printDriverConflict(io, result.conflict, merged);
      process.exitCode = 1;
      return;
    }
    // An unchanged claim writes nothing: the driver and its timestamp are the
    // only fields a claim owns, and neither moved.
    const path =
      result.snapshot !== current
        ? write24hState(projectRoot, sid, result.snapshot).path
        : undefined;
    emitClaimSuccess(io, merged, { snapshot: result.snapshot, tookOver: result.tookOver, path });
  } catch (error) {
    printError(io, '24H_STATE_WRITE_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
  }
}

export function registerClaimCommand(cmd: Command, io: ProgramIO): void {
  cmd
    .command('claim')
    .description('Claim the driver of the shared 24h state; changes only the driver')
    .requiredOption('--skill <name>', 'skill claiming the driver')
    .option('--take-over', 'take the driver from the skill that currently owns it')
    .action((subOpts: ClaimOptions) => runClaim(cmd, io, subOpts));
}
