/**
 * `peaks session 24h-mode` — state-only CLI for the 24h mode backbone.
 *
 * orchestrator can introspect, transition, audit retry attempts, and
 * reset the 24h state machine without touching the JSON file
 * directly. The LLM is the decision-maker; the CLI is the muscle
 * (same contract as `peaks session checkpoint`).
 *
 * Sub-actions (all accept --json for machine-readable envelopes):
 *   - `peaks session 24h-mode state`        — read snapshot
 *   - `peaks session 24h-mode transition`   — move to a new state
 *   - `peaks session 24h-mode claim`        — hand the driver to a skill
 *   - `peaks session 24h-mode attempts`     — read attempts map
 *   - `peaks session 24h-mode reset`        — wipe the snapshot
 *
 * peaks-code is the skill that should drive this CLI; we do not
 * add a new top-level verb (peaks-loop is enhancement, not a new
 * CLI surface — see `.peaks/memory/peaks-loop-is-enhancement-not-new-cli.md`).
 */

import type { Command } from 'commander';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';
import {
  HANDOFF_EXIT_CONDITIONS,
  STATES,
  driverConflict,
  emptySnapshot,
  read24hState,
  resolveDriverCaller,
  write24hState
} from '../../services/24h-mode/index.js';
import { registerClaimCommand } from './session-24h-mode-driver.js';
import {
  printDriverConflict,
  printError,
  printJson,
  resolveSessionIdAsync,
  type Session24hParentOptions
} from './session-24h-mode-support.js';
import { run24hTransition, type TransitionOptions } from './session-24h-mode-transition.js';

type ResetOptions = Session24hParentOptions & { skill?: string };

type SubActionOptions = {
  json?: boolean;
};

async function run24hState(
  io: ProgramIO,
  parentOpts: Session24hParentOptions,
  subOpts: SubActionOptions
): Promise<void> {
  const merged = { ...parentOpts, ...subOpts };
  const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
  const sid = await resolveSessionIdAsync(merged);
  if (!sid) {
    printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
    process.exitCode = 1;
    return;
  }
  try {
    const snapshot = read24hState(projectRoot, sid);
    printJson(io, { ok: true, data: snapshot }, merged);
  } catch (error) {
    printError(io, '24H_STATE_READ_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
  }
}

async function run24hAttempts(
  io: ProgramIO,
  parentOpts: Session24hParentOptions,
  subOpts: SubActionOptions
): Promise<void> {
  const merged = { ...parentOpts, ...subOpts };
  const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
  const sid = await resolveSessionIdAsync(merged);
  if (!sid) {
    printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
    process.exitCode = 1;
    return;
  }
  try {
    const snapshot = read24hState(projectRoot, sid);
    printJson(
      io,
      { ok: true, data: { state: snapshot.state, attempts: snapshot.attempts } },
      merged
    );
  } catch (error) {
    printError(io, '24H_STATE_READ_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
  }
}

async function run24hReset(
  io: ProgramIO,
  parentOpts: Session24hParentOptions,
  subOpts: ResetOptions
): Promise<void> {
  const merged: ResetOptions = { ...parentOpts, ...subOpts };
  const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
  const sid = await resolveSessionIdAsync(merged);
  if (!sid) {
    printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
    process.exitCode = 1;
    return;
  }
  try {
    const current = read24hState(projectRoot, sid);
    const caller = await resolveDriverCaller(merged.skill, projectRoot);
    const conflict = driverConflict(current, caller);
    if (conflict !== null) {
      printDriverConflict(io, conflict, merged);
      process.exitCode = 1;
      return;
    }
    const fresh = emptySnapshot();
    const result = write24hState(projectRoot, sid, fresh);
    printJson(io, { ok: true, data: { ...fresh, path: result.path } }, merged);
  } catch (error) {
    printError(io, '24H_STATE_WRITE_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
  }
}

export function registerSession24hModeCommand(session: Command, io: ProgramIO): void {
  const cmd = session
    .command('24h-mode')
    .description(
      '24h mode state machine (rid-020a). Sub-actions: state, transition, claim, attempts, reset. ' +
        'persists to .peaks/_runtime/<sessionId>/24h-state.json.'
    )
    .option('--json', 'emit machine-readable JSON envelope')
    .option('--project <path>', 'project root (defaults to current directory)', process.cwd())
    .option('--session-id <sessionId>', 'explicit session id (defaults to canonical binding)');

  // sub-action: state (read snapshot)
  cmd
    .command('state')
    .description('Read the current 24h mode state snapshot')
    .action(async (subOpts: SubActionOptions) =>
      run24hState(io, cmd.opts<Session24hParentOptions>(), subOpts)
    );

  // sub-action: transition (move to a new state)
  cmd
    .command('transition')
    .description('Move the state machine to a new state')
    .requiredOption('--state <state>', `target state (one of: ${STATES.join(', ')})`)
    .option('--reason <text>', 'human-readable reason for the transition')
    .option(
      '--exit-condition <condition>',
      `HANDOFF exit condition (one of: ${HANDOFF_EXIT_CONDITIONS.join(', ')})`
    )
    .option('--active-slices <list>', 'comma-separated active slice ids (e.g. "rid-020a,rid-020b")')
    .option('--skill <name>', 'skill making the change (defaults to the active presence skill)')
    .action(async (subOpts: TransitionOptions) =>
      run24hTransition(io, cmd.opts<Session24hParentOptions>(), subOpts)
    );

  // sub-action: claim (hand the driver to a skill)
  registerClaimCommand(cmd, io);

  // sub-action: attempts (read attempts map)
  cmd
    .command('attempts')
    .description('Read the B3 attempts map (per-key retry counts)')
    .action(async (subOpts: SubActionOptions) =>
      run24hAttempts(io, cmd.opts<Session24hParentOptions>(), subOpts)
    );

  // sub-action: reset (wipe the snapshot)
  cmd
    .command('reset')
    .description('Reset the 24h state snapshot to IDLE (fresh start)')
    .option('--skill <name>', 'skill making the change (defaults to the active presence skill)')
    .action(async (subOpts: ResetOptions) =>
      run24hReset(io, cmd.opts<Session24hParentOptions>(), subOpts)
    );
}

export const SESSION_24H_MODE_CONSTANTS = {
  STATES,
  HANDOFF_EXIT_CONDITIONS
} as const;
