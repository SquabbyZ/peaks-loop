/**
 * Binding store — v2.16.0 multi-Claude-instance sentinel layer.
 *
 * Pre-v2.16.0 binding schema was a single-session record:
 *   { sessionId, createdAt, projectRoot }
 *
 * v2.16.0 schema is a multi-instance registry with conflict-detection
 * sentinel fields (ownerHint, pid, lastHeartbeat, instances Map).
 *
 * The store keeps a one-shot migration from the legacy schema:
 * legacy single-session binding → v2.16.0 instances Map with one entry,
 * ownerHint sourced from env (PEAKS_OUTER_SESSION_ID fallback
 * CLAUDE_CODE_SESSION_ID fallback 'unknown').
 *
 * Each write produces an atomic writeFileSync — partial writes from
 * crashed processes are acceptable because re-read will re-validate
 * with the zod schema and either re-migrate or rebuild empty.
 *
 * The schemas, IO helpers, instance operations and rebuild lock live in the
 * `-schema`, `-io`, `-instances` and `-lock` siblings; every public symbol is
 * re-exported here so import paths are unchanged.
 */

import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BindingSchema, type Binding, type InstanceRecord } from './binding-store-schema.js';
import {
  generateSid,
  getCanonicalPath,
  getCurrentCallerId,
  nowIso,
  readBinding,
  writeBinding
} from './binding-store-io.js';
import { acquireRebuildLock, releaseRebuildLock } from './binding-store-lock.js';

/**
 * Register a Claude instance by `callerId`. Idempotent: if an instance
 * with the given callerId already exists, refresh its `lastHeartbeat`
 * and return its sid. Otherwise pick the next free sid slot (creating
 * a new session id under `instances`) and return it.
 *
 * This is the D2 Claude-instance-level binding primitive — a single
 * Claude instance keeps one sid across multiple peaks-* skill
 * activations; binding.instances[<sid>].roles accumulates the skill
 * names (peaks-code → peaks-rd → peaks-qa in the same Claude run).
 *
 * The caller is responsible for actually creating the session dir via
 * `initWorkspace` and storing per-session meta via `setSessionMeta`.
 */
export function registerInstance(
  projectRoot: string,
  opts: { callerId: string; roles?: string[]; existingSid?: string }
): { binding: Binding; sid: string } {
  const existing = readBinding(projectRoot);
  // v2.18.0 P0 fix: an empty callerId now defaults to the
  // process-unique `getCurrentCallerId()` (env signal + pid),
  // NOT the bare `'unknown'` sentinel. This prevents two
  // no-callerId callers from sharing a sid via the sentinel
  // collision that v2.17.0 had.
  const callerId = opts.callerId.length > 0 ? opts.callerId : getCurrentCallerId();
  const roles = opts.roles ?? [];
  const now = nowIso();

  if (existing) {
    // Resume path: caller is an already-known instance.
    if (opts.existingSid) {
      const inst = existing.instances[opts.existingSid];
      if (inst) {
        const mergedRoles = Array.from(new Set([...inst.roles, ...roles]));
        const next: Binding = {
          ...existing,
          lastHeartbeat: now,
          instances: {
            ...existing.instances,
            [opts.existingSid]: { ...inst, roles: mergedRoles, lastHeartbeat: now }
          }
        };
        writeBinding(projectRoot, next);
        return { binding: next, sid: opts.existingSid };
      }
    }

    // Auto-resume: caller already has an instance in this scope —
    // append roles and refresh heartbeat instead of creating a new
    // single Claude caller keeps one sid across multiple peaks-*
    // skill activations.
    const existingSidForCaller = Object.entries(existing.instances).find(
      ([, inst]) => inst.callerId === callerId
    )?.[0];
    if (existingSidForCaller) {
      const inst = existing.instances[existingSidForCaller]!;
      const mergedRoles = Array.from(new Set([...inst.roles, ...roles]));
      const next: Binding = {
        ...existing,
        lastHeartbeat: now,
        instances: {
          ...existing.instances,
          [existingSidForCaller]: { ...inst, roles: mergedRoles, lastHeartbeat: now }
        }
      };
      writeBinding(projectRoot, next);
      return { binding: next, sid: existingSidForCaller };
    }

    // New caller joining an existing scope.
    const sid = generateSid();
    const next: Binding = {
      ...existing,
      lastHeartbeat: now,
      instances: {
        ...existing.instances,
        [sid]: {
          startedAt: now,
          roles,
          callerId,
          lastHeartbeat: now
        }
      }
    };
    writeBinding(projectRoot, next);
    return { binding: next, sid };
  }

  // First binding in this scope.
  const sid = opts.existingSid ?? generateSid();
  const binding: Binding = {
    ownerHint: callerId,
    pid: process.pid,
    lastHeartbeat: now,
    scope: projectRoot,
    instances: {
      [sid]: {
        startedAt: now,
        roles,
        callerId,
        lastHeartbeat: now
      }
    }
  };
  writeBinding(projectRoot, binding);
  return { binding, sid };
}

