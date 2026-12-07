/**
 * Binding store — instance registry operations.
 *
 * Heartbeat, drop, stale-drop and caller lookup over the persisted binding.
 * Extracted verbatim from `binding-store.ts` so that module stays under the
 * raw-line cap; every function is re-exported from the parent module.
 */

import type { Binding, InstanceRecord } from './binding-store-schema.js';
import { nowIso, readBinding, writeBinding } from './binding-store-io.js';

/**
 * Touch the `lastHeartbeat` for a specific instance. Used by the
 * gate.
 */
export function heartbeat(projectRoot: string, sid: string): Binding | null {
  const existing = readBinding(projectRoot);
  if (!existing) return null;
  const inst = existing.instances[sid];
  if (!inst) return null;
  const now = nowIso();
  const next: Binding = {
    ...existing,
    lastHeartbeat: now,
    instances: {
      ...existing.instances,
      [sid]: { ...inst, lastHeartbeat: now }
    }
  };
  writeBinding(projectRoot, next);
  return next;
}

/**
 * Drop an instance entry from the binding. Used when the last peaks-*
 * no record). Returns the updated binding (or null if no instances
 * remain and the caller wants to delete the binding entirely).
 */
export function dropInstance(projectRoot: string, sid: string): Binding | null {
  const existing = readBinding(projectRoot);
  if (!existing) return null;
  if (!existing.instances[sid]) return existing;
  const { [sid]: _removed, ...rest } = existing.instances;
  void _removed;
  if (Object.keys(rest).length === 0) return null;
  const next: Binding = { ...existing, instances: rest, lastHeartbeat: nowIso() };
  writeBinding(projectRoot, next);
  return next;
}

/**
 * Drop stale instances (lastHeartbeat older than `ttlMs`). Returns
 * the list of dropped sid values so the caller can log them. Used
 */
export function dropStale(
  projectRoot: string,
  ttlMs: number
): { binding: Binding | null; dropped: string[] } {
  const existing = readBinding(projectRoot);
  if (!existing) return { binding: null, dropped: [] };
  const cutoff = Date.now() - ttlMs;
  const dropped: string[] = [];
  const kept: Record<string, InstanceRecord> = {};
  for (const [sid, inst] of Object.entries(existing.instances)) {
    const t = Date.parse(inst.lastHeartbeat);
    if (Number.isFinite(t) && t < cutoff) {
      dropped.push(sid);
    } else {
      kept[sid] = inst;
    }
  }
  if (dropped.length === 0) return { binding: existing, dropped };
  if (Object.keys(kept).length === 0) return { binding: null, dropped };
  const next: Binding = { ...existing, instances: kept, lastHeartbeat: nowIso() };
  writeBinding(projectRoot, next);
  return { binding: next, dropped };
}

/**
 * Look up the active sid for a Claude caller. Returns null if this
 * caller has never registered or its instance was dropped.
 *
 * The caller is typically the outer-session-id (PEAKS_OUTER_SESSION_ID
 * with CLAUDE_CODE_SESSION_ID fallback) — same string used as
 * `ownerHint` and `callerId`.
 */
export function findSidByCaller(projectRoot: string, callerId: string): string | null {
  const existing = readBinding(projectRoot);
  if (!existing) return null;
  for (const [sid, inst] of Object.entries(existing.instances)) {
    if (inst.callerId === callerId) return sid;
  }
  return null;
}
