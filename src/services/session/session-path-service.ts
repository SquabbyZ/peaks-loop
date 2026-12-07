// src/services/session/session-path-service.ts
//
// Path-shaped helpers over the current session directory: the directory
// itself, the session's `rd/project-scan.md`, and a predicate for its
// existence.

import { existsSync } from 'node:fs';
import { mkdir as mkdirAsync } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getSessionDir, tryGetSessionDir } from './getSessionDir.js';
import { ensureSession } from './session-binding-bridge.js';
import { readSessionFile } from './session-binding-file.js';

/**
 * Get the absolute path to the current session directory. Creates the session
 * if it doesn't exist.
 */
export async function getCurrentSessionDir(projectRoot: string): Promise<string> {
  const sessionId = await ensureSession(projectRoot);
  return getSessionDir(projectRoot, sessionId);
}

/**
 * Get the path to `rd/project-scan.md` for the current session. Creates the
 * session if it doesn't exist and creates the parent `rd/` directory on
 * demand.
 */
export async function getProjectScanPath(projectRoot: string): Promise<string> {
  const sessionId = await ensureSession(projectRoot);
  const scanPath = join(getSessionDir(projectRoot, sessionId), 'rd', 'project-scan.md');
  await mkdirAsync(dirname(scanPath), { recursive: true });
  return scanPath;
}

/**
 * Check if `rd/project-scan.md` exists for the current session.
 */
export function hasProjectScan(projectRoot: string): boolean {
  const info = readSessionFile(projectRoot);
  if (!info) return false;

  const resolved = tryGetSessionDir(projectRoot, info.sessionId);
  return resolved.ok && existsSync(join(resolved.dir, 'rd', 'project-scan.md'));
}
