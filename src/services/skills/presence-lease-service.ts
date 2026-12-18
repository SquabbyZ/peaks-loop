/**
 * Canonical skill presence lease service.
 *
 * Owns the canonical lease + caller index write/read path under
 * `.peaks/_runtime/<sid>/leases/` and `.peaks/_runtime/<sid>/presence-index/`.
 * Fail-closed on missing session / unresolved caller. Never inspects vendor
 * env vars — caller resolution is the IDE adapter's responsibility, and the
 * resolved callerId is passed in as a typed argument. Same-project GC lives
 * in this family too.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  type SkillPresenceLease,
  type PresenceIndex,
  type PresenceProjection
} from './presence-lease-types.js';
import { normalizePresenceGate, readPresenceGate } from './presence-gate.js';
import {
  callerIndexPath,
  leaseFilePath,
  presenceError,
  readJsonStrict,
  sessionRuntimeRoot,
  writeAtomic
} from './presence-lease-store.js';
import { PEAKS_GRAPH_REF_BROKEN } from '../workflow/workflow-graph-store.js';
import { ensureGraphExists } from '../workflow/workflow-graph-ensure.js';
import {
  validateCallerId,
  validateSessionId,
  validateWorkflowId
} from './presence-lease-validate.js';
import { gcStalePresenceLeases, listPresenceLeases } from './presence-lease-gc.js';
import type {
  ReadPresenceLeaseInput,
  SetPresenceLeaseInput,
  SetPresenceLeaseResult,
  TouchPresenceLeaseHeartbeatInput
} from './presence-lease-inputs.js';

// The path helpers and the atomic IO primitives live in
// `presence-lease-store.ts`; the input shapes, validation and GC live in
// `presence-lease-inputs.ts`, `presence-lease-validate.ts` and
// `presence-lease-gc.ts`. The public surface is unchanged: the same names are
// still exported from here.
export { leaseDir, presenceIndexDir, migrationsDir } from './presence-lease-store.js';
export type { PresenceError } from './presence-lease-store.js';
export { STALE_HEARTBEAT_MS, STALE_STARTED_AFTER_MS } from './presence-lease-types.js';
export type {
  GcPresenceLeasesInput,
  MarkPresenceLostInput,
  ReadPresenceLeaseInput,
  SetPresenceLeaseInput,
  SetPresenceLeaseResult,
  TouchPresenceLeaseHeartbeatInput
} from './presence-lease-inputs.js';
export {
  gcStalePresenceLeases,
  listPresenceLeases,
  clearPresenceForCaller
} from './presence-lease-gc.js';

/* ---------- Set / read / mark-lost ---------- */

/**
 * The lease record a `setPresenceLease` call writes. Split out so the write
 * path stays readable; the field order and the conditional spreads are the
 * ones the old inline literal used.
 */
function createLeaseRecord(args: {
  callerId: string;
  workflowId: string;
  graphRef: string;
  skill: string;
  depth: number;
  mode: string | undefined;
  parentWorkflowId: string | undefined;
  gate: string | undefined;
  now: string;
}): SkillPresenceLease {
  return {
    callerId: args.callerId,
    workflowId: args.workflowId,
    graphRef: args.graphRef,
    skill: args.skill,
    ...(args.parentWorkflowId ? { parentWorkflowId: args.parentWorkflowId } : {}),
    ...(args.mode ? { mode: args.mode } : {}),
    ...(args.gate !== undefined ? { gate: args.gate } : {}),
    depth: args.depth,
    startedAt: args.now,
    lastHeartbeat: args.now,
    status: 'preparing',
    schemaVersion: 1
  };
}

/**
 * Validate `graphRef` shape before any filesystem writes (D4a): it must name
 * the workflow it claims to point at.
 */
function assertGraphRefMatches(graphRef: string, workflowId: string): void {
  if (graphRef !== `graphs/${workflowId}.json`) {
    throw presenceError(
      PEAKS_GRAPH_REF_BROKEN,
      `graphRef ${graphRef} does not match workflowId ${workflowId}`
    );
  }
}

