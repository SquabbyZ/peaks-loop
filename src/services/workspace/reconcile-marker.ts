/**
 * Single live `change/<canonicalSessionId>/` marker sync for
 * `peaks workspace reconcile`.
 *
 * Split out of `reconcile-service.ts`. The marker is an empty directory;
 * syncing removes every other entry under `.peaks/_runtime/change/` and
 * creates the canonical one when missing.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

/**
 * Sync the single `change/<canonicalSessionId>/` live marker under
 * `.peaks/_runtime/change/`. The marker is an EMPTY directory (no
 * per-change-id symlink layer to a single live marker so the
 * `change/` layer is a single sentinel — easy for the LLM to
 * navigate, easy for tests to assert on.
 *
 * Steps:
 *   1. Ensure `.peaks/_runtime/change/` exists.
 *   2. List its entries.
 *   3. Remove every entry whose name is NOT `<canonicalSessionId>/`
 *      (no-op for those whose name matches).
 *   4. If `<canonicalSessionId>/` is missing, create it (empty).
 *   5. Return the diff for telemetry.
 *
 * Path-traversal guards: the canonical session id is validated by
 * the caller (`SESSION_ID_PATTERN` in the session-manager helper).
 * The function only ever operates under the project-root-resolved
 * `.peaks/_runtime/change/` dir, so the resolved paths cannot
 * escape the project tree.
 *
 * @returns `{ removed, created, error }`:
 *   - `removed`: list of entry names that were deleted (e.g. `['<oldSid>/']`).
 *   - `created`: name of the new marker (e.g. `'<newSid>/'`) or null
 *     when the canonical marker already existed (no-op).
 *   - `error`: error message string or null.
 */
export function syncChangeMarker(
  projectRoot: string,
  canonicalSessionId: string
): { removed: string[]; created: string | null; error: string | null } {
  const root = resolve(projectRoot);
  const changeDir = join(defaultStateRoot(root), 'change');
  const removed: string[] = [];
  let created: string | null = null;
  let error: string | null = null;

  try {
    if (!existsSync(changeDir)) {
      mkdirSync(changeDir, { recursive: true });
    }
    const markerPath = join(changeDir, canonicalSessionId);
    let existingNames: string[] = [];
    try {
      existingNames = readdirSync(changeDir);
    } catch {
      existingNames = [];
    }
    for (const name of existingNames) {
      if (name === canonicalSessionId) continue;
      const stale = join(changeDir, name);
      try {
        rmSync(stale, { recursive: true, force: true });
        removed.push(name);
      } catch (e) {
        // Best-effort: a single un-deletable entry must not abort the
        // sync (the caller gets the rest of the diff).
        error = e instanceof Error ? e.message : String(e);
      }
    }
    if (!existsSync(markerPath)) {
      mkdirSync(markerPath, { recursive: true });
      created = canonicalSessionId;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  return { removed, created, error };
}
