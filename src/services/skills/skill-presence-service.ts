/**
 * Skill presence — the 4.0.8 compat surface kept for legacy consumers
 * (`getSkillPresence` / `setSkillPresence` / `checkStalePresence` / …).
 *
 * The canonical write path is the sid-scoped lease owned by
 * `skill-presence-write.ts`; the read path projects the lease back into the
 * legacy `SkillPresence` shape. Supporting types and helpers live in
 * `skill-presence-model.ts`, `skill-presence-session.ts`,
 * `skill-presence-read.ts`, `skill-presence-staleness.ts`, and
 * `skill-presence-clearing.ts`.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { ensureMemoryBootstrap } from '../memory/project-memory-service.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { normalizePresenceGate } from './presence-gate.js';
import { resolveProjectRoot } from './presence-lease-resolver.js';
import { writeCanonicalPresenceLease } from './skill-presence-write.js';
import { clearSkillPresence } from './skill-presence-clearing.js';
import { normalizeSkillPresenceMode, type SkillPresence } from './skill-presence-model.js';
import { readSkillPresenceFromLease, getPreviousOuterSessionId } from './skill-presence-read.js';
import {
  getBoundOuterSessionId,
  getCurrentOuterSessionId,
  getCurrentSessionId
} from './skill-presence-session.js';

// Re-exported so every existing importer keeps its path.
export {
  LEGACY_SKILL_PRESENCE_MODE_ALIASES,
  VALID_SKILL_PRESENCE_MODES,
  isSkillPresenceMode,
  normalizeSkillPresenceMode
} from './skill-presence-model.js';
export type { SkillPresence, SkillPresenceMode } from './skill-presence-model.js';
export { getCurrentSessionId } from './skill-presence-session.js';
export { clearSkillPresence } from './skill-presence-clearing.js';
export { checkStalePresence } from './skill-presence-staleness.js';
export type { StaleReason, StalenessCheck } from './skill-presence-staleness.js';

/**
 * The optional inputs of `setSkillPresence`. They travel as ONE object so the
 * function stays inside the repository's 4-parameter cap: the caller id override
 * is the escape hatch a non-Claude-Code host uses, and the project root override
 * is what the CLI passes so the read and the write agree on which project they
 * are talking about.
 */
export interface SetSkillPresenceOptions {
  readonly projectRootOverride?: string | undefined;
  readonly callerIdOverride?: string | undefined;
  /** The confirmed plan a planner handoff passes, when the write is that handoff. */
  readonly viaPlanPath?: string | undefined;
  /** A planner handoff with no confirmed plan: it records no usage event. */
  readonly viaHandoff?: boolean | undefined;
}

/**
 * Compute the per-caller active-skill file path. Inlined here rather than
 * imported from `caller-binding-service.ts`, which reads this service; the
 * inverse import would deadlock.
 */
function getActiveSkillFileForCallerPath(
  projectRoot: string,
  peakSessionId: string,
  callerId: string
): string {
  return join(getSessionDir(projectRoot, peakSessionId), `active-skill-${callerId}.json`);
}

/**
 * Write the legacy per-caller marker
 * `.peaks/_runtime/<peakSid>/active-skill-<callerId>.json`. This path was
 * superseded by the sid-scoped lease; it stays for the audit enforcer, which
 * still reads those files.
 */
export function setSkillPresenceForCaller(
  projectRootOverride: string,
  callerId: string,
  peakSessionId: string,
  skill: string,
  mode?: string,
  gate?: string
): SkillPresence {
  const validatedMode = normalizeSkillPresenceMode(mode);
  const now = new Date().toISOString();
  const presence: SkillPresence = {
    skill,
    ...(validatedMode ? { mode: validatedMode } : {}),
    ...(gate ? { gate } : {}),
    ...(peakSessionId ? { sessionId: peakSessionId } : {}),
    ...(callerId ? { outerSessionId: callerId } : {}),
    setAt: now,
    lastHeartbeat: now
  };
  const presencePath = getActiveSkillFileForCallerPath(
    resolveProjectRoot(projectRootOverride),
    peakSessionId,
    callerId
  );
  const presenceDir = dirname(presencePath);
  if (!existsSync(presenceDir)) {
    mkdirSync(presenceDir, { recursive: true });
  }
  writeFileSync(presencePath, JSON.stringify(presence, null, 2), 'utf8');

  // Skill-activation side effect: bring the memory store into existence for
  // fresh projects. Same fail-open contract as the legacy path.
  ensureMemoryBootstrap(resolveProjectRoot(projectRootOverride));
  return presence;
}

