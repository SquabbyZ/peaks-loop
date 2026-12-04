/**
 * The upstream setpoint of a slice declaration.
 *
 * A declaration may point at the idea brief it implements. The brief is frozen
 * as `{ path, sha256 }` at declaration time; a later re-read recomputes the
 * digest and reports visible drift instead of guessing. A declaration may also
 * record `none` with a reason, because "no upstream brief" is itself a decision
 * a later reader must be able to attribute.
 *
 * The resolver is the trust boundary: a path is resolved against the project
 * root, a traversal or a non-POSIX shape is refused, and the real path must
 * still be inside the project, so a symlink cannot point the frozen bytes at a
 * file the project does not own.
 */

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { isWindows } from '../../shared/platform.js';
import {
  isInsidePath,
  isWindowsAbsolutePath,
  normalizePath,
  stableRealPath
} from '../../shared/path-utils.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import type { SetpointRef } from './slice-declaration.js';

export type SetpointErrorCode =
  | 'EMPTY_SETPOINT_PATH'
  | 'MISSING_SETPOINT_REASON'
  | 'SETPOINT_MISSING'
  | 'SETPOINT_NOT_A_FILE'
  | 'SETPOINT_OUTSIDE_PROJECT'
  | 'SETPOINT_UNSAFE';

export type SetpointRequest =
  | { readonly kind: 'brief'; readonly path: string }
  | { readonly kind: 'none'; readonly reason: string | undefined }
  | { readonly kind: 'absent' };

export type SetpointVerdict =
  | { readonly ok: true; readonly value: SetpointRef }
  | { readonly ok: false; readonly code: SetpointErrorCode; readonly message: string };

export type SetpointState = 'frozen' | 'changed' | 'none' | 'unset';

const SHA256 = /^[0-9a-f]{64}$/;

function refuse(code: SetpointErrorCode, message: string): SetpointVerdict {
  return { ok: false, code, message };
}

function realRootOf(projectRoot: string): string {
  try {
    return stableRealPath(projectRoot);
  } catch {
    // A root that cannot be canonicalized is used as resolved; the file's real
    // path is checked against it below either way.
    return resolve(projectRoot);
  }
}

/** The absolute candidate for a declared brief path, or a refusal. */
function candidatePath(projectRoot: string, rawPath: string): string | SetpointVerdict {
  const raw = rawPath.trim();
  if (raw.length === 0) {
    return refuse('EMPTY_SETPOINT_PATH', 'setpoint path must not be blank');
  }
  if (raw.includes('\0')) {
    return refuse('SETPOINT_UNSAFE', `setpoint path is unsafe: ${raw}`);
  }
  if (isWindowsAbsolutePath(raw)) {
    if (!isWindows) {
      return refuse('SETPOINT_UNSAFE', `setpoint path is unsafe: ${raw}`);
    }
    return resolve(raw);
  }
  if (isAbsolute(raw)) {
    return resolve(raw);
  }
  if (isUnsafePathInput(raw)) {
    return refuse('SETPOINT_UNSAFE', `setpoint path must stay inside the project: ${raw}`);
  }
  return resolve(projectRoot, raw);
}

function isSetpointVerdict(value: string | SetpointVerdict): value is SetpointVerdict {
  return typeof value !== 'string';
}

/** The `none` form: a non-blank reason or a refusal. */
function resolveNoneSetpoint(reason: string | undefined, declaredAt: string): SetpointVerdict {
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length === 0) {
    return refuse(
      'MISSING_SETPOINT_REASON',
      'setpoint none requires a non-blank --setpoint-reason'
    );
  }
  return { ok: true, value: { kind: 'none', reason: trimmed, declaredAt } };
}

/**
 * The brief form: resolve, contain, stat and hash the file.
 *
 * The stored path is repo-relative POSIX, even when the caller passed an
 * absolute path inside the project, so the reference survives a checkout.
 */
function resolveBriefSetpoint(
  projectRoot: string,
  path: string,
  declaredAt: string
): SetpointVerdict {
  const target = candidatePath(projectRoot, path);
  if (isSetpointVerdict(target)) return target;

  if (!isInsidePath(target, resolve(projectRoot))) {
    return refuse(
      'SETPOINT_OUTSIDE_PROJECT',
      `setpoint path must stay inside the project: ${path}`
    );
  }

  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(target);
  } catch {
    return refuse('SETPOINT_MISSING', `setpoint file not found: ${path}`);
  }
  if (!info.isFile()) {
    return refuse('SETPOINT_NOT_A_FILE', `setpoint path is not a file: ${path}`);
  }

  const realRoot = realRootOf(projectRoot);
  let realFile: string;
  try {
    realFile = stableRealPath(target);
  } catch {
    return refuse('SETPOINT_MISSING', `setpoint file cannot be resolved: ${path}`);
  }
  if (!isInsidePath(realFile, realRoot)) {
    return refuse(
      'SETPOINT_OUTSIDE_PROJECT',
      `setpoint path escapes the project through a link: ${path}`
    );
  }

  let content: Buffer;
  try {
    content = readFileSync(realFile);
  } catch {
    return refuse('SETPOINT_MISSING', `setpoint file cannot be read: ${path}`);
  }
  const sha256 = createHash('sha256').update(content).digest('hex');
  const storedPath = normalizePath(relative(realRoot, realFile));
  return { ok: true, value: { kind: 'brief', path: storedPath, sha256, declaredAt } };
}

