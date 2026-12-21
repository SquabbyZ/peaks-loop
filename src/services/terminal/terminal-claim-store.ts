// Mutual-exclusion claim store for peaks-loop terminals in one project.
//
// A claim is a file under `.peaks/_runtime/terminal-claims/<key>.json`. The
// read-modify-write cycle holds the shared-channel file lock, so two terminals
// racing for the same key cannot both win; a different holder is refused until
// the claim expires or the caller passes --take-over. Only the holder can
// release a claim.
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { withFileLockSync } from 'peaks-loop-shared-channel';

import { atomicWriteJson } from '../ide/shared/atomic-json.js';
import { resolveCallerProjection } from '../session/resolve-caller-id.js';
import { getSessionIdCanonical } from '../session/session-manager.js';
import { deriveTerminalId, isValidClaimKey } from './terminal-id.js';
import {
  DEFAULT_CLAIM_TTL_SECONDS,
  MAX_CLAIM_TTL_SECONDS,
  TERMINAL_CLAIMS_DIR,
  type ClaimListView,
  type ClaimResult,
  type ReleaseResult,
  type TerminalClaim,
  type TerminalClaimView,
  type TerminalHolder
} from './terminal-claim-types.js';

export type {
  ClaimErrorCode,
  ClaimListView,
  ClaimOutcome,
  ClaimResult,
  ReleaseResult,
  TerminalClaim,
  TerminalClaimView,
  TerminalHolder
} from './terminal-claim-types.js';
export {
  DEFAULT_CLAIM_TTL_SECONDS,
  MAX_CLAIM_TTL_SECONDS,
  TERMINAL_CLAIMS_DIR
} from './terminal-claim-types.js';

const SCHEMA_VERSION = 1;
const MS_PER_SECOND = 1000;

export function terminalClaimsDir(projectRoot: string): string {
  return join(defaultStateRoot(projectRoot), TERMINAL_CLAIMS_DIR);
}

/** Claim file path; throws on an unsafe key instead of joining it. */
export function terminalClaimPath(projectRoot: string, key: string): string {
  if (!isValidClaimKey(key)) {
    throw new Error(
      'Invalid claim key: use 1-80 letters, digits, ".", "_" or "-", starting alphanumeric'
    );
  }
  return join(terminalClaimsDir(projectRoot), `${key}.json`);
}

function isHolder(value: unknown): value is TerminalHolder {
  if (value === null || typeof value !== 'object') return false;
  const holder = value as Record<string, unknown>;
  return (
    typeof holder.terminalId === 'string' &&
    holder.terminalId.length > 0 &&
    (holder.callerId === null || typeof holder.callerId === 'string') &&
    (holder.sessionId === null || typeof holder.sessionId === 'string') &&
    typeof holder.pid === 'number'
  );
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isClaim(value: unknown): value is TerminalClaim {
  if (value === null || typeof value !== 'object') return false;
  const claim = value as Record<string, unknown>;
  return (
    claim.schemaVersion === SCHEMA_VERSION &&
    typeof claim.key === 'string' &&
    isHolder(claim.holder) &&
    isIsoDateString(claim.claimedAt) &&
    isIsoDateString(claim.renewedAt) &&
    isIsoDateString(claim.expiresAt) &&
    (claim.takenOverFrom === undefined || isHolder(claim.takenOverFrom))
  );
}

export function resolveCurrentHolder(projectRoot: string): TerminalHolder {
  let callerId: string | null = null;
  try {
    callerId = resolveCallerProjection({ projectRoot, env: process.env }).callerId;
  } catch (error) {
    void error;
    callerId = null;
  }
  let sessionId: string | null = null;
  try {
    sessionId = getSessionIdCanonical(projectRoot);
  } catch (error) {
    void error;
    sessionId = null;
  }
  return {
    terminalId: deriveTerminalId(process.env, process.ppid),
    callerId,
    sessionId,
    pid: process.pid
  };
}

/**
 * The identity two claims are compared by. A caller id (the Claude outer
 * session) is stable across commands in one terminal, so it outranks the pid;
 * a process without a caller id falls back to the derived terminal id.
 */
export function holderKey(holder: TerminalHolder): string {
  return holder.callerId !== null && holder.callerId.length > 0
    ? `caller:${holder.callerId}`
    : `terminal:${holder.terminalId}`;
}

export function describeHolder(holder: TerminalHolder): string {
  const caller = holder.callerId ?? 'no-caller';
  const session = holder.sessionId ?? 'no-session';
  return `caller ${caller}, session ${session}, terminal ${holder.terminalId}, pid ${holder.pid}`;
}

function readClaimFile(
  path: string
): { ok: true; claim: TerminalClaim | null } | { ok: false; reason: string } {
  if (!existsSync(path)) return { ok: true, claim: null };
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isClaim(parsed)) return { ok: false, reason: 'claim file is malformed' };
    return { ok: true, claim: parsed };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

function validateTtl(ttlSeconds: number): string | null {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_CLAIM_TTL_SECONDS) {
    return `ttl must be an integer between 1 and ${MAX_CLAIM_TTL_SECONDS} seconds`;
  }
  return null;
}

