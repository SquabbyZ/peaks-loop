// src/services/session/session-listing.ts
//
// Enumerates session directories at the canonical runtime home and the legacy
// top-level location, de-duplicated and filtered to the session-id shape.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { getSessionMeta } from './session-meta-store.js';
import type { SessionMeta } from './session-manager-types.js';

/** The session directory naming convention. */
const SESSION_ID_RE = /^\d{4}-\d{2}-\d{2}-session-[a-f0-9]+$/;

/** Directory names under one root, or an empty list when it cannot be read. */
function listSessionDirectoryNames(root: string): string[] {
  if (!existsSync(root)) return [];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** Candidate names, canonical home first, then the legacy top-level location. */
function collectSessionNames(projectRoot: string): string[] {
  return [
    ...listSessionDirectoryNames(defaultStateRoot(projectRoot)),
    ...listSessionDirectoryNames(join(projectRoot, '.peaks'))
  ];
}

/**
 * List all session directories with their metadata, sorted by sessionId
 * descending (most recent first). A directory without a readable meta file is
 * reported with an empty `createdAt`.
 */
export function listSessionMetas(projectRoot: string): SessionMeta[] {
  const seen = new Set<string>();
  const result: SessionMeta[] = [];
  for (const name of collectSessionNames(projectRoot)) {
    if (!SESSION_ID_RE.test(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const meta = getSessionMeta(projectRoot, name);
    result.push(meta ?? { sessionId: name, projectRoot, createdAt: '' });
  }
  result.sort((a, b) => b.sessionId.localeCompare(a.sessionId));
  return result;
}

/**
 * List all session directory names, sorted ascending by date. Same two roots
 * and the same de-duplication as `listSessionMetas`.
 */
export function listSessions(projectRoot: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of collectSessionNames(projectRoot)) {
    if (!SESSION_ID_RE.test(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result.sort().reverse();
}
