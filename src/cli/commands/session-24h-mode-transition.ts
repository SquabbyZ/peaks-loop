// Transition action for `peaks session 24h-mode`.

import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';
import {
  HANDOFF_EXIT_CONDITIONS,
  STATES,
  driverConflict,
  isHandoffExitCondition,
  isState,
  read24hState,
  recordCallerOnEnter,
  resolveDriverCaller,
  write24hState,
  type State
} from '../../services/24h-mode/index.js';
import {
  applyAutoEngagePresenceMode,
  presenceModeAdvisory
} from '../../services/24h-mode/auto-engage.js';
import {
  printDriverConflict,
  printError,
  printJson,
  resolveSessionIdAsync,
  type Session24hParentOptions
} from './session-24h-mode-support.js';

export type TransitionOptions = Session24hParentOptions & {
  state?: string;
  reason?: string;
  exitCondition?: string;
  activeSlices?: string;
  skill?: string;
};

type Session24hSnapshot = ReturnType<typeof read24hState>;
type Session24hCaller = Awaited<ReturnType<typeof resolveDriverCaller>>;

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,\r\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function resolve24hTransitionTarget(io: ProgramIO, merged: TransitionOptions): State | null {
  if (!merged.state || !isState(merged.state)) {
    printError(
      io,
      'INVALID_STATE',
      `--state must be one of ${STATES.join(', ')} (got ${JSON.stringify(merged.state)})`,
      merged
    );
    process.exitCode = 1;
    return null;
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
    return null;
  }
  if (target === 'HANDOFF' && !merged.exitCondition) {
    printError(
      io,
      'HANDOFF_REQUIRES_EXIT_CONDITION',
      'transitioning to HANDOFF requires --exit-condition',
      merged
    );
    process.exitCode = 1;
    return null;
  }
  return target;
}

function buildTransitionSnapshot(
  current: Session24hSnapshot,
  transition: {
    target: State;
    caller: Session24hCaller;
    now: string;
    merged: TransitionOptions;
  }
): Session24hSnapshot {
  const { target, caller, now, merged } = transition;
  const sliceList = splitList(merged.activeSlices);
  const owner = recordCallerOnEnter({ snapshot: current, target, caller, now });
  return {
    ...current,
    state: target,
    enteredAt: now,
    enteredFrom: current.state,
    activeSlices: sliceList.length > 0 ? sliceList : current.activeSlices,
    exitCondition: target === 'HANDOFF' ? (merged.exitCondition ?? null) : current.exitCondition,
    ...owner
  };
}

function resolvePresenceAdvisory(
  target: State,
  projectRoot: string,
  sid: string
): {
  presenceMode: ReturnType<typeof applyAutoEngagePresenceMode> | null;
  advisory: ReturnType<typeof presenceModeAdvisory>;
} {
  const presenceMode =
    target === '24H_ACTIVE' ? applyAutoEngagePresenceMode({ projectRoot, sessionId: sid }) : null;
  const advisory =
    presenceMode === null ? { warnings: [], nextActions: [] } : presenceModeAdvisory(presenceMode);
  return { presenceMode, advisory };
}

async function perform24hTransition(
  io: ProgramIO,
  input: { projectRoot: string; sid: string; target: State; merged: TransitionOptions }
): Promise<void> {
  const { projectRoot, sid, target, merged } = input;
  const current = read24hState(projectRoot, sid);
  const caller = await resolveDriverCaller(merged.skill, projectRoot);
  const conflict = driverConflict(current, caller);
  if (conflict !== null) {
    printDriverConflict(io, conflict, merged);
    process.exitCode = 1;
    return;
  }
  const now = new Date().toISOString();
  const next = buildTransitionSnapshot(current, { target, caller, now, merged });
  const result = write24hState(projectRoot, sid, next);
  const { presenceMode, advisory } = resolvePresenceAdvisory(target, projectRoot, sid);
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
}

export async function run24hTransition(
  io: ProgramIO,
  parentOpts: Session24hParentOptions,
  subOpts: TransitionOptions
): Promise<void> {
  const merged: TransitionOptions = { ...parentOpts, ...subOpts };
  const projectRoot = resolveCanonicalProjectRoot(merged.project ?? process.cwd());
  const sid = await resolveSessionIdAsync(merged);
  if (!sid) {
    printError(io, 'NO_ACTIVE_SESSION', 'no --session-id and no canonical binding', merged);
    process.exitCode = 1;
    return;
  }
  const target = resolve24hTransitionTarget(io, merged);
  if (target === null) return;
  try {
    await perform24hTransition(io, { projectRoot, sid, target, merged });
  } catch (error) {
    printError(io, '24H_STATE_WRITE_FAILED', getErrorMessage(error), merged);
    process.exitCode = 1;
  }
}
