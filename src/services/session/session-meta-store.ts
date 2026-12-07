// src/services/session/session-meta-store.ts
//
// The per-session `session.json` metadata file: read, write, and the partial
// update used by skill / mode / gate writers. The project-level binding lives
// in the binding-file sibling.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryParseJson } from '../../shared/json-parse.js';
import { SessionFileSchema } from './session-file-schema.js';
import { getSessionDir, tryGetSessionDir } from './getSessionDir.js';
import type { SessionMeta } from './session-manager-types.js';

const META_FILE = 'session.json';

function getMetaFilePath(projectRoot: string, sessionId: string): string | null {
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  return resolved.ok ? join(resolved.dir, META_FILE) : null;
}

type MetaRead = { readonly meta: SessionMeta | null };

function readMetaAt(metaPath: string): MetaRead {
  try {
    const parsed = tryParseJson(readFileSync(metaPath, 'utf8'), SessionFileSchema);
    return { meta: parsed.ok ? parsed.value : null };
  } catch {
    return { meta: null };
  }
}

function readSessionMeta(projectRoot: string, sessionId: string): SessionMeta | null {
  const metaPath = getMetaFilePath(projectRoot, sessionId);
  if (metaPath === null || !existsSync(metaPath)) return null;
  return readMetaAt(metaPath).meta;
}

function writeSessionMeta(projectRoot: string, sessionId: string, meta: SessionMeta): void {
  const metaDir = getSessionDir(projectRoot, sessionId);
  if (!existsSync(metaDir)) {
    mkdirSync(metaDir, { recursive: true });
  }
  writeFileSync(join(metaDir, META_FILE), JSON.stringify(meta, null, 2), 'utf8');
}

/**
 * Read metadata for a specific session directory. Returns null if the session
 * directory or its `session.json` does not exist.
 */
export function getSessionMeta(projectRoot: string, sessionId: string): SessionMeta | null {
  return readSessionMeta(projectRoot, sessionId);
}

/**
 * Write or update metadata for a session. Fields besides sessionId, createdAt
 * and projectRoot are merged on top of the current meta (partial update).
 */
export function setSessionMeta(
  projectRoot: string,
  sessionId: string,
  partial: Partial<Omit<SessionMeta, 'sessionId' | 'createdAt' | 'projectRoot'>>
): SessionMeta {
  const existing = readSessionMeta(projectRoot, sessionId);
  const now = new Date().toISOString();

  const meta: SessionMeta = existing
    ? { ...existing, ...partial, lastActivity: now }
    : {
        sessionId,
        projectRoot,
        createdAt: now,
        ...partial,
        lastActivity: now
      };

  writeSessionMeta(projectRoot, sessionId, meta);
  return meta;
}

/** Set the display title for a session directory. */
export function setSessionTitle(
  projectRoot: string,
  sessionId: string,
  title: string
): SessionMeta {
  return setSessionMeta(projectRoot, sessionId, { title });
}
