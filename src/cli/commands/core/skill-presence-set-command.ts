// Split out of `core/skill-presence-commands.ts`: the `skill presence:set`
// command — its option shape, the field refusals and the action. It is its
// own module so neither file sits near the repository's 300-line cap.
//
// The write side is fail-closed on the caller id, and the vendor-neutral
// escape hatches (`--caller-id` / `PEAKS_CALLER_ID`) are what let a host
// that is not Claude Code build a lease at all.
import type { Command } from 'commander';
import {
  setSkillPresence,
  isSkillPresenceMode,
  type SkillPresence
} from '../../../services/skills/skill-presence-service.js';
import { resolvePresenceCallerId } from '../../../services/skills/presence-caller-id.js';
import {
  MAX_PRESENCE_GATE_LENGTH,
  normalizePresenceGate
} from '../../../services/skills/presence-gate.js';
import { canonicalizeProjectOption } from './skill-generated-config-notice.js';
import { findProjectRoot } from '../../../services/config/config-safety.js';
import { getSessionId, setSessionMeta } from '../../../services/session/session-manager.js';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../../cli-helpers.js';
import { ensureProjectStatusLine } from './skill-presence-statusline.js';

const PRESENCE_SET_DESCRIPTION =
  'Set the currently active Peaks skill for session-wide visibility. Slice 4.0.8: requires a bound session and a resolved caller id (fail-closed); raw unlink is rejected.';
const PRESENCE_SET_GATE_HELP = 'current gate';
const PRESENCE_SET_PROJECT_HELP = 'project root path (auto-detected from cwd when omitted)';
const PRESENCE_SET_CALLER_ID_HELP =
  'caller id for this invocation (priority: --caller-id flag > PEAKS_CALLER_ID env > active IDE adapter); must match ^[a-zA-Z0-9._-]{1,200}$';

// The `request init` exit code for a caller id that was supplied but does
// not match the D1 regex (EX_DATAERR). 64 is the "nothing usable" code.
const CALLER_ID_INVALID_EXIT_CODE = 65;
const CALLER_ID_UNRESOLVED_EXIT_CODE = 1;

/**
 * The code a FAILED canonical write is reported under. It is the code
 * `peaks workflow init` already uses for the same write (graph + lease +
 * index), so the two commands report one failure one way. A typed
 * `PEAKS_*` code the service already raised (e.g. `PEAKS_GRAPH_LOCK_HELD`)
 * is kept as-is; a raw filesystem error (ENOTDIR, EACCES, ...) is reported
 * as the write failure it is.
 */
const PRESENCE_WRITE_FAILED_CODE = 'PEAKS_GRAPH_WRITE_FAILED';

export type PresenceSetOptions = {
  mode?: string;
  gate?: string;
  project?: string;
  callerId?: string;
  viaPlan?: string;
  viaHandoff?: boolean;
  json?: boolean;
};

function printInvalidMode(io: ProgramIO, options: PresenceSetOptions, name: string): void {
  printResult(
    io,
    fail(
      'skill.presence:set',
      'INVALID_MODE',
      `Invalid mode: ${options.mode} (expected one of: full-auto, assisted, strict, 24h)`,
      { name, mode: options.mode },
      ['Use a valid mode: full-auto, assisted, strict, or 24h']
    ),
    options.json
  );
  process.exitCode = 1;
}

function printInvalidGate(io: ProgramIO, options: PresenceSetOptions, name: string): void {
  printResult(
    io,
    fail(
      'skill.presence:set',
      'INVALID_GATE',
      `Invalid gate: ${options.gate} (expected a non-empty gate value of at most ${MAX_PRESENCE_GATE_LENGTH} characters, without control characters)`,
      { name, gate: options.gate },
      ['Use a short gate value such as `startup`, `qa-validation` or `swarm-fan-out`.']
    ),
    options.json
  );
  process.exitCode = 1;
}

