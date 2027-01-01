/**
 * active-skill-resolver — utility for hook enforcers.
 *
 * Resolves the active peak skill name for the current session, so hook
 * enforcers (e.g. code-ban) can decide whether to fire.
 *
 * Slice 4.0.8 (D1 + D4a): prefer the canonical
 * `readPresenceLease` projection from `presence-lease-service.ts`.
 * The 4.0.7 legacy `active-skill-<callerId>.json` walk is preserved
 * as a 1-minor-release back-compat fallback, gated on the
 * `legacyPresence: true` opt-in. By default the canonical projection
 * is the only source of truth — the read returns `{ skill, callerId,
 * sessionId, source: 'canonical' | 'legacy' | 'none' }`.
 *
 * Per `src/services/session/caller-id-types.ts`: the active-skill file is
 * at `.peaks/_runtime/<peakSessionId>/active-skill-<callerId>.json`
 * (legacy) or `.peaks/_runtime/<sid>/presence-index/<callerId>.json`
 * (canonical index → lease file).
 *
 * Resolution order (graceful degradation — never throws):
 *   1. PEAKS_ACTIVE_SKILL env var (explicit override, used by tests)
 *   2. Canonical lease projection (presence-lease-service.readPresenceLease)
 *   3. Legacy `.peaks/_runtime/<sid>/active-skill-*.json` walk, when
 *      `legacyPresence === true` is passed by the caller
 *   4. null (caller did not set a skill; enforcers can decide to skip)
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getSessionIdCanonical } from '../../session/session-manager.js';
import { getSessionDir } from '../../session/getSessionDir.js';
import { resolveActiveSkillAcrossSessions } from './active-skill-cross-session.js';
import { comparePresenceLeases } from '../../skills/presence-lease-order.js';
import { readPresenceLease, listPresenceLeases } from '../../skills/presence-lease-service.js';
import {
  getCurrentSessionId,
  normalizeSkillPresenceMode
} from '../../skills/skill-presence-service.js';

const ACTIVE_SKILL_PREFIX = 'active-skill-';

export interface ActiveSkillResolution {
  readonly skill: string | null;
  readonly callerId: string | null;
  readonly sessionId: string | null;
  /**
   * Mode token recorded on the canonical lease (e.g. `full-auto`,
   * `assisted`, `strict`, `24h`). Normalized on read: a legacy
   * on-disk `'swarm'` surfaces as `'full-auto'` (slice
   * `canonical` (the legacy `active-skill-*.json` files do not
   * surface a mode field, and the `env` / `none` cases are test
   * statusline can render the orchestrator's mode alongside the
   * active leaf role.
   */
  readonly mode: string | null;
  /** `canonical` = presence-lease-service; `legacy` = per-caller active-skill file; `env` = test override; `none` = nothing wired. */
  readonly source: 'env' | 'file' | 'canonical' | 'none';
}

/**
 * Resolve the active peak skill for the current hook invocation.
 *
 * Reads PEAKS_ACTIVE_SKILL first (test override), then the canonical
 * lease projection (RD §4 / §6 — the lease + index is the source of
 * truth in 4.0.8), then — only when the caller explicitly opts in via
 * `legacyPresence: true` — the legacy `.peaks/_runtime/<sid>/active-skill-*.json`
 * walk. Returns the first match.
 */
function resolveExplicitOrCrossSession(
  projectRoot: string,
  opts?: { legacyPresence?: boolean; callerId?: string | null }
): ActiveSkillResolution | null {
  const envOverride = resolveEnvOverride();
  if (envOverride !== null) return envOverride;
  const callerId = opts?.callerId ?? '';
  return callerId.length > 0 ? resolveActiveSkillAcrossSessions(projectRoot, callerId) : null;
}

