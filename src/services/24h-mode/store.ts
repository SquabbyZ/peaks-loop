/**
 * 24h mode persistence — atomic JSON snapshot under
 * `.peaks/_runtime/<sessionId>/24h-state.json`.
 *
 * the caller passes one (the CLI resolves it from `.peaks/_runtime/session.json`).
 * Writes use the temp-file + rename pattern so a crash mid-write never
 * leaves a half-written state file (atomic on POSIX, near-atomic on
 * Windows — same approach used by `session-checkpoint-service.ts`).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getSessionDir } from '../session/getSessionDir.js';
import {
  emptyAttempts,
  isDecisionKey,
  isState,
  type State,
  type State24hSnapshot
} from './state.js';

const STATE_FILENAME = '24h-state.json';

function statePath(projectRoot: string, sessionId: string): string {
  return join(getSessionDir(projectRoot, sessionId), STATE_FILENAME);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * A driver id is a non-blank string. An empty or whitespace-only value written
 * by an older reader reads as "no driver", so it cannot deadlock state changes.
 */
function nonBlankString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

interface ValidatedSnapshotFields {
  state: State;
  enteredAt: string;
  enteredFrom: State | null;
  activeSlices: string[];
  monotonicGuards: number;
  autoCompactCount: number;
  checkpoints: number;
  lastCheckpointAt: string | null;
  exitCondition: string | null;
}

type IdentityFields = Pick<
  ValidatedSnapshotFields,
  'state' | 'enteredAt' | 'enteredFrom' | 'activeSlices'
>;
type NumericFields = Pick<
  ValidatedSnapshotFields,
  'monotonicGuards' | 'autoCompactCount' | 'checkpoints' | 'lastCheckpointAt' | 'exitCondition'
>;

/** Validate the state-machine identity fields; throws `24H_STATE_INVALID` on drift. */
function validateIdentityFields(raw: Record<string, unknown>): IdentityFields {
  if (typeof raw['state'] !== 'string' || !isState(raw['state'])) {
    throw new Error(
      `24H_STATE_INVALID: state must be one of IDLE|BRAINSTORM|USER_CONFIRM|24H_ACTIVE|WAITING_USER|HANDOFF (got ${JSON.stringify(raw['state'])})`
    );
  }
  if (typeof raw['enteredAt'] !== 'string') {
    throw new Error('24H_STATE_INVALID: enteredAt must be an ISO string');
  }
  if (
    raw['enteredFrom'] !== null &&
    (typeof raw['enteredFrom'] !== 'string' || !isState(raw['enteredFrom']))
  ) {
    throw new Error('24H_STATE_INVALID: enteredFrom must be a State or null');
  }
  if (
    !Array.isArray(raw['activeSlices']) ||
    !raw['activeSlices'].every((s) => typeof s === 'string')
  ) {
    throw new Error('24H_STATE_INVALID: activeSlices must be string[]');
  }
  return {
    state: raw['state'],
    enteredAt: raw['enteredAt'],
    enteredFrom: raw['enteredFrom'],
    activeSlices: raw['activeSlices']
  };
}

function requireIntegerField(raw: Record<string, unknown>, key: string, message: string): number {
  const value = raw[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(message);
  }
  return value;
}

function requireNullableStringField(
  raw: Record<string, unknown>,
  key: string,
  message: string
): void {
  if (raw[key] !== null && typeof raw[key] !== 'string') {
    throw new Error(message);
  }
}

function requireOptionalStringField(
  raw: Record<string, unknown>,
  key: string,
  message: string
): void {
  const value = raw[key];
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new Error(message);
  }
}

