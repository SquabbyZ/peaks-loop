// src/services/exec/exec-daemon-session.ts
//
// Lightweight replica of the session-id resolution the exec service performs
// (`getSessionIdCanonical`), used only by the fast-path client to pick the
// daemon socket. It reuses the vendor-neutral caller projection and the shared
// project-root comparison, but reads the binding JSON with plain fs instead of
// the zod-backed session module graph (which costs ~100 ms of startup).
//
// Correctness is not trusted to this replica: the daemon resolves the session
// id with the canonical service and rejects a request whose id disagrees, so a
// drift degrades to the in-process path instead of running in the wrong session.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { defaultStateRoot } from 'peaks-loop-workspace-runtime';

import { projectRootsMatch } from '../../shared/path-utils.js';
import { resolveCallerProjection } from '../session/resolve-caller-id.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { EXEC_UNBOUND_SESSION_ID } from './exec-types.js';

type UnknownRecord = Record<string, unknown>;
type JsonRecordOutcome =
  { readonly ok: true; readonly record: UnknownRecord } | { readonly ok: false };
type CallerIdOutcome = { readonly ok: true; readonly callerId: string } | { readonly ok: false };

function readRecord(path: string): JsonRecordOutcome {
  if (!existsSync(path)) return { ok: false };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return { ok: false };
    return { ok: true, record: parsed as UnknownRecord };
  } catch (error: unknown) {
    // Unreadable/malformed binding JSON: the caller falls through to the
    // project binding, and the daemon's canonical session check rejects drift.
    void error;
    return { ok: false };
  }
}

function callerIdFor(projectRoot: string, env: NodeJS.ProcessEnv): CallerIdOutcome {
  try {
    const callerId = resolveCallerProjection({ projectRoot, env }).callerId;
    return callerId.length > 0 ? { ok: true, callerId } : { ok: false };
  } catch (error: unknown) {
    // PEAKS_CALLER_NOT_RESOLVED or a malformed caller env means "no caller
    // binding to trust"; resolution falls through to the project binding.
    void error;
    return { ok: false };
  }
}

function sessionDirExists(projectRoot: string, sessionId: string): boolean {
  try {
    return existsSync(getSessionDir(projectRoot, sessionId));
  } catch (error: unknown) {
    // A binding naming an unsafe/invalid session id is not a usable session.
    void error;
    return false;
  }
}

function callerBindingSessionId(projectRoot: string, callerId: string): string | null {
  const path = join(defaultStateRoot(projectRoot), 'callers', `${callerId}.json`);
  const read = readRecord(path);
  if (!read.ok) return null;
  const record = read.record;
  const peakSessionId = record['peakSessionId'];
  if (record['callerId'] !== callerId) return null;
  if (typeof peakSessionId !== 'string' || peakSessionId.length === 0) return null;
  if (typeof record['projectRoot'] !== 'string' || record['projectRoot'].length === 0) return null;
  return sessionDirExists(projectRoot, peakSessionId) ? peakSessionId : null;
}

function projectBindingSessionId(projectRoot: string): string | null {
  const canonicalPath = join(defaultStateRoot(projectRoot), 'session.json');
  const legacyPath = join(projectRoot, '.peaks', '.session.json');
  const read = readRecord(existsSync(canonicalPath) ? canonicalPath : legacyPath);
  if (!read.ok) return null;
  const record = read.record;
  const sessionId = record['sessionId'];
  const storedRoot = record['projectRoot'];
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  if (typeof storedRoot !== 'string' || storedRoot.length === 0) return null;
  const stored = resolve(projectRoot, storedRoot);
  if (!projectRootsMatch(stored, resolve(projectRoot, projectRoot))) return null;
  return sessionId;
}

/** The session id the exec service resolves for `projectRoot`, or `unbound`. */
export function resolveExecDaemonSessionId(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const caller = callerIdFor(projectRoot, env);
  if (caller.ok) {
    const bound = callerBindingSessionId(projectRoot, caller.callerId);
    if (bound !== null) return bound;
  }
  return projectBindingSessionId(projectRoot) ?? EXEC_UNBOUND_SESSION_ID;
}