export function setPresenceLease(input: SetPresenceLeaseInput): SetPresenceLeaseResult {
  const sessionId = validateSessionId(input.sessionId ?? null);
  const callerId = validateCallerId(input.callerId ?? null);
  const workflowId = validateWorkflowId(input.workflowId);
  const graphRef = input.graphRef;
  assertGraphRefMatches(graphRef, workflowId);

  const now = input.now ?? new Date().toISOString();

  // Same-project stale sweep runs BEFORE the new write (D3).
  const gc = gcStalePresenceLeases({
    projectRoot: input.projectRoot,
    now,
    leases: input.staleLeases ?? [],
    trigger: 'presence-set'
  });

  // The gate is persisted so the status header's middle cell
  // (`Peaks-Loop Gate: <gate>`) is a machine fact. A malformed gate is
  // rejected BEFORE any filesystem write (same fail-closed contract as
  // the caller-id / session-id checks above).
  const gate = normalizePresenceGate(input.gate);

  const lease = createLeaseRecord({
    callerId,
    workflowId,
    graphRef,
    skill: input.skill,
    depth: input.depth ?? 0,
    mode: input.mode,
    parentWorkflowId: input.parentWorkflowId,
    gate,
    now
  });

  const leasePath = leaseFilePath(input.projectRoot, sessionId, callerId, workflowId);
  // The lease names a graph the terminalize path requires, so the graph is
  // written before the lease: no lease is left pointing at a missing graph.
  ensureGraphExists({ projectRoot: input.projectRoot, sessionId, workflowId, skill: input.skill });
  writeAtomic(leasePath, JSON.stringify(lease, null, 2));

  const index: PresenceIndex = {
    callerId,
    sessionId,
    leaseRef: leasePath,
    workflowId,
    graphRef,
    updatedAt: now,
    schemaVersion: 1
  };
  const indexPath = callerIndexPath(input.projectRoot, sessionId, callerId);
  writeAtomic(indexPath, JSON.stringify(index, null, 2));

  // Return shape: the inner lease fields are spread at the top level so a
  // test seam destructuring `const lease = await api.setPresenceLease(...)`
  // gets `.workflowId` / `.status`; `result.lease` / `index` / `gc` stay intact.
  return {
    ...lease,
    lease,
    index,
    gc
  };
}

/**
 * in-flight lease of the bound session, in place.
 *
 * Used by the 24h auto-engage path (`peaks code run --24h`,
 * `peaks session 24h-mode transition --state 24H_ACTIVE`) to record the
 * autonomy level without re-creating the lease (a fresh `setPresenceLease`
 * would reset `startedAt` / `status`). `lastHeartbeat` is intentionally
 * NOT touched — stamping a mode is not a liveness signal.
 *
 * Returns the number of leases updated; 0 when there is nothing in flight.
 * Callers are responsible for the "only `24h` may be auto-set" guard.
 */
export function stampPresenceLeaseMode(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly mode: string;
}): { updated: number; leasePaths: string[] } {
  const sessionId = validateSessionId(input.sessionId);
  const leasePaths: string[] = [];
  for (const lease of listPresenceLeases(input.projectRoot, sessionId)) {
    if (lease.status !== 'preparing' && lease.status !== 'running') continue;
    const path = leaseFilePath(input.projectRoot, sessionId, lease.callerId, lease.workflowId);
    const next: Record<string, unknown> = { ...lease, mode: input.mode };
    writeAtomic(path, JSON.stringify(next, null, 2));
    leasePaths.push(path);
  }
  return { updated: leasePaths.length, leasePaths };
}