// ---------------------------------------------------------------------------
// v2.18.2 — legacy v2.16.0 / v2.17.0 callerId migration
//
// The v2.18.0 P0 fix introduced `${envSignal}#${process.pid}` as the
// canonical callerId shape. Pre-v2.18.0 binding files stored callerIds
// WITHOUT the pid suffix (raw env signal, or the bare `'unknown'`
// sentinel). On read, `BindingSchema.safeParse` accepts the legacy
// shape (`callerId: z.string().min(1)` is permissive), so legacy
// bindings are still loadable — but `findSidByCaller` will not match
// the new pid-suffixed lookups, and `registerInstance` auto-resume will
// create a duplicate instance for the same Claude process.
//
// `rebuildBindingFromLegacy` rewrites the on-disk binding in-place so
// every existing instance gets the pid suffix. It is invoked explicitly
// PATCH scope, follow-up issue #1) rather than on-read, to keep the
// read path side-effect-free and to make the migration user-observable.
//
// The pid used for the suffix is the binding's stored `pid` field (the
// pid of the process that originally registered the instance), NOT
// `process.pid` — preserving the original instance identity across the
// rewrite. Instances with `callerId = 'unknown'` (CI fallback, no
// identity to preserve) are skipped and reported in `errors` so a
// future slice can decide what to do with them.
// ---------------------------------------------------------------------------

export type RebuildResult = {
  rewritten: number;
  preserved: number;
  errors: string[];
  /** True when no legacy entries were present and the file is unchanged. */
  noop: boolean;
};

export function rebuildBindingFromLegacy(projectRoot: string): RebuildResult {
  const lock = acquireRebuildLock(projectRoot);
  if (lock === null) {
    return {
      rewritten: 0,
      preserved: 0,
      errors: ['another peaks doctor --rebuild-binding is in progress (lock held)'],
      noop: true
    };
  }
  try {
    const binding = readBinding(projectRoot);
    if (binding === null) {
      // No binding to rebuild — idempotent no-op.
      return { rewritten: 0, preserved: 0, errors: [], noop: true };
    }

    const errors: string[] = [];
    let rewritten = 0;
    let preserved = 0;
    const nextInstances: Record<string, InstanceRecord> = {};

    for (const [sid, inst] of Object.entries(binding.instances)) {
      if (inst.callerId.includes('#')) {
        // Already in the v2.18.0+ shape — keep as-is.
        nextInstances[sid] = inst;
        preserved += 1;
        continue;
      }
      if (inst.callerId === 'unknown') {
        // No identity to preserve — keep the instance as-is and
        // report. Re-encoding `unknown#${pid}` would be a
        // misleading claim about process-uniqueness (any two no-env
        // processes share the `unknown` signal). Counts as
        // `preserved` because the entry is unchanged on disk.
        nextInstances[sid] = inst;
        preserved += 1;
        errors.push(`sid ${sid}: callerId="unknown" has no pid suffix source — skipped`);
        continue;
      }
      nextInstances[sid] = { ...inst, callerId: `${inst.callerId}#${binding.pid}` };
      rewritten += 1;
    }

    if (rewritten === 0) {
      return { rewritten: 0, preserved, errors, noop: true };
    }

    const next: Binding = {
      ...binding,
      // Refresh ownerHint to the canonical v2.18.0+ shape so the
      // advisory metadata is consistent with the rewritten instances.
      ownerHint: binding.ownerHint.includes('#')
        ? binding.ownerHint
        : `${binding.ownerHint}#${binding.pid}`,
      lastHeartbeat: nowIso(),
      instances: nextInstances
    };

    // Atomic write: temp + rename, so a crash mid-write cannot leave
    // a partial binding on disk.
    const canonical = getCanonicalPath(projectRoot);
    const dir = dirname(canonical);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmpPath = `${canonical}.tmp.${process.pid}`;
    const validated = BindingSchema.parse(next);
    writeFileSync(tmpPath, JSON.stringify(validated, null, 2), 'utf8');
    try {
      renameSync(tmpPath, canonical);
    } catch (renameErr) {
      // Clean up the tmp file and surface the rename error.
      try {
        unlinkSync(tmpPath);
      } catch (cleanupErr) {
        process.stderr.write(
          `[binding-store] cleanup tmp ${tmpPath} after rename failure failed: ${String(cleanupErr)}\n`
        );
      }
      throw renameErr;
    }
    return { rewritten, preserved, errors, noop: false };
  } finally {
    releaseRebuildLock(lock);
  }
}

export {
  BindingSchema,
  InstanceRecordSchema,
  type Binding,
  type InstanceRecord
} from './binding-store-schema.js';

export { dropInstance, dropStale, findSidByCaller, heartbeat } from './binding-store-instances.js';

export { generateSid, readBinding, writeBinding } from './binding-store-io.js';