/**
 * Record the informational outer-session mismatch on the presence envelope.
 *
 * The field is INFORMATIONAL — it tells the statusline and any log /
 * observability consumer that an outer-session swap was observed on the previous
 * heartbeat. It does NOT rotate anything: the actual binding rotation is the
 * session layer's business, and by the time the skill is invoked the rotation has
 * already happened.
 *
 * The bound session's own recorded outer id is the second signal: when it
 * matches the id about to be stamped, the swap is a re-connect of the SAME outer
 * session and no mismatch is recorded.
 */
function markOuterSessionMismatch(
  presence: SkillPresence,
  sessionId: string | null,
  outerSessionId: string | undefined,
  projectRootOverride: string | undefined
): void {
  if (outerSessionId === undefined) return;
  const previousOuterSessionId = getPreviousOuterSessionId(projectRootOverride);
  const boundOuterSessionId = getBoundOuterSessionId(projectRootOverride);
  const outerChanged = previousOuterSessionId !== outerSessionId;
  const boundOuterMatches = boundOuterSessionId === outerSessionId;
  const hasOuterSignal = previousOuterSessionId !== undefined || boundOuterSessionId !== undefined;
  if (!hasOuterSignal || !outerChanged || boundOuterMatches || sessionId === null) return;
  presence.outerSessionMismatch = {
    ...(previousOuterSessionId !== undefined ? { previous: previousOuterSessionId } : {}),
    current: outerSessionId,
    boundSessionId: sessionId,
    ...(boundOuterSessionId !== undefined ? { boundOuterSessionId } : {})
  };
}

/**
 * Set the presence for the current skill.
 *
 * ASYNC, AND AWAITED. The canonical write — the graph the lease names, the lease
 * itself, the caller index — is awaited here, so a caller that awaits this
 * function KNOWS whether the presence landed. A failure ESCAPES, and the CLI
 * turns it into a fail-closed envelope.
 */
export async function setSkillPresence(
  skill: string,
  mode?: string,
  gate?: string,
  options?: SetSkillPresenceOptions
): Promise<SkillPresence> {
  const projectRootOverride = options?.projectRootOverride;
  const callerIdOverride = options?.callerIdOverride;
  const validatedMode = normalizeSkillPresenceMode(mode);
  // The gate is normalized ONCE, here, so the in-memory envelope and the
  // persisted lease can never disagree about what gate was recorded.
  const validatedGate = normalizePresenceGate(gate);
  const sessionId = getCurrentSessionId(projectRootOverride);
  const outerSessionId = getCurrentOuterSessionId();
  const now = new Date().toISOString();

  // `outerSessionId` is stamped as `''` when no harness env var is set. Without
  // this, the JSON envelope omits the key entirely, which makes downstream
  // staleness detection unreliable (consumers cannot tell "no signal" from
  // "stale-missing-key"). Presence-shape consumers treat `outerSessionId === ''`
  // as "no signal", matching the `getCurrentOuterSessionId()` contract.
  const presence: SkillPresence = {
    skill,
    ...(validatedMode ? { mode: validatedMode } : {}),
    ...(validatedGate !== undefined ? { gate: validatedGate } : {}),
    ...(sessionId ? { sessionId } : {}),
    outerSessionId: outerSessionId ?? '',
    setAt: now,
    lastHeartbeat: now
  };

  // Outer-session-mismatch detection. The legacy field is kept for back-compat
  // with statusline consumers.
  markOuterSessionMismatch(presence, sessionId, outerSessionId, projectRootOverride);

  // Canonical lease write — when a session is bound we route through
  // `setPresenceLease`, which writes the graph the lease names BEFORE the lease:
  // no lease is ever left pointing at a missing graph. The write is AWAITED and
  // its failure ESCAPES.
  const projectRoot = resolveProjectRoot(projectRootOverride);
  if (sessionId !== null) {
    await writeCanonicalPresenceLease({
      projectRoot,
      sessionId,
      skill,
      now,
      ...(callerIdOverride !== undefined ? { callerId: callerIdOverride } : {}),
      ...(validatedMode !== undefined ? { mode: validatedMode } : {}),
      ...(validatedGate !== undefined ? { gate: validatedGate } : {}),
      viaPlanPath: options?.viaPlanPath,
      viaHandoff: options?.viaHandoff
    });
  }

  // Skill-activation side effect: ensure `.peaks/memory/` and a full-shape empty
  // `index.json` exist for the project. The helper is fail-open, so a failure
  // here does not block presence from being written.
  ensureMemoryBootstrap(projectRoot);

  return presence;
}

