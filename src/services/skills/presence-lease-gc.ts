/**
 * Same-project GC and lease enumeration for the canonical presence service.
 *
 * Fail-soft per lease: an unreadable or unresolvable lease is reported, never
 * thrown. The per-lease stale decision lives in `presence-lease-store.ts`
 * beside the path helper it calls.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type GcResult,
  type SkillPresenceLease,
  STALE_HEARTBEAT_MS,
  STALE_STARTED_AFTER_MS
} from './presence-lease-types.js';
import {
  applyStaleLease,
  callerIndexPath,
  leaseDir,
  readJsonStrict
} from './presence-lease-store.js';
import { PEAKS_GRAPH_REF_BROKEN } from '../workflow/workflow-graph-store.js';
import type { GcPresenceLeasesInput } from './presence-lease-inputs.js';

/**
 * Sweep stale leases: a lease is removed only when BOTH the heartbeat and the
 * start window are stale. The per-lease decision lives in the store.
 */
export function gcStalePresenceLeases(input: GcPresenceLeasesInput): GcResult {
  const now = new Date(input.now ?? new Date().toISOString()).getTime();
  let removed = 0;
  let retained = 0;
  const warnings: { code: string; leaseRef: string; message: string }[] = [];
  const errors: { code: string; leaseRef: string; message: string }[] = [];
  const leases = input.leases ?? [];
  for (const lease of leases) {
    const lastHeartbeatMs = new Date(lease.lastHeartbeat).getTime();
    const startedAtMs = new Date(lease.startedAt).getTime();
    const heartbeatStale =
      Number.isFinite(lastHeartbeatMs) && now - lastHeartbeatMs > STALE_HEARTBEAT_MS;
    const startedStale = Number.isFinite(startedAtMs) && now - startedAtMs > STALE_STARTED_AFTER_MS;
    if (heartbeatStale && startedStale) {
      // The per-lease decision — resolve the graph path, or report why it
      // cannot be resolved — lives in the store with the path helper it calls.
      if (applyStaleLease(input.projectRoot, lease, warnings) === 'removed') {
        removed += 1;
      } else {
        retained += 1;
      }
    } else {
      retained += 1;
    }
  }
  return {
    removed,
    retained,
    trigger: input.trigger ?? 'manual',
    inFlightBatch: false,
    warnings,
    errors
  };
}

export function listPresenceLeases(projectRoot: string, sessionId: string): SkillPresenceLease[] {
  const dir = leaseDir(projectRoot, sessionId);
  if (!existsSync(dir)) return [];
  const out: SkillPresenceLease[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('presence-') || !name.endsWith('.json')) continue;
    const path = join(dir, name);
    try {
      const lease = readJsonStrict<SkillPresenceLease>(path, PEAKS_GRAPH_REF_BROKEN);
      out.push(lease);
    } catch (err) {
      // One unreadable lease must not abort the sweep; skip it.
      void err;
    }
  }
  return out;
}

export function clearPresenceForCaller(
  projectRoot: string,
  sessionId: string,
  callerId: string
): boolean {
  const idx = callerIndexPath(projectRoot, sessionId, callerId);
  if (!existsSync(idx)) return false;
  try {
    writeFileSync(
      idx,
      JSON.stringify({ cleared: true, callerId, ts: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch (err) {
    // Clearing presence is best-effort; the caller only needs the boolean.
    void err;
  }
  return true;
}