function printSessionNotBound(
  io: ProgramIO,
  options: PresenceSetOptions,
  name: string,
  projectRoot: string
): void {
  printResult(
    io,
    fail(
      'skill.presence:set',
      'PEAKS_SESSION_NOT_BOUND',
      'No canonical peaks session is bound for this project (RD §3 D1).',
      { projectRoot, name },
      ['Run `peaks workspace init --project <p>` first, then re-run `peaks skill presence:set`.']
    ),
    options.json
  );
  process.exitCode = 1;
}

/**
 * The caller-id refusal. `CALLER_ID_INVALID` is a shape mismatch — a value
 * was supplied but does not match the D1 regex. `PEAKS_CALLER_NOT_RESOLVED`
 * means nothing could be resolved at all. Both are fail-closed: no lease is
 * written.
 */
function printCallerFailure(
  io: ProgramIO,
  options: PresenceSetOptions,
  target: { name: string; projectRoot: string },
  failure: { code: 'CALLER_ID_INVALID' | 'PEAKS_CALLER_NOT_RESOLVED'; message: string }
): void {
  const invalid = failure.code === 'CALLER_ID_INVALID';
  printResult(
    io,
    fail(
      'skill.presence:set',
      failure.code,
      invalid ? failure.message : `Could not resolve a callerId: ${failure.message}`,
      target,
      invalid
        ? [
            'Use a caller id matching ^[a-zA-Z0-9._-]{1,200}$ (letters, digits, dot, underscore, hyphen).'
          ]
        : [
            'Pass --caller-id <id>, or set PEAKS_CALLER_ID=<id> in the environment for scripted usage.'
          ]
    ),
    options.json
  );
  process.exitCode = invalid ? CALLER_ID_INVALID_EXIT_CODE : CALLER_ID_UNRESOLVED_EXIT_CODE;
}

/**
 * The mode and the gate are checked BEFORE any write. The gate is persisted
 * with the lease (it is the middle cell of the status header); unknown but
 * well-formed gate values are accepted on purpose — the gate vocabulary is
 * open (see `presence-gate.ts`).
 */
function validateSetFields(io: ProgramIO, options: PresenceSetOptions, name: string): boolean {
  if (options.mode !== undefined && !isSkillPresenceMode(options.mode)) {
    printInvalidMode(io, options, name);
    return false;
  }
  if (options.gate !== undefined) {
    try {
      normalizePresenceGate(options.gate);
    } catch {
      printInvalidGate(io, options, name);
      return false;
    }
  }
  return true;
}

/**
 * Resolve the caller id, or print the refusal and return null. The
 * `--caller-id` flag and `PEAKS_CALLER_ID` are the vendor-neutral escape
 * hatches; the active IDE adapter is the fallback. The priority chain
 * lives in `resolve-caller-id.ts` and is not restated here.
 */
function resolveSetCallerId(
  io: ProgramIO,
  options: PresenceSetOptions,
  target: { name: string; projectRoot: string }
): string | null {
  const resolved = resolvePresenceCallerId({
    projectRoot: target.projectRoot,
    ...(options.callerId !== undefined ? { flagValue: options.callerId } : {})
  });
  if (resolved.ok) return resolved.callerId;
  printCallerFailure(io, options, target, resolved);
  return null;
}

/**
 * The error code a failed canonical write is reported under. A typed
 * `PEAKS_*` code the service already raised is kept, so a graph lock
 * (`PEAKS_GRAPH_LOCK_HELD`) does not read as a generic write failure; a raw
 * filesystem error is reported as the write failure it is.
 */
function presenceWriteFailureCode(error: unknown): string {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('PEAKS_') ? code : PRESENCE_WRITE_FAILED_CODE;
}

/**
 * The canonical write FAILED — the graph the lease names could not be
 * built, or the lease itself could not be written. The command FAILS here:
 * a presence that was not written is not a presence that was set, and
 * reporting success would leave the operator believing the skill is active
 * when no lease exists.
 *
 * This branch is distinct from the two refusals above it: those are
 * "nothing was even attempted" (no session bound, no caller id), this one
 * is "the write was attempted and failed". The codes say which.
 */
