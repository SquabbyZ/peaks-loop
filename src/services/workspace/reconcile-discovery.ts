/**
 * Session discovery + canonical-session selection for `peaks workspace reconcile`.
 *
 * Split out of `reconcile-service.ts`. Discovery scans both the canonical
 * `.peaks/_runtime/<sid>/` home and the legacy top-level `.peaks/<sid>/`
 * layout (the canonical home wins); selection is the documented 4-tier
 * heuristic.
 */
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import type { ReconcileResult, SessionEntry } from './reconcile-types.js';

const SESSION_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-session-[a-f0-9]+$/;
const META_FILE = 'session.json';

type CanonicalSource = Exclude<ReconcileResult['canonicalSource'], null>;

export type CanonicalPick = { sessionId: string; source: CanonicalSource };

/**
 * Walk the project root's `.peaks/` directory and return an entry per
 * session dir matching the standard naming pattern, sorted by name ascending
 * (the date prefix dominates the lexicographic order).
 *
 * `lastActivity` is the mtime of the inner `session.json` (or null when it is
 * missing); `artifactCount` counts the files under the dir excluding it.
 */
export function discoverSessions(projectRoot: string): SessionEntry[] {
  const runtimeRoot = defaultStateRoot(projectRoot);
  const peaksRoot = join(projectRoot, '.peaks');
  // `.peaks/_runtime/<sid>/`. The legacy top-level layout is
  // read for back-compat (one minor release) so pre-migration
  // trees keep working. Both are scanned; duplicates (same sid
  // in both homes) are de-duplicated with the canonical home
  // winning.
  const seen = new Set<string>();
  const entries: SessionEntry[] = [];

  const collect = (root: string): void => {
    if (!existsSync(root)) return;
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      return;
    }
    for (const name of names) {
      if (!SESSION_ID_PATTERN.test(name)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      scanSessionDir(root, name, entries);
    }
  };

  collect(runtimeRoot);
  collect(peaksRoot);

  entries.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return entries;
}

function scanSessionDir(peaksRoot: string, name: string, entries: SessionEntry[]): void {
  const dir = join(peaksRoot, name);
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return;
  }
  if (!stat.isDirectory()) return;

  const metaPath = join(dir, META_FILE);
  let lastActivity: number | null = null;
  if (existsSync(metaPath)) {
    try {
      lastActivity = statSync(metaPath).mtimeMs;
    } catch {
      lastActivity = null;
    }
  }

  let childNames: string[];
  try {
    childNames = readdirSync(dir);
  } catch {
    childNames = [];
  }
  let artifactCount = 0;
  for (const child of childNames) {
    if (child === META_FILE) continue;
    artifactCount += 1;
  }

  entries.push({ sessionId: name, path: dir, lastActivity, artifactCount });
}

/**
 * 4-tier canonical selection. Tiers evaluated in order; first one that
 * yields a session id wins.
 *
 *   1. active-skill sessionId, if it matches a real entry
 *   2. entry with the most recent `session.json` mtime
 *   3. entry with the most recent mtime of any file inside it
 *   4. entry whose dir name sorts last lexicographically
 */
export function pickCanonicalSession(
  entries: SessionEntry[],
  activeSkillSessionId: string | null
): CanonicalPick | null {
  if (entries.length === 0) return null;
  return (
    pickByActiveSkill(entries, activeSkillSessionId) ??
    pickByLatestSessionJson(entries) ??
    pickByNewestFile(entries) ??
    pickByDirName(entries)
  );
}

function pickByActiveSkill(
  entries: SessionEntry[],
  activeSkillSessionId: string | null
): CanonicalPick | null {
  if (activeSkillSessionId === null) return null;
  const hit = entries.find((e) => e.sessionId === activeSkillSessionId);
  return hit !== undefined ? { sessionId: hit.sessionId, source: 'active-skill' } : null;
}

function pickByLatestSessionJson(entries: SessionEntry[]): CanonicalPick | null {
  let best: { sessionId: string; lastActivity: number } | null = null;
  for (const e of entries) {
    if (e.lastActivity === null) continue;
    if (best === null || e.lastActivity > best.lastActivity) {
      best = { sessionId: e.sessionId, lastActivity: e.lastActivity };
    }
  }
  return best !== null ? { sessionId: best.sessionId, source: 'latest-session-json-mtime' } : null;
}

function pickByNewestFile(entries: SessionEntry[]): CanonicalPick | null {
  let best: { sessionId: string; path: string } | null = null;
  let bestMtime = -Infinity;
  for (const e of entries) {
    const mtime = newestMtimeRecursive(e.path);
    if (mtime === null) continue;
    if (mtime > bestMtime) {
      bestMtime = mtime;
      best = { sessionId: e.sessionId, path: e.path };
    }
  }
  return best !== null ? { sessionId: best.sessionId, source: 'latest-any-file-mtime' } : null;
}

function pickByDirName(entries: SessionEntry[]): CanonicalPick | null {
  const sortedAsc = [...entries].sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  const last = sortedAsc[sortedAsc.length - 1];
  return last !== undefined ? { sessionId: last.sessionId, source: 'dir-name-sort' } : null;
}

function newestMtimeRecursive(dirPath: string): number | null {
  let best: number | null = null;
  const stack: string[] = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let names: string[];
    try {
      names = readdirSync(current);
    } catch {
      continue;
    }
    for (const name of names) {
      const childPath = join(current, name);
      let stat;
      try {
        stat = statSync(childPath);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        stack.push(childPath);
        continue;
      }
      if (stat.mtimeMs > (best ?? -Infinity)) {
        best = stat.mtimeMs;
      }
    }
  }
  return best;
}
