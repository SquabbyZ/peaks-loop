import { findPeaksWorkspaceRoot, findProjectRoot } from '../config/config-safety.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import { collectPresenceLeaseCandidates } from './presence-lease-resolver.js';
import { selectInFlightPresenceLeaseForCaller } from './presence-lease-selection.js';
import {
  read24hOverlay,
  readActiveLeaf,
  readCompactState,
  resolveCallerId,
  resolveCwdFromStdin,
  type StatusLineActiveLeaf,
  type StatusLineModel,
  type StatusLinePresence,
  type StatusLineState,
  type StatusLineStdin,
  type TwentyFourHourOverlay
} from './skill-statusline-model.js';

export type {
  StatusLineActiveLeaf,
  StatusLineModel,
  StatusLinePresence,
  StatusLineState,
  StatusLineStdin,
  TwentyFourHourOverlay
} from './skill-statusline-model.js';
export { parseStatusLineStdin, read24hOverlay } from './skill-statusline-model.js';

/**
 * Out-of-band Peaks skill status renderer for the Claude Code statusLine.
 *
 * Claude Code invokes the configured statusLine command on every turn and pipes
 * a JSON session payload on stdin. This renderer reads the canonical
 * sid-scoped lease projection
 * (`.peaks/_runtime/<sid>/leases/presence-<caller>-<workflow>.json` +
 * the per-caller index under `presence-index/<caller>.json`) and prints a
 * single line that Claude Code paints at the bottom of the terminal. Because
 * it is rendered by the harness — not emitted as LLM tokens — the signal
 * cannot be forgotten by the model, cannot be confused with normal output,
 * and survives context compaction.
 *
 * This module is intentionally READ-ONLY. Unlike getSkillPresence in
 * skill-presence-service.ts, it never deletes or rewrites the presence
 * lease: the statusLine runs on every turn and must have zero side effects.
 *
 * The canonical lease projection is the only source — there is no fallback
 * to the removed project-level `.peaks/_runtime/active-skill.json` (or its
 * legacy `.peaks/.active-skill.json`). When `callerId === null` (non-IDE
 * caller), the read picks the most recent in-flight lease across all
 * callers; this is the documented back-compat path.
 */

import { normalizeSkillPresenceMode } from './skill-presence-service.js';

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

/**
 * Read the presence lease without side effects, using the same cross-session
 * candidate set as `peaks skill presence --json`. A live lease in another
 * session tree is still the active presence — reading only the bound tree is
 * what rendered `empty` and left the code gate unable to place the caller.
 * The status line keeps its own age window (it renders stale separately), so
 * selection is in-flight rather than heartbeat-filtered.
 */
function readPresenceReadOnly(
  projectRoot: string,
  callerId: string | null,
  boundSessionId: string | null
): { presence: StatusLinePresence | null; invalid: boolean; sessionId: string | null } {
  let candidates: ReturnType<typeof collectPresenceLeaseCandidates>;
  try {
    candidates = collectPresenceLeaseCandidates(projectRoot, boundSessionId);
  } catch {
    return { presence: null, invalid: true, sessionId: null };
  }
  const selection = selectInFlightPresenceLeaseForCaller(candidates, callerId);
  if (selection === null) return { presence: null, invalid: false, sessionId: null };
  const latestMode = normalizeSkillPresenceMode(
    (selection.lease as { mode?: string | undefined }).mode
  );
  return {
    presence: {
      skill: selection.lease.skill,
      ...(latestMode !== undefined ? { mode: latestMode } : {}),
      setAt: selection.lease.startedAt
    },
    invalid: false,
    sessionId: selection.sessionId
  };
}

function buildEmptyModel(
  state: StatusLineState,
  projectRoot: string | null,
  compact: StatusLineModel['compact'],
  sessionId: string | null
): StatusLineModel {
  return {
    state,
    projectRoot,
    presence: null,
    ageMs: null,
    compact,
    activeLeaf: null,
    sessionId,
    twentyFourHourState: null
  };
}

// session id once, up front, so the renderer can read it from the model
// without re-running `getSessionIdCanonical`. `null` when the project root is
// unbound OR when no `.peaks/_runtime/<sid>/` session exists.
function resolveSessionId(projectRoot: string | null, callerId: string | null): string | null {
  let sessionId: string | null = null;
  if (projectRoot !== null) {
    try {
      sessionId = getSessionIdCanonical(projectRoot, callerId);
    } catch {
      sessionId = null;
    }
  }
  return sessionId;
}