export function getSkillPresence(projectRootOverride?: string): SkillPresence | null {
  return readSkillPresenceFromLease(projectRootOverride);
}

/**
 * Clear the presence recorded under a just-rotated-out outer session.
 *
 * Only clears when the caller supplies a user-explicit intent source
 * (`currentOuterSessionId !== undefined`), the recorded outer id does NOT match
 * the current outer id (the presence IS stale), AND the recorded outer id
 * matches the just-rotated-out session id (we're clearing exactly the old
 * binding, not a user-explicitly-set mode from another live outer session). The
 * intent-source guard keeps a system-triggered rotation from mutating
 * user-explicit presence state.
 *
 * Returns `{ cleared, reason }` so callers can surface the outcome. Pure: all
 * inputs are passed explicitly.
 */
export function clearStalePresenceOnRotation(opts: {
  projectRootOverride?: string;
  currentOuterSessionId: string | undefined;
  rotatedOutSessionId: string | null;
}): { cleared: boolean; reason: string | null; recordedOuter?: string } {
  if (opts.currentOuterSessionId === undefined) {
    return { cleared: false, reason: 'no-intent-source' };
  }
  const result = readSkillPresenceFromLease(opts.projectRootOverride);
  if (result === null) {
    return { cleared: false, reason: 'no-presence' };
  }
  const recorded = result.outerSessionId;
  const current = opts.currentOuterSessionId;
  // If the recorded outer id matches the new (current) outer id, this presence is
  // NOT stale — the user just reconnected from the same outer session after
  // rotation. Leave it alone.
  if (recorded === current && recorded !== undefined) {
    return {
      cleared: false,
      reason: 'not-stale',
      ...(recorded !== undefined ? { recordedOuter: recorded } : {})
    };
  }
  // If we have a recorded outer id AND it does NOT match the rotated-out session
  // id, the user explicitly set this presence from a DIFFERENT outer session that
  // is still live. Do NOT clear — would destroy user intent.
  if (
    opts.rotatedOutSessionId !== null &&
    recorded !== undefined &&
    recorded !== opts.rotatedOutSessionId
  ) {
    return {
      cleared: false,
      reason: 'recorded-by-different-outer',
      recordedOuter: recorded
    };
  }
  // Stale by outer-mismatch (either recorded === undefined and current is set, or
  // recorded !== current). Clear it.
  const cleared = clearSkillPresence(opts.projectRootOverride);
  return {
    cleared,
    reason: cleared ? 'outer-session-mismatch' : 'clear-failed',
    ...(recorded !== undefined ? { recordedOuter: recorded } : {})
  };
}

/**
 * Read the current presence and stamp a fresh `lastHeartbeat` on the in-memory
 * copy.
 *
 * The legacy write to the single-slot marker file is gone: heartbeat refresh now
 * lives exclusively in the canonical sid-scoped lease. Callers still receive the
 * in-memory `presence` (with the new `lastHeartbeat` stamped) but the legacy
 * `active-skill.json` file is not touched.
 */
export function touchSkillHeartbeat(projectRootOverride?: string): SkillPresence | null {
  const presence = readSkillPresenceFromLease(projectRootOverride);
  if (presence === null) return null;
  presence.lastHeartbeat = new Date().toISOString();
  return presence;
}