/** Validate the counter/nullable scalar fields; throws `24H_STATE_INVALID` on drift. */
function validateNumericFields(raw: Record<string, unknown>): NumericFields {
  const monotonicGuards = requireIntegerField(
    raw,
    'monotonicGuards',
    '24H_STATE_INVALID: monotonicGuards must be a non-negative integer'
  );
  const autoCompactCount = requireIntegerField(
    raw,
    'autoCompactCount',
    '24H_STATE_INVALID: autoCompactCount must be a non-negative integer'
  );
  const checkpoints = requireIntegerField(
    raw,
    'checkpoints',
    '24H_STATE_INVALID: checkpoints must be a non-negative integer'
  );
  requireNullableStringField(
    raw,
    'lastCheckpointAt',
    '24H_STATE_INVALID: lastCheckpointAt must be ISO string or null'
  );
  requireNullableStringField(
    raw,
    'exitCondition',
    '24H_STATE_INVALID: exitCondition must be string or null'
  );
  requireOptionalStringField(raw, 'driver', '24H_STATE_INVALID: driver must be string or null');
  requireOptionalStringField(
    raw,
    'driverSince',
    '24H_STATE_INVALID: driverSince must be ISO string or null'
  );
  return {
    monotonicGuards,
    autoCompactCount,
    checkpoints,
    lastCheckpointAt: raw['lastCheckpointAt'] as string | null,
    exitCondition: raw['exitCondition'] as string | null
  };
}

/** Validate every required scalar field; throws `24H_STATE_INVALID` on drift. */
function validateSnapshotFields(raw: Record<string, unknown>): ValidatedSnapshotFields {
  const identity = validateIdentityFields(raw);
  const numeric = validateNumericFields(raw);
  return { ...identity, ...numeric };
}

function coerceAttempts(raw: Record<string, unknown>): Record<string, number> {
  const rawAttempts = raw['attempts'];
  if (!isPlainObject(rawAttempts)) {
    throw new Error('24H_STATE_INVALID: attempts must be an object');
  }
  const attempts = emptyAttempts();
  for (const [k, v] of Object.entries(rawAttempts)) {
    if (!isDecisionKey(k)) {
      throw new Error(`24H_STATE_INVALID: attempts has unknown key ${k}`);
    }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      throw new Error(`24H_STATE_INVALID: attempts.${k} must be a non-negative integer`);
    }
    attempts[k] = v;
  }
  return attempts;
}

function coerceSnapshot(raw: unknown): State24hSnapshot {
  if (!isPlainObject(raw)) {
    throw new Error('24H_STATE_INVALID: root must be an object');
  }
  const fields = validateSnapshotFields(raw);
  const attempts = coerceAttempts(raw);
  // `...raw` first, so a field this version does not know is carried through a
  // read/rewrite instead of being silently dropped. The known fields below are
  // the validated/coerced values and always win.
  return {
    ...raw,
    ...fields,
    attempts,
    driver: nonBlankString(raw['driver']),
    driverSince: nonBlankString(raw['driverSince'])
  };
}

export function emptySnapshot(now: Date = new Date()): State24hSnapshot {
  return {
    state: 'IDLE',
    enteredAt: now.toISOString(),
    enteredFrom: null,
    activeSlices: [],
    monotonicGuards: 0,
    autoCompactCount: 0,
    checkpoints: 0,
    lastCheckpointAt: null,
    attempts: emptyAttempts(),
    exitCondition: null,
    driver: null,
    driverSince: null
  };
}

/**
 * Whether a snapshot file exists for this session. `read24hState` answers an
 * absent file with an empty snapshot (so the state machine has a starting
 * point); a report that must distinguish "no run yet" from "IDLE" reads this
 * first.
 */
export function stateFileExists(projectRoot: string, sessionId: string): boolean {
  return existsSync(statePath(projectRoot, sessionId));
}

export function read24hState(projectRoot: string, sessionId: string): State24hSnapshot {
  const path = statePath(projectRoot, sessionId);
  if (!existsSync(path)) return emptySnapshot();
  const raw = readFileSync(path, 'utf8');
  return coerceSnapshot(JSON.parse(raw));
}

/**
 * Atomic write: temp file in the same directory, then rename. The
 * rename is a single syscall on POSIX and a single MoveFile on
 * Windows — a crash in between leaves the previous valid snapshot
 * intact. `fsync` on the temp file is omitted (we accept the
 * same weaker contract that `session-checkpoint-service.ts` uses)
 * because the state is reconstructible from the B3 attempt log.
 */
export function write24hState(
  projectRoot: string,
  sessionId: string,
  snapshot: State24hSnapshot
): { path: string } {
  const path = statePath(projectRoot, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  renameSync(tmp, path);
  return { path };
}

export const STATE_STORE_CONSTANTS = {
  STATE_FILENAME
} as const;
