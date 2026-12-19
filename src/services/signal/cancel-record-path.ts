/**
 * Safe-path and canonical containment checks for cancel candidate records.
 * Split out of cancel-handler.ts for the 300-line cap; cancel-handler re-exports
 * `isPathInsideDirectory` so existing importers keep their path.
 */
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { assertSafeDispatchRecordPath } from '../security/safe-settings-path.js';

export type PathCheck =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string };

export function canonicalRecordPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    void error;
    return resolve(path);
  }
}

/** True when `candidate` resolves strictly inside `directory`. */
export function isPathInsideDirectory(directory: string, candidate: string): boolean {
  const rel = relative(resolve(directory), resolve(candidate));
  if (rel.length === 0 || isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../');
}

export function validateRecordPath(
  fullPath: string,
  projectRoot: string,
  canonicalSessionDir: string
): PathCheck {
  try {
    const safePath = assertSafeDispatchRecordPath(fullPath, projectRoot);
    const canonical = canonicalRecordPath(safePath);
    if (!isPathInsideDirectory(canonicalSessionDir, canonical)) {
      return { ok: false, reason: 'record resolves outside the session directory' };
    }
    return { ok: true, path: canonical };
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
