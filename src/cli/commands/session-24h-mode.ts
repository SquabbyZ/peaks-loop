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
  isHandoffExitCondition,
  isState,
  read24hState,
  recordCallerOnEnter,
  resolveDriverCaller,
  write24hState
} from '../../services/24h-mode/index.js';
import {
  applyAutoEngagePresenceMode,
  presenceModeAdvisory
} from '../../services/24h-mode/auto-engage.js';
import { registerClaimCommand } from './session-24h-mode-driver.js';
import {
  printDriverConflict,
  printError,
  printJson,
  resolveSessionIdAsync,
  type Session24hParentOptions
} from './session-24h-mode-support.js';

type TransitionOptions = Session24hParentOptions & {
  state?: string;
  reason?: string;
  exitCondition?: string;
  activeSlices?: string;
  skill?: string;
};

type ResetOptions = Session24hParentOptions & { skill?: string };

type SubActionOptions = {
  json?: boolean;
};

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,\r\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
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
    .action(async (subOpts: SubActionOptions) => {
      const parentOpts = cmd.opts<Session24hParentOptions>();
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
    });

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
    .action(async (subOpts: TransitionOptions) => {
      const parentOpts = cmd.opts<Session24hParentOptions>();
      const merged: TransitionOptions = { ...parentOpts, ...subOpts };
      const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
      const sid = await resolveSessionIdAsync(merged);
      if (!sid) {
        printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
        process.exitCode = 1;
        return;
      }
      if (!merged.state || !isState(merged.state)) {
        printError(
          io,
          'INVALID_STATE',
          `--state must be one of ${STATES.join(', ')} (got ${JSON.stringify(merged.state)})`,
          merged
        );
        process.exitCode = 1;
        return;
      }
      const target = merged.state;
      if (merged.exitCondition !== undefined && !isHandoffExitCondition(merged.exitCondition)) {
        printError(
          io,
          'INVALID_EXIT_CONDITION',
          `--exit-condition must be one of ${HANDOFF_EXIT_CONDITIONS.join(', ')}`,
          merged
        );
        process.exitCode = 1;
        return;
      }
      if (target === 'HANDOFF' && !merged.exitCondition) {
        printError(
          io,
          'HANDOFF_REQUIRES_EXIT_CONDITION',
          'transitioning to HANDOFF requires --exit-condition',
          merged
        );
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
        const now = new Date().toISOString();
        const sliceList = splitList(merged.activeSlices);
        const owner = recordCallerOnEnter({ snapshot: current, target, caller, now });
        const next = {
          ...current,
          state: target,
          enteredAt: now,
          enteredFrom: current.state,
          activeSlices: sliceList.length > 0 ? sliceList : current.activeSlices,
          exitCondition:
            target === 'HANDOFF' ? (merged.exitCondition ?? null) : current.exitCondition,
          ...owner
        };
        const result = write24hState(projectRoot, sid, next);
        // is an auto-engage of the `24h` mode. Stamp it onto the presence
        // lease; every other target state leaves the mode untouched (the
        // guard in `applyAutoEngagePresenceMode` refuses non-24h modes).
        const presenceMode =
          target === '24H_ACTIVE'
            ? applyAutoEngagePresenceMode({ projectRoot, sessionId: sid })
            : null;
        // Slice H3 (rid=h3-24h-threshold-not-wired): a failed stamp used
        // to live only in `data.presenceMode`, where nothing read it.
        // Surface it at the envelope level so the caller cannot report a
        // 24h threshold shift that the mode layer never recorded.
        const advisory =
          presenceMode === null
            ? { warnings: [], nextActions: [] }
            : presenceModeAdvisory(presenceMode);
        printJson(
          io,
          {
            ok: true,
            command: 'session.24h-mode.transition',
            data: { ...next, path: result.path, presenceMode },
            warnings: [...advisory.warnings],
            nextActions: [...advisory.nextActions]
          },
          merged
        );
      } catch (error) {
        printError(io, '24H_STATE_WRITE_FAILED', getErrorMessage(error), merged);
        process.exitCode = 1;
      }
    });

  // sub-action: claim (hand the driver to a skill)
  registerClaimCommand(cmd, io);

  // sub-action: attempts (read attempts map)
  cmd
    .command('attempts')
    .description('Read the B3 attempts map (per-key retry counts)')
    .action(async (subOpts: SubActionOptions) => {
      const parentOpts = cmd.opts<Session24hParentOptions>();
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
    });

  // sub-action: reset (wipe the snapshot)
  cmd
    .command('reset')
    .description('Reset the 24h state snapshot to IDLE (fresh start)')
    .option('--skill <name>', 'skill making the change (defaults to the active presence skill)')
    .action(async (subOpts: ResetOptions) => {
      const parentOpts = cmd.opts<Session24hParentOptions>();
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
    });
}

export const SESSION_24H_MODE_CONSTANTS = {
  STATES,
  HANDOFF_EXIT_CONDITIONS
} as const;
