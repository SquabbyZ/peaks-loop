/**
 * Session binding bridge — outer-session-id resolution.
 *
 * Resolves the outer (Claude Code / Trae / IDE) session id from the environment,
 * falling back to the per-project cache written by the SessionStart hook. Extracted
 * from `session-binding-bridge.ts` so that module stays under the raw-line cap; the
 * public surface is re-exported from the parent module.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

// outer (Claude Code / Trae / IDE) session id. Written by the
// SessionStart hook via `peaks outer-cache write` so that peaks CLI
// sub-processes (which do NOT inherit CLAUDE_CODE_SESSION_ID) can still
// resolve the current outer session. Lives under the gitignored
// `.peaks/_runtime/` tree, so no .gitignore change is required.
const OUTER_SESSION_CACHE_FILE = '.outer-session-cache.json';

// every non-throw `getCurrentOuterSessionId` call. The 4th rotation
// guard in `ensureSessionWithRotation` short-circuits when both
// `currentOuterSessionId` and `boundOuter` equal the last-resolved
// value in this process — a common case for long-running presence-
// lease writers that re-resolve the outer session id within the same
// process. Each CLI invocation is a fresh process, so this guard is
// per-invocation and cannot leak across processes.
let lastResolvedOuter: { value: string | undefined; resolvedAt: number } | null = null;

function nonEmpty(value: string | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Read the outer session id from the per-project cache file. Any IO error, a
 * malformed JSON body or a non-string `outerSessionId` field is treated as a
 * cache miss — never throw.
 */
function readOuterSessionCache(projectRoot: string): string | undefined {
  const cachePath = join(defaultStateRoot(projectRoot), OUTER_SESSION_CACHE_FILE);
  if (!existsSync(cachePath)) return undefined;
  try {
    const raw = readFileSync(cachePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return undefined;
    const outer = (parsed as { outerSessionId?: unknown }).outerSessionId;
    return nonEmpty(typeof outer === 'string' ? outer : undefined);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // fall through — file missing / malformed JSON / IO error → undefined
    return undefined;
  }
}

export function getCurrentOuterSessionId(projectRoot?: string): string | undefined {
  // as a sub-process of Claude Code (or any IDE that does not export
  // CLAUDE_CODE_SESSION_ID into the child env), the env vars above are
  // undefined. Fall back to the per-project file cache written by the
  // SessionStart hook via `peaks outer-cache write`. The file lives
  // under `.peaks/_runtime/` (gitignored) so no .gitignore change is
  // required.
  const resolved =
    nonEmpty(process.env.PEAKS_OUTER_SESSION_ID) ??
    nonEmpty(process.env.CLAUDE_CODE_SESSION_ID) ??
    (projectRoot === undefined ? undefined : readOuterSessionCache(projectRoot));
  // Record the resolved value on every non-throw call (env hit,
  // cache hit, or undefined fallback). The 4th rotation guard reads
  // this field to short-circuit same-process re-resolves.
  lastResolvedOuter = { value: resolved, resolvedAt: Date.now() };
  return resolved;
}

/** The value recorded by the most recent `getCurrentOuterSessionId` call. */
export function getLastResolvedOuterValue(): string | undefined {
  return lastResolvedOuter?.value;
}

/**
 * Test-only seam: reset the module-scoped `lastResolvedOuter` so
 * individual tests start with a clean slate. NOT exported as part
 * of the public API; marked TODO(g2) for the v2.14.0 grace window.
 */
export function _resetLastResolvedOuterForTest(): void {
  lastResolvedOuter = null;
}
