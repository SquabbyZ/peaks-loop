/**
 * Session-id resolution for the presence writers and readers.
 *
 * The caller-first order keeps two IDE windows on one project apart: a binding
 * for THIS caller outranks the project-global file, which is last-writer-wins
 * and would otherwise route every window into the most recently initialised
 * session tree.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { tryParseJson } from '../../shared/json-parse.js';
import { getSessionId, getSessionMeta } from '../session/session-manager.js';
import { SessionIdentitySchema } from '../session/session-file-schema.js';
import { resolveProjectRoot } from './presence-lease-resolver.js';

const SESSION_FILE = 'session.json';
const SESSION_FILE_LEGACY = '.peaks/.session.json';

/**
 * The current outer session id, exposed by the harness through
 * `PEAKS_OUTER_SESSION_ID`, with `CLAUDE_CODE_SESSION_ID` as a Claude Code
 * fallback. Stamping it onto the presence file lets the status line tell whether
 * the recorded skill belongs to the live session (show it) or a previous one
 * (render idle).
 */
export function getCurrentOuterSessionId(): string | undefined {
  const peaks = process.env.PEAKS_OUTER_SESSION_ID;
  if (typeof peaks === 'string' && peaks.length > 0) return peaks;
  const claude = process.env.CLAUDE_CODE_SESSION_ID;
  if (typeof claude === 'string' && claude.length > 0) return claude;
  return undefined;
}

/**
 * Resolve the active peaks session id.
 *
 * Resolution order:
 *   1. The per-caller binding (via `getSessionId`) — the SAME source
 *      `peaks session info --active` resolves through.
 *   2. The project-global `.peaks/_runtime/session.json` (legacy:
 *      `.peaks/.session.json`).
 *   3. `null` when neither is present.
 *
 * Returns `null` when no session is bound. Never throws.
 */
export function getCurrentSessionId(projectRootOverride?: string): string | null {
  const projectRoot = resolveProjectRoot(projectRootOverride);
  // Caller-first: a binding for THIS caller outranks the project-global file.
  const callerBound = getSessionId(projectRoot);
  if (callerBound !== null) return callerBound;
  const sessionPath = resolve(defaultStateRoot(projectRoot), SESSION_FILE);
  const legacyPath = resolve(projectRoot, SESSION_FILE_LEGACY);
  // Back-compat window: prefer the canonical path; fall back to the legacy
  // `.peaks/.session.json` for one minor release.
  const pathToRead = existsSync(sessionPath) ? sessionPath : legacyPath;
  if (!existsSync(pathToRead)) return null;
  try {
    const parsed = tryParseJson(readFileSync(pathToRead, 'utf8'), SessionIdentitySchema);
    return parsed.ok ? parsed.value.sessionId : null;
  } catch (error: unknown) {
    // Missing or malformed session identity: report no session.
    void error;
    return null;
  }
}

/**
 * Look up the outer-session-id that was bound to the *current* peaks session,
 * i.e. the one written to the per-session `.peaks/_runtime/<sid>/session.json`.
 * This is the source of truth for "which outer session owns the in-flight peaks
 * session".
 *
 * Returns `undefined` if no peaks session is bound yet, or if the bound session
 * has no recorded outer session id (legacy sessions predating the contract).
 */
export function getBoundOuterSessionId(projectRootOverride?: string): string | undefined {
  const sessionId = getCurrentSessionId(projectRootOverride);
  if (sessionId === null) return undefined;
  const projectRoot = resolveProjectRoot(projectRootOverride);
  const meta = getSessionMeta(projectRoot, sessionId);
  if (meta === null) return undefined;
  return typeof meta.outerSessionId === 'string' && meta.outerSessionId.length > 0
    ? meta.outerSessionId
    : undefined;
}
