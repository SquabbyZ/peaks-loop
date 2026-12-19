/**
 * Path containment for QA report accounting (`peaks qa report-audit`).
 *
 * Every read and write target must stay strictly inside the canonical
 * `<projectRoot>/.peaks/_runtime/<sessionId>/qa/` directory. Symlinks and
 * junctions on any existing component (including the leaf) are refused,
 * fail-closed.
 */

import { lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { isInsidePath, stablePath } from '../../shared/path-utils.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';

export class QaReportPathError extends Error {
  readonly code = 'QA_REPORT_AUDIT_UNSAFE_PATH';

  constructor(message: string) {
    super(message);
    this.name = 'QaReportPathError';
  }
}

interface LstatInfo {
  readonly exists: boolean;
  readonly symlink: boolean;
}

interface StableInfo {
  readonly ok: boolean;
  readonly path: string;
}

/** Refuse a session id or rid that is not one safe path segment. */
export function assertSingleSegment(value: string, label: string): void {
  const safe = value.length > 0 && !isUnsafePathInput(value) && !value.includes('/');
  if (!safe) {
    throw new QaReportPathError(`Invalid ${label}: ${value} (must be a single path segment)`);
  }
}

function lstatOrNone(path: string): LstatInfo {
  try {
    return { exists: true, symlink: lstatSync(path).isSymbolicLink() };
  } catch {
    return { exists: false, symlink: false };
  }
}

function stableOrNone(path: string): StableInfo {
  try {
    return { ok: true, path: stablePath(path) };
  } catch {
    return { ok: false, path: '' };
  }
}

function relativeUnderQa(
  projectRoot: string,
  sessionId: string,
  absTarget: string
): readonly string[] | null {
  const expected = resolve(projectRoot, '.peaks', '_runtime', sessionId, 'qa');
  const rel = relative(expected, resolve(absTarget));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  const parts = rel.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts : null;
}

function hasSymlinkComponent(projectRoot: string, absTarget: string): boolean {
  const root = resolve(projectRoot);
  const rel = relative(root, resolve(absTarget));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return true;
  let current = root;
  for (const segment of rel.split(/[\\/]/)) {
    if (segment.length === 0) continue;
    current = join(current, segment);
    if (lstatOrNone(current).symlink) return true;
  }
  return false;
}

/** True when `absTarget` is strictly inside the session qa dir with no links. */
export function isSafeQaTarget(projectRoot: string, sessionId: string, absTarget: string): boolean {
  if (relativeUnderQa(projectRoot, sessionId, absTarget) === null) return false;
  if (hasSymlinkComponent(projectRoot, absTarget)) return false;
  const rootStable = stableOrNone(projectRoot);
  const targetStable = stableOrNone(absTarget);
  if (!rootStable.ok || !targetStable.ok || targetStable.path.length === 0) return false;
  const expected = resolve(rootStable.path, '.peaks', '_runtime', sessionId, 'qa');
  return targetStable.path !== expected && isInsidePath(targetStable.path, expected);
}

/** Validated absolute path for `qa/report-audit-<rid>.json`; throws on escape. */
export function assertSafeQaAuditTarget(
  projectRoot: string,
  sessionId: string,
  rid: string
): string {
  assertSingleSegment(sessionId, 'session id');
  assertSingleSegment(rid, 'rid');
  const target = join(
    resolve(projectRoot),
    '.peaks',
    '_runtime',
    sessionId,
    'qa',
    `report-audit-${rid}.json`
  );
  if (!isSafeQaTarget(projectRoot, sessionId, target)) {
    throw new QaReportPathError(`Audit report path escapes the session qa directory: ${target}`);
  }
  const stat = lstatOrNone(target);
  if (stat.exists && stat.symlink) {
    throw new QaReportPathError(`Audit report path must not be a symlink or junction: ${target}`);
  }
  return target;
}
