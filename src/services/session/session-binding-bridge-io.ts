/**
 * Session binding bridge — filesystem helpers.
 *
 * The session binding file (`session.json`), its legacy fallback, and the
 * per-session meta write. Extracted from `session-binding-bridge.ts` so that
 * module stays under the raw-line cap. The helpers are private to the bridge
 * pair; nothing here is re-exported outside it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { projectRootsMatch, stableRealPath } from '../../shared/path-utils.js';
import { tryParseJson } from '../../shared/json-parse.js';
import { SessionBindingSchema, type SessionBinding } from './session-file-schema.js';
import { getSessionDir } from './getSessionDir.js';

const SESSION_FILE = 'session.json';
const LEGACY_SESSION_FILE = '.session.json';
const META_FILE = 'session.json';

/** Bytes of entropy in a generated session id's random suffix. */
const SESSION_ID_RANDOM_BYTES = 3;

export function getLegacySessionFilePath(projectRoot: string): string {
  return join(projectRoot, '.peaks', LEGACY_SESSION_FILE);
}

export function generateSessionId(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const date = `${year}-${month}-${day}`;
  const random = randomBytes(SESSION_ID_RANDOM_BYTES).toString('hex');
  return `${date}-session-${random}`;
}

export function getSessionFilePath(projectRoot: string): string {
  return join(defaultStateRoot(projectRoot), SESSION_FILE);
}

export function readSessionFile(projectRoot: string): SessionBinding | null {
  const sessionFile = getSessionFilePath(projectRoot);
  const legacyFile = getLegacySessionFilePath(projectRoot);
  const pathToRead = existsSync(sessionFile) ? sessionFile : legacyFile;
  if (!existsSync(pathToRead)) return null;

  try {
    const parsed = tryParseJson(readFileSync(pathToRead, 'utf8'), SessionBindingSchema);
    if (parsed.ok && projectRootsMatch(parsed.value.projectRoot, projectRoot)) {
      return parsed.value;
    }
    return null;
  } catch (error: unknown) {
    // Missing or malformed session file: treat as absent.
    void error;
    return null;
  }
}

export function writeSessionFile(
  projectRoot: string,
  info: { sessionId: string; createdAt: string; projectRoot: string }
): void {
  const sessionFile = getSessionFilePath(projectRoot);
  const dir = dirname(sessionFile);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  let canonicalProjectRoot: string;
  try {
    canonicalProjectRoot = stableRealPath(info.projectRoot);
  } catch {
    canonicalProjectRoot = info.projectRoot;
  }
  const canonicalInfo = { ...info, projectRoot: canonicalProjectRoot };
  writeFileSync(sessionFile, JSON.stringify(canonicalInfo, null, 2), 'utf8');
}

export function writeSessionMeta(
  projectRoot: string,
  sessionId: string,
  meta: {
    sessionId: string;
    projectRoot: string;
    createdAt: string;
    outerSessionId?: string;
    [k: string]: unknown;
  }
): void {
  const metaPath = join(getSessionDir(projectRoot, sessionId), META_FILE);
  const metaDir = dirname(metaPath);
  if (!existsSync(metaDir)) {
    mkdirSync(metaDir, { recursive: true });
  }
  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
}