/** Resolve the setpoint a declaration asks for. */
export function resolveSetpoint(
  projectRoot: string,
  request: SetpointRequest,
  declaredAt: string = new Date().toISOString()
): SetpointVerdict {
  if (request.kind === 'absent') {
    return refuse(
      'EMPTY_SETPOINT_PATH',
      'a setpoint is required: pass --setpoint <path> or --setpoint none --setpoint-reason <why>'
    );
  }
  if (request.kind === 'none') return resolveNoneSetpoint(request.reason, declaredAt);
  return resolveBriefSetpoint(projectRoot, request.path, declaredAt);
}

/** Two setpoint references that record the same decision. */
function sameSetpoint(left: SetpointRef, right: SetpointRef): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'brief' && right.kind === 'brief') return left.sha256 === right.sha256;
  if (left.kind === 'none' && right.kind === 'none') return left.reason === right.reason;
  return left.kind === 'unset';
}

/**
 * The history after a re-declaration: the previous setpoint is appended once
 * when it differs and is not already recorded. An unchanged setpoint appends
 * nothing, so replaying a declaration is not a change.
 */
export function appendSetpointHistory(
  previous: SetpointRef | undefined,
  history: readonly SetpointRef[],
  next: SetpointRef
): readonly SetpointRef[] {
  if (previous === undefined || previous.kind === 'unset') return history;
  if (sameSetpoint(previous, next)) return history;
  if (history.some((entry) => sameSetpoint(entry, previous))) return history;
  return [...history, previous];
}

/**
 * `frozen` means the brief's bytes still match the declaration. `changed` is
 * drift a reader must see, never a hard failure: the declaration itself is
 * still the recorded decision, and the reader decides what the edit means.
 */
export function deriveSetpointState(projectRoot: string, setpoint: SetpointRef): SetpointState {
  if (setpoint.kind === 'unset') return 'unset';
  if (setpoint.kind === 'none') return 'none';
  const current = resolveSetpoint(projectRoot, { kind: 'brief', path: setpoint.path });
  return current.ok && current.value.kind === 'brief' && current.value.sha256 === setpoint.sha256
    ? 'frozen'
    : 'changed';
}

/** The one-token label a human line carries: the path, `none`, or `unset`. */
export function setpointLabel(setpoint: SetpointRef): string {
  return setpoint.kind === 'brief' ? setpoint.path : setpoint.kind;
}

function isSetpointRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** A stored brief ref, or `undefined` when the shape does not match. */
function parseBriefSetpoint(record: Record<string, unknown>): SetpointRef | undefined {
  if (record.kind !== 'brief') return undefined;
  if (!isNonBlankString(record.path)) return undefined;
  if (typeof record.sha256 !== 'string' || !SHA256.test(record.sha256)) return undefined;
  if (!isNonBlankString(record.declaredAt)) return undefined;
  return {
    kind: 'brief',
    path: record.path,
    sha256: record.sha256,
    declaredAt: record.declaredAt
  };
}

/** A stored none ref, or `undefined` when the shape does not match. */
function parseNoneSetpoint(record: Record<string, unknown>): SetpointRef | undefined {
  if (record.kind !== 'none') return undefined;
  if (typeof record.reason !== 'string' || record.reason.trim().length === 0) return undefined;
  if (!isNonBlankString(record.declaredAt)) return undefined;
  return { kind: 'none', reason: record.reason, declaredAt: record.declaredAt };
}

/** Parse a stored setpoint; anything unrecognised reads as `unset`. */
export function parseSetpointRef(raw: unknown): SetpointRef {
  if (!isSetpointRecord(raw)) return { kind: 'unset' };
  return parseBriefSetpoint(raw) ?? parseNoneSetpoint(raw) ?? { kind: 'unset' };
}

/** Parse a stored history array, dropping entries that are not setpoint refs. */
export function parseSetpointHistory(raw: unknown): readonly SetpointRef[] {
  if (!Array.isArray(raw)) return [];
  const history: SetpointRef[] = [];
  for (const entry of raw) {
    const parsed = parseSetpointRef(entry);
    if (parsed.kind !== 'unset') history.push(parsed);
  }
  return history;
}
