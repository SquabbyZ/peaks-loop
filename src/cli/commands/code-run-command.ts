import type { Command } from 'commander';
import { resolveCanonicalProjectRoot } from '../../services/config/config-service.js';
import {
  driverConflict,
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
import { getErrorMessage, type ProgramIO } from '../cli-helpers.js';

export type CodeRun24hOptions = {
  json?: boolean;
  '24h'?: boolean;
  project?: string;
  sessionId?: string;
  tier?: string;
  trigger?: string;
};

function emit(io: ProgramIO, payload: unknown, json: boolean | undefined): void {
  io.stdout((json === true ? JSON.stringify(payload) : JSON.stringify(payload, null, 2)) + '\n');
}

async function sessionId(options: CodeRun24hOptions, projectRoot: string): Promise<string | null> {
  if (options.sessionId) return options.sessionId;
  const { getSessionIdCanonical } = await import('../../services/session/session-manager.js');
  return getSessionIdCanonical(projectRoot);
}

/** Registers `peaks code run`, the thin 24h-mode bridge for peaks-code. */
export function registerCodeRunCommand(code: Command, io: ProgramIO): void {
  code
    .command('run')
    .description('Run a code change; --24h enables the 24h orchestration bridge')
    .argument('[change-id]', 'change id or natural-language work reference')
    .option('--24h', 'enable 24h mode')
    .option('--tier <tier>', 'routing tier (T1, T2, T3, or T4)')
    .option('--trigger <trigger>', 'auto-engage trigger (T3 or T4)')
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--session-id <sessionId>', 'explicit session id')
    .option('--json', 'emit machine-readable JSON')
    .action((changeId: string | undefined, options: CodeRun24hOptions) =>
      runCodeRun24h(io, changeId, options)
    );
}

async function runCodeRun24h(
  io: ProgramIO,
  changeId: string | undefined,
  options: CodeRun24hOptions
): Promise<void> {
  if (options['24h' as keyof CodeRun24hOptions] !== true) {
    emit(
      io,
      {
        ok: false,
        code: 'CODE_RUN_24H_REQUIRED',
        message: 'code run requires --24h for this integration surface'
      },
      options.json
    );
    process.exitCode = 1;
    return;
  }
  const projectRoot = resolveCanonicalProjectRoot(options.project ?? process.cwd());
  const sid = await sessionId(options, projectRoot);
  if (!sid) {
    emit(
      io,
      {
        ok: false,
        code: 'NO_ACTIVE_SESSION',
        message: 'no --session-id and no canonical binding'
      },
      options.json
    );
    process.exitCode = 1;
    return;
  }
  const autoEngage =
    options.tier === 'T3' ||
    options.tier === 'T4' ||
    options.trigger === 'T3' ||
    options.trigger === 'T4';
  try {
    const current = read24hState(projectRoot, sid);
    if (!autoEngage) {
      emitRequestedMode(io, options, { changeId, current, sid });
      return;
    }
    await activateAutoEngage(io, options, { changeId, current, sid, projectRoot });
  } catch (error) {
    handleCodeRunFailure(io, options, sid, error);
  }
}

function handleCodeRunFailure(
  io: ProgramIO,
  options: CodeRun24hOptions,
  sid: string,
  error: unknown
): void {
  emit(
    io,
    {
      ok: false,
      code: 'CODE_RUN_24H_FAILED',
      message: getErrorMessage(error),
      sessionId: sid
    },
    options.json
  );
  process.exitCode = 1;
}

type RequestedModeState = {
  changeId: string | undefined;
  current: ReturnType<typeof read24hState>;
  sid: string;
};

function emitRequestedMode(
  io: ProgramIO,
  options: CodeRun24hOptions,
  state: RequestedModeState
): void {
  const { changeId, current, sid } = state;
  emit(
    io,
    {
      ok: true,
      data: {
        changeId: changeId ?? null,
        mode: '24H_REQUESTED',
        state: current.state,
        brainstorming: 'reference-only',
        sessionId: sid
      },
      next: 'Use the brainstorming reference-only bridge, then let peaks-code continue the normal runbook.'
    },
    options.json
  );
}

async function activateAutoEngage(
  io: ProgramIO,
  options: CodeRun24hOptions,
  state: RequestedModeState & { projectRoot: string }
): Promise<void> {
  const { changeId, current, sid, projectRoot } = state;
  const nextState: State = '24H_ACTIVE';
  // The same ownership guard the session CLI applies: a run already
  // driven by another skill is not moved by this bridge, and a caller
  // that enters from IDLE becomes the driver.
  const caller = await resolveDriverCaller(undefined, projectRoot);
  const conflict = driverConflict(current, caller);
  if (conflict !== null) {
    emit(
      io,
      {
        ok: false,
        code: conflict.code,
        error: conflict.message,
        nextActions: [conflict.nextAction],
        sessionId: sid
      },
      options.json
    );
    process.exitCode = 1;
    return;
  }
  const now = new Date().toISOString();
  const owner = recordCallerOnEnter({ snapshot: current, target: nextState, caller, now });
  const next = write24hState(projectRoot, sid, {
    ...current,
    state: nextState,
    enteredAt: now,
    enteredFrom: current.state,
    exitCondition: null,
    ...owner
  });
  // ONLY path allowed to set a mode without a user pick, and `24h` is
  // the only mode it may set. Stamp it onto the in-flight presence
  // lease so the mode gate / statusline / `peaks code mode status`
  // see the same autonomy level the 24h state machine is running.
  const presenceMode = applyAutoEngagePresenceMode({ projectRoot, sessionId: sid });
  // Slice H3 (rid=h3-24h-threshold-not-wired): surface a failed
  // stamp at the envelope level instead of leaving it unread in
  // `data.presenceMode`.
  const advisory = presenceModeAdvisory(presenceMode);
  emit(
    io,
    buildActivePayload(options, { changeId, sid, next, presenceMode, advisory }),
    options.json
  );
}

type ActivePayloadState = {
  changeId: string | undefined;
  sid: string;
  next: ReturnType<typeof write24hState>;
  presenceMode: ReturnType<typeof applyAutoEngagePresenceMode>;
  advisory: ReturnType<typeof presenceModeAdvisory>;
};

function buildActivePayload(options: CodeRun24hOptions, state: ActivePayloadState): unknown {
  const { changeId, sid, next, presenceMode, advisory } = state;
  return {
    ok: true,
    data: {
      changeId: changeId ?? null,
      mode: '24H_ACTIVE',
      state: '24H_ACTIVE',
      autoEngaged: true,
      trigger: options.trigger ?? options.tier,
      sessionId: sid,
      path: next.path,
      presenceMode
    },
    warnings: [...advisory.warnings],
    nextActions: [...advisory.nextActions],
    next: 'Continue the existing 24H_ACTIVE flow; no brainstorming gate is required for T3/T4.'
  };
}