// Session binding: when the presence was stamped with a Claude session id and
// the live session (from stdin) is a different one, the recorded skill belongs
// to a previous session — render idle instead of a stale "active" skill. When
// either id is absent (legacy presence, or harness that omits session_id) we
// fall back to the time-based behavior below for backward compatibility.
function isOuterSessionMismatch(
  presence: StatusLinePresence,
  stdin: StatusLineStdin | null
): boolean {
  const liveSessionId =
    typeof stdin?.session_id === 'string' && stdin.session_id.length > 0 ? stdin.session_id : null;
  return Boolean(
    presence.claudeSessionId && liveSessionId && presence.claudeSessionId !== liveSessionId
  );
}

function resolvePresenceAge(
  presence: StatusLinePresence,
  nowMs: number
): { ageMs: number | null; state: StatusLineState } {
  const setAtMs = presence.setAt ? Date.parse(presence.setAt) : Number.NaN;
  const ageMs = Number.isNaN(setAtMs) ? null : nowMs - setAtMs;
  const state: StatusLineState = ageMs !== null && ageMs > STALE_THRESHOLD_MS ? 'stale' : 'active';
  return { ageMs, state };
}

// Active leaf resolution: read-only query against the per-session
// active-dispatches index. Filter to in-flight entries; pick the most recent
// by createdAt. The renderer uses this to surface the in-flight bee skill
// (e.g. `peaks-rd`) alongside the orchestrator (e.g. `peaks-code`).
function resolveActiveLeaf(
  projectRoot: string,
  sessionId: string | null,
  nowMs: number
): StatusLineActiveLeaf | null {
  let activeLeaf: StatusLineActiveLeaf | null = null;
  try {
    activeLeaf = readActiveLeaf(projectRoot, sessionId, { now: () => new Date(nowMs) });
  } catch {
    activeLeaf = null;
  }
  return activeLeaf;
}

// overlay snapshot ONLY when state === 'active'. Stale / idle /
// invalid-presence / idle-via-outer-mismatch never carry the suffix. A state
// file can already exist at IDLE (e.g. after a reset), so its existence is not
// an engaged 24h run: only a non-IDLE state renders the suffix.
function resolveOverlay(
  projectRoot: string,
  sessionId: string | null,
  state: StatusLineState
): TwentyFourHourOverlay | null {
  if (state !== 'active') return null;
  const overlay = read24hOverlay(projectRoot, sessionId ?? '');
  return overlay !== null && overlay.state !== 'IDLE' ? overlay : null;
}

/**
 * The project root for the status line: a peaks workspace marker wins over a
 * nested git repository, and `workspace.project_dir` is tried as a second
 * candidate when the current directory resolves to no peaks workspace.
 */
function resolveStatusLineProjectRoot(stdin: StatusLineStdin | null): string | null {
  const cwd = resolveCwdFromStdin(stdin);
  const projectDir = stdin?.workspace?.project_dir;
  const candidates = [
    ...(typeof projectDir === 'string' && projectDir.length > 0 ? [projectDir] : []),
    cwd
  ];
  for (const candidate of candidates) {
    const workspaceRoot = findPeaksWorkspaceRoot(candidate);
    if (workspaceRoot !== null) return workspaceRoot;
  }
  return findProjectRoot(cwd);
}

export function buildStatusLineModel(
  stdin: StatusLineStdin | null,
  nowMs: number
): StatusLineModel {
  const projectRoot = resolveStatusLineProjectRoot(stdin);

  // Compact state is computed independently of presence — the read is read-only
  // and reads `.peaks/_runtime/<sid>/compact-lifecycle.json` (or its legacy
  // fallbacks). It replaces the active skill content when kind != 'none'.
  const compact = readCompactState(projectRoot, nowMs);

  if (projectRoot === null) return buildEmptyModel('idle', null, compact, null);

  // callerId resolves the read-side isolation; back-compat is `null`.
  const callerId = resolveCallerId(stdin);
  const boundSessionId = resolveSessionId(projectRoot, callerId);
  const {
    presence,
    invalid,
    sessionId: leaseSessionId
  } = readPresenceReadOnly(projectRoot, callerId, boundSessionId);
  const sessionId = leaseSessionId ?? boundSessionId;
  if (invalid) return buildEmptyModel('invalid-presence', projectRoot, compact, sessionId);
  if (presence === null) return buildEmptyModel('idle', projectRoot, compact, sessionId);
  if (isOuterSessionMismatch(presence, stdin)) {
    return buildEmptyModel('idle', projectRoot, compact, sessionId);
  }

  const { ageMs, state } = resolvePresenceAge(presence, nowMs);
  const activeLeaf = resolveActiveLeaf(projectRoot, sessionId, nowMs);
  const twentyFourHourState = resolveOverlay(projectRoot, sessionId, state);

  return {
    state,
    projectRoot,
    presence,
    ageMs,
    compact,
    activeLeaf,
    sessionId,
    twentyFourHourState
  };
}
