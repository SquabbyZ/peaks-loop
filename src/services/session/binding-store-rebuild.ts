import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BindingSchema, type Binding, type InstanceRecord } from './binding-store-schema.js';
import { getCanonicalPath } from './binding-store-io.js';

/** Re-encode every pre-v2.18.0 callerId in the instances map. */
export function rebuildInstances(binding: Binding): {
  nextInstances: Record<string, InstanceRecord>;
  rewritten: number;
  preserved: number;
  errors: string[];
} {
  const errors: string[] = [];
  let rewritten = 0;
  let preserved = 0;
  const nextInstances: Record<string, InstanceRecord> = {};

  for (const [sid, inst] of Object.entries(binding.instances)) {
    if (inst.callerId.includes('#')) {
      // Already in the current shape — keep as-is.
      nextInstances[sid] = inst;
      preserved += 1;
      continue;
    }
    if (inst.callerId === 'unknown') {
      // No identity to preserve — keep the instance as-is and report.
      // Re-encoding `unknown#${pid}` would be a misleading claim about
      // process-uniqueness (any two no-env processes share the `unknown`
      // signal). Counts as `preserved` because the entry is unchanged on disk.
      nextInstances[sid] = inst;
      preserved += 1;
      errors.push(`sid ${sid}: callerId="unknown" has no pid suffix source — skipped`);
      continue;
    }
    nextInstances[sid] = { ...inst, callerId: `${inst.callerId}#${binding.pid}` };
    rewritten += 1;
  }

  return { nextInstances, rewritten, preserved, errors };
}

/** Atomic write: temp + rename, so a crash mid-write cannot leave a partial binding. */
export function writeBindingAtomically(projectRoot: string, next: Binding): void {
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
}