export function readPresenceLease(input: ReadPresenceLeaseInput): PresenceProjection {
  const sessionId = validateSessionId(input.sessionId ?? null);
  const callerId = validateCallerId(input.callerId);
  const workflowId = validateWorkflowId(input.workflowId);
  assertGraphRefMatches(input.graphRef, workflowId);
  const leasePath = leaseFilePath(input.projectRoot, sessionId, callerId, workflowId);
  const lease = readJsonStrict<SkillPresenceLease>(leasePath, PEAKS_GRAPH_REF_BROKEN);
  // Verify graphRef inside the lease matches the one we requested. If not,
  // fail closed — the lease is pointing at a different workflow.
  if (lease.workflowId !== workflowId || lease.graphRef !== input.graphRef) {
    throw presenceError(
      PEAKS_GRAPH_REF_BROKEN,
      `lease graphRef/workflowId mismatch (lease.wf=${lease.workflowId} req=${workflowId})`
    );
  }
  // Graph file existence is OPTIONAL on the read path: the lease is the
  // source of truth for the lease lifecycle, and the graph store separately
  // validates its own corruption. The write path creates the graph before
  // the lease, but a read must not fail on a lease whose graph was not
  // materialized: the graph-backed 24h probe and the inFlightBatch contract
  // consult the graph explicitly, and this projection stays a thin lookup.
  const graphPath = join(sessionRuntimeRoot(input.projectRoot, sessionId), input.graphRef);
  const graphExists = existsSync(graphPath);
  void graphExists;
  const indexPath = callerIndexPath(input.projectRoot, sessionId, callerId);
  let index: PresenceIndex | null = null;
  try {
    index = readJsonStrict<PresenceIndex>(indexPath, PEAKS_GRAPH_REF_BROKEN);
  } catch {
    index = null;
  }
  const active = lease.status === 'preparing' || lease.status === 'running';
  // Project `preparing` leases as `running` for the legacy SkillPresence
  // surface (statusline + hooks + tests). The internal `.lease.status`
  // remains the typed `preparing|running|terminalized|lost` value; the
  // top-level spread status is the legacy projection.
  const projectedStatus = lease.status === 'preparing' ? 'running' : lease.status;
  // The gate is projected so the caller can render
  // `Peaks-Loop Gate: <gate>` from machine state. A lease written before
  // the gate was persisted has no `gate` field — it loads, and the gate
  // is simply absent.
  const gate = readPresenceGate(lease.gate);
  // Spread lease fields at the top level so the test seam
  // `const other = await api.readPresenceLease(...)` yields a record with
  // `.status`, `.workflowId`, etc., matching the legacy SkillPresence
  // projection. Production consumers can read `.lease` for the typed
  // presence record and `.index` for the caller index.
  return {
    ...lease,
    status: projectedStatus,
    active,
    legacyPresence: false,
    lease,
    index,
    callerId,
    sessionId,
    skill: lease.skill,
    ...(gate !== undefined ? { gate } : {}),
    setAt: lease.startedAt,
    lastHeartbeat: lease.lastHeartbeat
  } as PresenceProjection & SkillPresenceLease;
}

/**
 * Refresh `lastHeartbeat` on one in-flight lease, in place.
 *
 * This is the persistence half of the per-turn presence read and
 * `skill heartbeat:touch`. A terminal or missing lease is left alone and
 * returns `null` — a read must not revive a lease that already ended. The rest
 * of the record (`startedAt`, `status`, `mode`, `gate`) is preserved so a
 * heartbeat is a liveness signal, never a re-anchor.
 */
export function touchPresenceLeaseHeartbeat(
  input: TouchPresenceLeaseHeartbeatInput
): string | null {
  const sessionId = validateSessionId(input.sessionId ?? null);
  const callerId = validateCallerId(input.callerId);
  const workflowId = validateWorkflowId(input.workflowId);
  const leasePath = leaseFilePath(input.projectRoot, sessionId, callerId, workflowId);
  if (!existsSync(leasePath)) return null;
  const lease = readJsonStrict<SkillPresenceLease>(leasePath, PEAKS_GRAPH_REF_BROKEN);
  const terminated =
    (typeof lease.terminalAt === 'string' && lease.terminalAt.length > 0) ||
    (lease.status !== 'preparing' && lease.status !== 'running');
  if (terminated) return null;
  const now = input.now ?? new Date().toISOString();
  writeAtomic(leasePath, JSON.stringify({ ...lease, lastHeartbeat: now }, null, 2));
  return now;
}

export { markPresenceLost } from './presence-lease-terminal.js';