export function resolveActiveSkillForCaller(
  projectRoot: string,
  opts?: { legacyPresence?: boolean; callerId?: string | null }
): ActiveSkillResolution {
  const explicit = resolveExplicitOrCrossSession(projectRoot, opts);
  if (explicit !== null) return explicit;

  let sessionId: string | null = null;
  try {
    sessionId = getSessionIdCanonical(projectRoot);
  } catch {
    return noneResolution(null);
  }
  if (sessionId === null) {
    return noneResolution(null);
  }

  // `getSessionDir` refuses an unsafe session id by throwing (slice
  // resolution order's "graceful degradation — never throws", so an unsafe
  // id degrades to the same `source: 'none'` shape an absent session dir
  // produces, exactly as it did before that guard existed. Without this,
  // the throw escapes to the nearest caller `catch` — for `hook handle`
  // that catch is a fail-open that skips the SOP gate.
  let sessionDir: string;
  try {
    sessionDir = getSessionDir(projectRoot, sessionId);
  } catch {
    return noneResolution(null);
  }
  if (!existsSync(sessionDir)) {
    return noneResolution(sessionId);
  }

  const canonical = resolveCanonicalLease(projectRoot, sessionId, opts);
  if (canonical !== null) return canonical;

  // Legacy fall-back (one minor release). Gated on `legacyPresence:
  // true` so production hooks prefer the canonical projection. Reads
  // the session dir root for the per-caller `active-skill-*.json`
  // marker files written by the 4.0.7 `setSkillPresenceForCaller`.
  if (opts?.legacyPresence === true) {
    const legacy = resolveLegacyLease(sessionDir, sessionId);
    if (legacy !== null) return legacy;
  }

  // Suppress unused-import warnings for symbols reserved for the
  // migration window. `getCurrentSessionId` is kept so the legacy
  // walk can still resolve a session id if the canonical resolver
  // returns null (e.g. ad-hoc projects without a `.peaks/_runtime/session.json`).
  void getCurrentSessionId;
  return noneResolution(sessionId);
}

function noneResolution(sessionId: string | null): ActiveSkillResolution {
  return { skill: null, callerId: null, sessionId, mode: null, source: 'none' };
}

function resolveEnvOverride(): ActiveSkillResolution | null {
  const envOverride = process.env.PEAKS_ACTIVE_SKILL;
  if (typeof envOverride === 'string' && envOverride.length > 0) {
    return { skill: envOverride, callerId: null, sessionId: null, mode: null, source: 'env' };
  }
  return null;
}

// 4.0.8 preferred: read the canonical lease projection. The lease
// service writes leases to `<sessionDir>/leases/presence-<caller>-<workflow>.json`
// (RD §4). We enumerate that directory via `listPresenceLeases`,
// which is the lease-service's own helper and knows the canonical
// layout. The first in-flight (status === 'preparing' | 'running')
// lease wins; this preserves the prior behaviour of returning a
// single skill per resolution. When the lease dir is empty (e.g.
// ad-hoc / pre-migration projects) we fall through to the legacy
// walk below.
function isEligibleLease(
  lease: ReturnType<typeof listPresenceLeases>[number],
  callerId: string | null
): boolean {
  if (lease.status !== 'preparing' && lease.status !== 'running') return false;
  if (typeof lease.skill !== 'string' || lease.skill.length === 0) return false;
  return callerId === null || lease.callerId === callerId;
}

function resolveCanonicalLease(
  projectRoot: string,
  sessionId: string,
  opts?: { legacyPresence?: boolean; callerId?: string | null }
): ActiveSkillResolution | null {
  let canonicalLeases: ReturnType<typeof listPresenceLeases> = [];
  try {
    canonicalLeases = listPresenceLeases(projectRoot, sessionId);
  } catch {
    canonicalLeases = [];
  }
  // Freshest first, through the same comparator the statusline reader uses.
  // The two readers disagreed: that one sorted by heartbeat, this one took
  // `readdirSync` order, so "who is driving" had two answers. Sorted here rather
  // than in the shared `listPresenceLeases`, whose output order every consumer
  // sees.
  const orderedLeases = [...canonicalLeases].sort(comparePresenceLeases);
  // When a callerId is supplied, restrict the walk to that statusline read so
  // two concurrent sessions bound to the same project session do not see each
  // other's skill.
  const callerId =
    typeof opts?.callerId === 'string' && opts.callerId.length > 0 ? opts.callerId : null;
  for (const lease of orderedLeases) {
    if (!isEligibleLease(lease, callerId)) continue;
    const resolved = readLeaseSkill(projectRoot, sessionId, lease);
    if (resolved !== null) return resolved;
  }
  return null;
}

