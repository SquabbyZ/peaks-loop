// Terminal discovery for peaks-loop: who else is working in this project?
//
// Sources are the per-caller bindings written by every Claude session
// (`.peaks/_runtime/callers/<callerId>.json`), each session's metadata and
// presence leases, and the mutual-exclusion claims under
// `.peaks/_runtime/terminal-claims/`. Read-only: discovery never writes.
import { listCallerBindings } from '../session/caller-binding-service.js';
import type { CallerBinding } from '../session/caller-id-types.js';
import { getSessionMeta } from '../session/session-meta-store.js';
import { listPresenceLeases } from '../skills/presence-lease-gc.js';
import { STALE_HEARTBEAT_MS, type SkillPresenceLease } from '../skills/presence-lease-types.js';
import {
  listTerminalClaims,
  resolveCurrentHolder,
  type TerminalClaimView,
  type TerminalHolder
} from './terminal-claim-store.js';

// eslint-disable-next-line no-magic-numbers -- one minute, the unit reported by activeWindowMinutes
const MS_PER_MINUTE = 60 * 1000;
/** A terminal is active when its latest activity is inside this window (one hour). */
export const TERMINAL_ACTIVE_WINDOW_MS = STALE_HEARTBEAT_MS;

export interface TerminalEntry {
  readonly callerId: string | null;
  readonly sessionId: string | null;
  readonly terminalId: string | null;
  readonly pid: number | null;
  readonly skill: string | null;
  readonly mode: string | null;
  readonly gate: string | null;
  readonly lastSeen: string;
  readonly active: boolean;
  readonly source: 'caller-binding' | 'claim';
  readonly claims: readonly string[];
}

export interface TerminalDiscoveryResult {
  readonly terminals: readonly TerminalEntry[];
  readonly claims: readonly TerminalClaimView[];
  readonly warnings: readonly string[];
  readonly activeWindowMinutes: number;
  readonly current: TerminalHolder;
}

function msOf(value: string | undefined): number | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

interface LatestLease {
  readonly lease: SkillPresenceLease;
  readonly ms: number;
}

function latestLeases(leases: readonly SkillPresenceLease[]): {
  latest: LatestLease | null;
  inFlight: LatestLease | null;
} {
  let latest: LatestLease | null = null;
  let inFlight: LatestLease | null = null;
  for (const lease of leases) {
    const ms = msOf(lease.lastHeartbeat);
    if (ms === null) continue;
    if (latest === null || ms >= latest.ms) latest = { lease, ms };
    const live = lease.status === 'preparing' || lease.status === 'running';
    if (live && (inFlight === null || ms >= inFlight.ms)) inFlight = { lease, ms };
  }
  return { latest, inFlight };
}

function leasesFor(
  projectRoot: string,
  sessionId: string,
  warnings: string[]
): SkillPresenceLease[] {
  try {
    return listPresenceLeases(projectRoot, sessionId);
  } catch (error) {
    warnings.push(
      `session ${sessionId}: could not read presence leases (${error instanceof Error ? error.message : String(error)})`
    );
    return [];
  }
}

function claimsHeldBy(
  callerId: string,
  sessionId: string,
  claims: readonly TerminalClaimView[]
): TerminalClaimView[] {
  return claims.filter((claim) => {
    if (claim.holder.callerId !== null && claim.holder.callerId === callerId) return true;
    return claim.holder.sessionId !== null && claim.holder.sessionId === sessionId;
  });
}

function holderOf(claims: readonly TerminalClaimView[]): TerminalHolder | null {
  for (const claim of claims) {
    if (!claim.expired) return claim.holder;
  }
  return claims[0]?.holder ?? null;
}

function entryFromBinding(args: {
  readonly projectRoot: string;
  readonly binding: CallerBinding;
  readonly claims: readonly TerminalClaimView[];
  readonly nowMs: number;
  readonly windowMs: number;
  readonly warnings: string[];
}): TerminalEntry {
  const { projectRoot, binding, claims, nowMs, windowMs, warnings } = args;
  const leases = leasesFor(projectRoot, binding.peakSessionId, warnings);
  const { latest, inFlight } = latestLeases(leases);
  const meta = getSessionMeta(projectRoot, binding.peakSessionId);
  const candidates = [msOf(binding.createdAt) ?? 0, msOf(meta?.lastActivity) ?? 0, latest?.ms ?? 0];
  const lastSeenMs = Math.max(...candidates);
  const held = claimsHeldBy(binding.callerId, binding.peakSessionId, claims);
  const holder = holderOf(held);
  return {
    callerId: binding.callerId,
    sessionId: binding.peakSessionId,
    terminalId: holder?.terminalId ?? null,
    pid: holder?.pid ?? null,
    skill: inFlight?.lease.skill ?? null,
    mode: inFlight?.lease.mode ?? null,
    gate: inFlight?.lease.gate ?? null,
    lastSeen: new Date(lastSeenMs).toISOString(),
    active: nowMs - lastSeenMs <= windowMs,
    source: 'caller-binding',
    claims: held.map((claim) => claim.key).sort()
  };
}

function entryFromClaimOnly(
  claim: TerminalClaimView,
  claims: readonly TerminalClaimView[],
  nowMs: number,
  windowMs: number
): TerminalEntry {
  const held = claims.filter(
    (candidate) => candidate.holder.terminalId === claim.holder.terminalId
  );
  const lastSeenMs = msOf(claim.renewedAt) ?? nowMs;
  return {
    callerId: claim.holder.callerId,
    sessionId: claim.holder.sessionId,
    terminalId: claim.holder.terminalId,
    pid: claim.holder.pid,
    skill: null,
    mode: null,
    gate: null,
    lastSeen: new Date(lastSeenMs).toISOString(),
    active: !claim.expired && nowMs - lastSeenMs <= windowMs,
    source: 'claim',
    claims: held.map((item) => item.key).sort()
  };
}

export interface DiscoveryOptions {
  readonly includeAll?: boolean;
  readonly activeWindowMs?: number;
  readonly now?: Date;
}

export function discoverTerminals(
  projectRoot: string,
  options: DiscoveryOptions = {}
): TerminalDiscoveryResult {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const windowMs = options.activeWindowMs ?? TERMINAL_ACTIVE_WINDOW_MS;
  const warnings: string[] = [];
  const claimView = listTerminalClaims(projectRoot, now);
  warnings.push(...claimView.warnings);
  const bindings = listCallerBindings(projectRoot);
  const terminals = bindings.map((binding) =>
    entryFromBinding({ projectRoot, binding, claims: claimView.claims, nowMs, windowMs, warnings })
  );
  const matchedCallerIds = new Set(bindings.map((binding) => binding.callerId));
  const seenClaimHolders = new Set<string>();
  for (const claim of claimView.claims) {
    const caller = claim.holder.callerId;
    if (caller !== null && matchedCallerIds.has(caller)) continue;
    const terminalId = claim.holder.terminalId;
    if (seenClaimHolders.has(terminalId)) continue;
    seenClaimHolders.add(terminalId);
    terminals.push(entryFromClaimOnly(claim, claimView.claims, nowMs, windowMs));
  }
  const visible =
    options.includeAll === true
      ? terminals
      : terminals.filter((entry) => entry.active || entry.claims.length > 0);
  visible.sort(
    (a, b) => Number(b.active) - Number(a.active) || b.lastSeen.localeCompare(a.lastSeen)
  );
  return {
    terminals: visible,
    claims: claimView.claims,
    warnings,
    activeWindowMinutes: Math.round(windowMs / MS_PER_MINUTE),
    current: resolveCurrentHolder(projectRoot)
  };
}
