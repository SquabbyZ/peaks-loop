/**
 * `src/services/observability/policy-commit-instant.ts`
 *
 * Resolve a tracked policy file's landing commit to a UTC whole-second
 * instant. One implementation is shared by the after-window probe (window
 * start) and `benchmark freeze --to-policy` (window end), so the two cannot
 * disagree about which commit lands a policy or how its time is spelled.
 */

import { execFileSync } from 'node:child_process';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
const ISO_DATE_LENGTH = 10;

export type PolicyCommitErrorCode = 'POLICY_COMMIT_INVALID_INSTANT';

export class PolicyCommitError extends Error {
  readonly code: PolicyCommitErrorCode;

  constructor(code: PolicyCommitErrorCode, message: string) {
    super(message);
    this.name = 'PolicyCommitError';
    this.code = code;
  }
}

function isIsoInstant(value: string): boolean {
  if (!ISO_DATE_ONLY.test(value) && !ISO_DATETIME.test(value)) return false;
  const [year, month, day] = value.slice(0, ISO_DATE_LENGTH).split('-');
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.toISOString().slice(0, ISO_DATE_LENGTH) === value.slice(0, ISO_DATE_LENGTH);
}

/** Normalise an ISO instant to UTC at whole-second precision. */
export function toUtcSeconds(value: string, label: string): string {
  if (!isIsoInstant(value)) {
    throw new PolicyCommitError(
      'POLICY_COMMIT_INVALID_INSTANT',
      `${label} must be an ISO 8601 instant (YYYY-MM-DD, or a date-time with Z or a numeric offset), received "${value}"`
    );
  }
  const ms = Date.parse(value.replace(/(T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2})$/, '$1:00'));
  if (!Number.isFinite(ms)) {
    throw new PolicyCommitError(
      'POLICY_COMMIT_INVALID_INSTANT',
      `${label} must be a real ISO 8601 instant, received "${value}"`
    );
  }
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.000Z$/, 'Z');
}

function gitLog(projectRoot: string, policy: string): string {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cI', '--', policy], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    })
      .toString('utf8')
      .trim();
  } catch {
    // Not a repository, or git could not run: no landing commit is recorded.
    return '';
  }
}

/**
 * The landing commit of `policy` as UTC seconds, or null when none is
 * recorded. Callers map null to their own named refusal.
 */
export function policyCommitInstant(projectRoot: string, policy: string): string | null {
  const raw = gitLog(projectRoot, policy);
  return raw.length === 0 ? null : toUtcSeconds(raw, 'the policy commit time');
}
