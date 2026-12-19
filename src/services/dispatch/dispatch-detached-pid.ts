/**
 * Resolve a detached child's pid from
 * `<projectRoot>/.peaks/_runtime/<sid>/detached/<rid>/`. The vendor child writes
 * `status.json`; the supervisor writes a `pid` file at spawn. Both are read
 * because a build may have only one.
 *
 * Split out of `dispatch-liveness.ts` for the 300-raw-line cap; the judge
 * re-exports these names so every importer keeps its path.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { tryGetSessionDir } from '../session/getSessionDir.js';

export interface DetachedPidSignal {
  /** A real pid, or `null` when no pid could be read. */
  readonly pid: number | null;
  /** True when a detached signal file exists but is unparseable. */
  readonly unreadable: boolean;
}

export function readDetachedPidSignal(
  projectRoot: string,
  sessionId: string,
  requestId: string
): DetachedPidSignal {
  // The canonical session dir helper validates the caller-supplied id before
  // composing `.peaks/_runtime/<sid>`; an unreadable signal (never a pid) is
  // what a rejected value means to this resolver.
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  if (!resolved.ok) {
    return { pid: null, unreadable: true };
  }
  // A rejected requestId (path separators / `..`) resolves to "no pid" rather
  // than escaping the detached directory.
  if (requestId.length === 0 || requestId.includes('..') || /[\\/]/.test(requestId)) {
    return { pid: null, unreadable: false };
  }
  const dir = join(resolved.dir, 'detached', requestId);
  const statusFile = readPidFromStatusFile(join(dir, 'status.json'));
  if (statusFile.pid !== null) return statusFile;
  const pidFile = readNumericFile(join(dir, 'pid'));
  if (pidFile !== null) return { pid: pidFile, unreadable: false };
  return statusFile;
}

function readPidFromStatusFile(path: string): DetachedPidSignal {
  if (!existsSync(path)) return { pid: null, unreadable: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { pid: null, unreadable: true };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { pid: null, unreadable: true };
  }
  const pid = (parsed as Record<string, unknown>)['pid'];
  return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0
    ? { pid, unreadable: false }
    : { pid: null, unreadable: false };
}

/**
 * A pid file's value, or `null` when it is absent, malformed or out of range.
 * Only a trimmed all-digit string that parses to a positive safe integer is
 * accepted: floats (`1.5`), suffixed garbage (`123abc`) and overflows are
 * rejected instead of being truncated by `parseInt`.
 */
function readNumericFile(path: string): number | null {
  if (!existsSync(path)) return null;
  try {
    const text = readFileSync(path, 'utf8').trim();
    if (!/^\d+$/.test(text)) return null;
    const parsed = Number(text);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  } catch (error) {
    void error;
    return null;
  }
}