function printWriteFailure(
  io: ProgramIO,
  options: PresenceSetOptions,
  target: { name: string; projectRoot: string },
  error: unknown
): void {
  printResult(
    io,
    fail(
      'skill.presence:set',
      presenceWriteFailureCode(error),
      `Could not write the canonical presence lease (graph + lease): ${getErrorMessage(error)}`,
      { name: target.name, projectRoot: target.projectRoot },
      [
        'Check that the session runtime directory is writable, then re-run `peaks skill presence:set`.'
      ]
    ),
    options.json
  );
  process.exitCode = 1;
}

export async function runSkillPresenceSet(
  name: string,
  options: PresenceSetOptions,
  io: ProgramIO
): Promise<void> {
  const projectOption = canonicalizeProjectOption(options.project);
  const projectRoot = projectOption ?? findProjectRoot(process.cwd()) ?? process.cwd();
  if (!validateSetFields(io, options, name)) return;
  // `presence:set` is fail-closed. We refuse any write when (a) no peaks
  // session is bound, or (b) no callerId could be resolved — both BEFORE
  // any filesystem write. The escape hatch for (b) is vendor-neutral:
  // `--caller-id` / PEAKS_CALLER_ID beat the IDE adapter, so a host that
  // is not Claude Code can still build a lease.
  const boundSessionId = getSessionId(projectRoot);
  if (boundSessionId === null) {
    printSessionNotBound(io, options, name, projectRoot);
    return;
  }
  const callerId = resolveSetCallerId(io, options, { name, projectRoot });
  if (callerId === null) return;
  // The canonical write is AWAITED: the command has to know whether the
  // lease (and the graph it names) actually landed BEFORE it reports
  // success. A failure here is reported as a failure.
  let presence: SkillPresence;
  try {
    presence = await setSkillPresence(name, options.mode, options.gate, {
      projectRootOverride: projectOption,
      callerIdOverride: callerId,
      viaPlanPath: options.viaPlan,
      viaHandoff: options.viaHandoff
    });
  } catch (error: unknown) {
    printWriteFailure(io, options, { name, projectRoot }, error);
    return;
  }
  // Session metadata is updated when a session is bound (read-only path:
  // `getSessionId`). We do not auto-spawn a session. The resolved callerId
  // is recorded as the session's outer-session id so a later read can tell
  // the recorded presence belongs to this caller.
  if (boundSessionId !== null) {
    setSessionMeta(projectRoot, boundSessionId, {
      skill: name,
      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.gate ? { gate: options.gate } : {}),
      outerSessionId: callerId
    });
  }
  // A successful presence also makes the status header visible: ensure the
  // PROJECT-scope Peaks status line is installed. This is additive — an
  // install failure or an existing user statusLine only adds a warning, and
  // presence still succeeds. It never writes globally and never forces.
  const statusline = ensureProjectStatusLine(projectRoot);
  printResult(
    io,
    ok('skill.presence:set', { active: true, ...presence }, statusline.warnings),
    options.json
  );
}

export function registerSkillPresenceSetCommand(skill: Command, io: ProgramIO): void {
  addJsonOption(
    skill
      .command('presence:set <name>')
      .description(PRESENCE_SET_DESCRIPTION)
      .option('--mode <mode>', 'execution mode')
      .option('--gate <gate>', PRESENCE_SET_GATE_HELP)
      .option('--caller-id <id>', PRESENCE_SET_CALLER_ID_HELP)
      .option('--via-plan <path>', 'the confirmed plan this handoff came from')
      .option('--via-handoff', 'a planner handoff with no confirmed plan; records no usage')
      .option('--project <path>', PRESENCE_SET_PROJECT_HELP)
  ).action((name: string, options: PresenceSetOptions) => runSkillPresenceSet(name, options, io));
}
