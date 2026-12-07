/**
 * Best-effort cleanup of the deprecated single-slot presence files
 * (`.peaks/_runtime/active-skill.json` and `.peaks/.active-skill.json`).
 *
 * The canonical lease + caller index are untouched here: workflow leases route
 * through `terminalizeWorkflow`, not this shim. Returns true when a stale file
 * was actually removed.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { resolveProjectRoot } from './presence-lease-resolver.js';

// Deprecated single-slot marker; a module constant for the runtime-layout drift guard.
const STALE_RUNTIME_PRESENCE_FILE = 'active-skill.json';

export function clearSkillPresence(projectRootOverride?: string): boolean {
  const projectRoot = resolveProjectRoot(projectRootOverride);
  const candidates: ReadonlyArray<string> = [
    join(defaultStateRoot(projectRoot), STALE_RUNTIME_PRESENCE_FILE),
    resolve(projectRoot, '.peaks', '.active-skill.json')
  ];
  let cleared = false;
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      unlinkSync(p);
      cleared = true;
    } catch {
      // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
      // best effort
    }
  }
  return cleared;
}