export interface ClaimOptions {
  readonly ttlSeconds?: number;
  readonly takeOver?: boolean;
  readonly now?: Date;
}

export function claimTerminalKey(
  projectRoot: string,
  key: string,
  options: ClaimOptions = {}
): ClaimResult {
  if (!isValidClaimKey(key)) {
    return { ok: false, code: 'INVALID_KEY', message: 'Invalid claim key', path: '' };
  }
  const ttlSeconds = options.ttlSeconds ?? DEFAULT_CLAIM_TTL_SECONDS;
  const ttlError = validateTtl(ttlSeconds);
  const path = terminalClaimPath(projectRoot, key);
  if (ttlError !== null) return { ok: false, code: 'INVALID_TTL', message: ttlError, path };
  return withFileLockSync(path, () => claimLocked({ projectRoot, key, path, ttlSeconds, options }));
}

interface LockedClaimInput {
  readonly projectRoot: string;
  readonly key: string;
  readonly path: string;
  readonly ttlSeconds: number;
  readonly options: ClaimOptions;
}

function claimLocked(input: LockedClaimInput): ClaimResult {
  const { path, key, options } = input;
  const read = readClaimFile(path);
  if (!read.ok) {
    return { ok: false, code: 'CORRUPT', message: `${path}: ${read.reason}`, path };
  }
  const now = options.now ?? new Date();
  const claimedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + input.ttlSeconds * MS_PER_SECOND).toISOString();
  const holder = resolveCurrentHolder(input.projectRoot);
  if (read.claim === null) {
    const claim: TerminalClaim = {
      schemaVersion: SCHEMA_VERSION,
      key,
      holder,
      claimedAt,
      renewedAt: claimedAt,
      expiresAt
    };
    atomicWriteJson(path, claim);
    return { ok: true, claim, outcome: 'claimed' };
  }
  const existing = read.claim;
  if (holderKey(existing.holder) === holderKey(holder)) {
    const renewed: TerminalClaim = { ...existing, holder, renewedAt: claimedAt, expiresAt };
    atomicWriteJson(path, renewed);
    return { ok: true, claim: renewed, outcome: 'renewed' };
  }
  const expired = Date.parse(existing.expiresAt) <= now.getTime();
  if (!expired && options.takeOver !== true) {
    return {
      ok: false,
      code: 'CONFLICT',
      message: `claim "${key}" is held by ${describeHolder(existing.holder)} until ${existing.expiresAt}`,
      path,
      existing
    };
  }
  const taken: TerminalClaim = {
    schemaVersion: SCHEMA_VERSION,
    key,
    holder,
    claimedAt,
    renewedAt: claimedAt,
    expiresAt,
    takenOverFrom: existing.holder
  };
  atomicWriteJson(path, taken);
  return { ok: true, claim: taken, outcome: 'took-over' };
}

export function releaseTerminalClaim(projectRoot: string, key: string): ReleaseResult {
  if (!isValidClaimKey(key)) {
    return { ok: false, code: 'INVALID_KEY', message: 'Invalid claim key', path: '' };
  }
  const path = terminalClaimPath(projectRoot, key);
  return withFileLockSync(path, () => {
    const read = readClaimFile(path);
    if (!read.ok) {
      return { ok: false, code: 'CORRUPT', message: `${path}: ${read.reason}`, path };
    }
    if (read.claim === null) {
      return { ok: false, code: 'NOT_FOUND', message: `no claim exists for "${key}"`, path };
    }
    const holder = resolveCurrentHolder(projectRoot);
    if (holderKey(read.claim.holder) !== holderKey(holder)) {
      return {
        ok: false,
        code: 'NOT_HELD',
        message: `claim "${key}" is held by ${describeHolder(read.claim.holder)}`,
        path,
        existing: read.claim
      };
    }
    unlinkSync(path);
    return { ok: true, key, released: true };
  });
}

export function listTerminalClaims(projectRoot: string, now: Date = new Date()): ClaimListView {
  const dir = terminalClaimsDir(projectRoot);
  const claims: TerminalClaimView[] = [];
  const warnings: string[] = [];
  if (!existsSync(dir)) return { claims, warnings };
  const entries = readdirSync(dir)
    .filter((entry) => entry.endsWith('.json'))
    .sort();
  for (const entry of entries) {
    const path = join(dir, entry);
    const read = readClaimFile(path);
    if (!read.ok) {
      warnings.push(`${entry}: ${read.reason}`);
      continue;
    }
    if (read.claim === null || `${read.claim.key}.json` !== entry) {
      warnings.push(`${entry}: claim key does not match the file name`);
      continue;
    }
    const expiresMs = Date.parse(read.claim.expiresAt);
    claims.push({
      ...read.claim,
      expired: expiresMs <= now.getTime(),
      remainingMs: Math.max(0, expiresMs - now.getTime())
    });
  }
  return { claims, warnings };
}
