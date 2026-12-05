/**
 * Session-scoped "this prerequisite is N/A" records for the commit leg.
 *
 * The tracked `.peaks/lint/backcompat-expired-acceptance.json` file is a
 * reviewed, repository-wide decision. It is the wrong place for a greenfield
 * project's per-session judgement that a soft artifact does not apply: editing
 * it makes every commit depend on a hand-edited JSON file, and two slices in one
 * session cannot hold different judgements.
 *
 * This store records that judgement under the session instead:
 * `.peaks/_runtime/<sid>/prereq-na/<rid>.json`. It covers ONLY the closed
 * back-compat windows; artifact existence and body checks stay hard (see
 * `backcompat-closed-windows.ts`, the only reader).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { isUnsafePathInput } from '../../shared/path-safety.js';
import { getSessionDir } from '../session/getSessionDir.js';
import { REQUEST_ID_PATTERN } from './request-id.js';

export type PrereqNaEntry = {
  readonly prereq: string;
  readonly reason: string;
  readonly recordedAt: string;
};

type PrereqNaStore = {
  readonly version: 1;
  readonly rid: string;
  readonly entries: readonly PrereqNaEntry[];
};

/** One refusal shape for a bad input, so the CLI can map it to one envelope code. */
export class PrereqNaInputError extends Error {}

function assertRid(rid: string): void {
  if (!REQUEST_ID_PATTERN.test(rid)) {
    throw new PrereqNaInputError(
      `Invalid request id: ${rid} (expected letters, digits, dots, underscores, or dashes)`
    );
  }
}

/** The store path; `getSessionDir` is the one session-segment guard. */
export function prereqNaPath(projectRoot: string, sessionId: string, rid: string): string {
  assertRid(rid);
  return join(getSessionDir(projectRoot, sessionId), 'prereq-na', `${rid}.json`);
}

function isEntry(value: unknown): value is PrereqNaEntry {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry['prereq'] === 'string' &&
    entry['prereq'].length > 0 &&
    typeof entry['reason'] === 'string' &&
    entry['reason'].length > 0 &&
    typeof entry['recordedAt'] === 'string' &&
    entry['recordedAt'].length > 0
  );
}

/** Read the store; a missing, malformed or unreadable file reads as no entries
 *  (fail closed: an unreadable record must never grant an N/A). */
export function readPrereqNa(
  projectRoot: string,
  sessionId: string,
  rid: string
): readonly PrereqNaEntry[] {
  const path = prereqNaPath(projectRoot, sessionId, rid);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (parsed === null || typeof parsed !== 'object') return [];
    const entries = (parsed as { entries?: unknown }).entries;
    if (!Array.isArray(entries) || !entries.every(isEntry)) return [];
    return entries;
  } catch {
    return [];
  }
}

/** Total variant for the gate: a bad id or an IO failure reads as no entries. */
export function readPrereqNaSafe(
  projectRoot: string,
  sessionId: string,
  rid: string
): readonly PrereqNaEntry[] {
  try {
    return readPrereqNa(projectRoot, sessionId, rid);
  } catch {
    return [];
  }
}

function writeStore(path: string, rid: string, entries: readonly PrereqNaEntry[]): void {
  const body: PrereqNaStore = { version: 1, rid, entries };
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  renameSync(tmp, path);
}

function assertPrereq(prereq: string): void {
  const trimmed = prereq.trim();
  if (trimmed.length === 0) {
    throw new PrereqNaInputError('--prereq must be a non-empty prerequisite path');
  }
  if (isUnsafePathInput(trimmed)) {
    throw new PrereqNaInputError(
      `Invalid prerequisite path: ${trimmed} (must be a relative artifact path)`
    );
  }
}

function assertReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    throw new PrereqNaInputError('--reason must be a non-empty explanation for the N/A');
  }
  return trimmed;
}

export function recordPrereqNa(args: {
  projectRoot: string;
  sessionId: string;
  rid: string;
  prereq: string;
  reason: string;
  now?: string;
}): { readonly path: string; readonly entries: readonly PrereqNaEntry[] } {
  assertPrereq(args.prereq);
  const reason = assertReason(args.reason);
  const prereq = args.prereq.trim();
  const path = prereqNaPath(args.projectRoot, args.sessionId, args.rid);
  const entries = readPrereqNaSafe(args.projectRoot, args.sessionId, args.rid).filter(
    (entry) => entry.prereq !== prereq
  );
  const next = [...entries, { prereq, reason, recordedAt: args.now ?? new Date().toISOString() }];
  writeStore(path, args.rid, next);
  return { path, entries: next };
}

export function withdrawPrereqNa(args: {
  projectRoot: string;
  sessionId: string;
  rid: string;
  prereq: string;
}): {
  readonly path: string;
  readonly removed: boolean;
  readonly entries: readonly PrereqNaEntry[];
} {
  assertPrereq(args.prereq);
  const prereq = args.prereq.trim();
  const path = prereqNaPath(args.projectRoot, args.sessionId, args.rid);
  const entries = readPrereqNaSafe(args.projectRoot, args.sessionId, args.rid);
  const next = entries.filter((entry) => entry.prereq !== prereq);
  const removed = next.length !== entries.length;
  if (next.length === 0) {
    rmSync(path, { force: true });
  } else if (removed) {
    writeStore(path, args.rid, next);
  }
  return { path, removed, entries: next };
}