function readLeaseSkill(
  projectRoot: string,
  sessionId: string,
  lease: ReturnType<typeof listPresenceLeases>[number]
): ActiveSkillResolution | null {
  try {
    const projection = readPresenceLease({
      projectRoot,
      sessionId,
      callerId: lease.callerId,
      workflowId: lease.workflowId,
      graphRef: lease.graphRef
    });
    if (
      projection.lease !== null &&
      typeof projection.lease.skill === 'string' &&
      projection.lease.skill.length > 0
    ) {
      return {
        skill: projection.lease.skill,
        callerId: lease.callerId,
        sessionId,
        mode:
          normalizeSkillPresenceMode(
            typeof projection.mode === 'string' ? projection.mode : null
          ) ?? null,
        source: 'canonical'
      };
    }
  } catch (error: unknown) {
    void error; // fall through to next lease
  }
  return null;
}

function resolveLegacyLease(sessionDir: string, sessionId: string): ActiveSkillResolution | null {
  let legacyEntries: string[] = [];
  try {
    legacyEntries = readdirSync(sessionDir);
  } catch {
    legacyEntries = [];
  }
  for (const entry of legacyEntries) {
    if (!entry.startsWith(ACTIVE_SKILL_PREFIX) || !entry.endsWith('.json')) continue;
    const callerId = entry.slice(ACTIVE_SKILL_PREFIX.length, -'.json'.length);
    const filePath = join(sessionDir, entry);
    try {
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as { skill?: unknown; mode?: unknown };
      if (typeof parsed.skill === 'string' && parsed.skill.length > 0) {
        const legacyMode =
          normalizeSkillPresenceMode(typeof parsed.mode === 'string' ? parsed.mode : null) ?? null;
        return { skill: parsed.skill, callerId, sessionId, mode: legacyMode, source: 'file' };
      }
    } catch (error: unknown) {
      // skip malformed file
      void error;
    }
  }
  return null;
}

/**
 * Whether any in-flight lease in this session carries a `peaks-*` skill.
 *
 * Independent of `resolveActiveSkillForCaller` on purpose: that function is
 * the one under suspicion when the identity cannot be resolved, so asking it
 * whether peaks is present would be circular. Fails open — a bug in peaks
 * must not brick the harness.
 */
export function hasPeaksLeaseInSession(projectRoot: string): boolean {
  try {
    const sessionId = getSessionIdCanonical(projectRoot);
    if (sessionId === null) return false;
    return listPresenceLeases(projectRoot, sessionId).some(
      (lease) =>
        (lease.status === 'preparing' || lease.status === 'running') &&
        typeof lease.skill === 'string' &&
        lease.skill.startsWith('peaks-')
    );
  } catch {
    return false;
  }
}

/**
 * Whether this caller owns at least one in-flight lease in the session.
 *
 * `resolveActiveSkillForCaller` cannot answer this: it returns
 * `{ skill: null, source: 'none' }` both when a caller has no lease and when
 * the id handed over is not the lease's key. Those two need different
 * decisions, so the call site asks directly.
 */
export function hasLeaseForCaller(projectRoot: string, callerId: string): boolean {
  try {
    if (resolveActiveSkillAcrossSessions(projectRoot, callerId) !== null) return true;
    const sessionId = getSessionIdCanonical(projectRoot);
    if (sessionId === null) return false;
    return listPresenceLeases(projectRoot, sessionId).some(
      (lease) =>
        (lease.status === 'preparing' || lease.status === 'running') && lease.callerId === callerId
    );
  } catch {
    return false;
  }
}
