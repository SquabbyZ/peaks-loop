/**
 * Action handlers for `peaks quality issue draft|authorize|publish|handoff`.
 *
 * A draft is always written. A publish writes to Feishu only when the recorded
 * authorization, the issue class and the explicit consent all agree. Handoff
 * returns one lane pick for a developer and a register-only action otherwise.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';
import { isInsidePath } from '../../shared/path-utils.js';
import { writeEvidence } from '../../services/quality/quality-evidence.js';
import { draftIssue } from '../../services/quality/quality-issue-draft.js';
import { publishIssue, recordAuthorization } from '../../services/quality/quality-issue-feishu.js';
import { draftMarkdown } from '../../services/quality/quality-issue-markdown.js';
import { routeIssue } from '../../services/quality/quality-issue-router.js';
import {
  ISSUE_DRAFT_SCHEMA,
  type IssueClass,
  type IssueDraft,
  type IssueFinding,
  type IssueRole
} from '../../services/quality/quality-issue-types.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

export type CommonOptions = { project?: string; json?: boolean };
export type DraftOptions = CommonOptions & {
  finding?: string;
  role?: string;
  release?: string;
  build?: string;
  environment?: string;
  evidence?: string[];
  screenshot?: string[];
};
export type AuthorizeOptions = CommonOptions & {
  board?: string;
  scope?: string;
  expires?: string;
  approvedBy?: string;
};
export type PublishOptions = CommonOptions & { draft?: string; consent?: boolean };
export type HandoffOptions = CommonOptions & { draft?: string; role?: string };

export const ROLES: readonly IssueRole[] = ['developer', 'tester', 'product', 'designer', 'ops'];
const FINGERPRINT_STEM = 12;

function projectFile(projectRoot: string, value: string): string {
  const root = resolve(projectRoot);
  const absolute = resolve(root, value);
  if (!isInsidePath(absolute, root)) {
    throw new QualityInputError(
      'QUALITY_ISSUE_PATH_UNSAFE',
      `${value} must stay inside the project`
    );
  }
  return absolute;
}

function roleOf(value: string | undefined): IssueRole {
  if (value !== undefined && ROLES.includes(value as IssueRole)) return value as IssueRole;
  throw new QualityInputError(
    'QUALITY_ISSUE_ROLE_INVALID',
    `--role must be one of: ${ROLES.join(', ')}`
  );
}

function isFinding(value: unknown): value is IssueFinding {
  if (typeof value !== 'object' || value === null) return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw['checkId'] === 'string' &&
    typeof raw['ruleId'] === 'string' &&
    (raw['severity'] === 'error' || raw['severity'] === 'warning') &&
    typeof raw['message'] === 'string'
  );
}

function readFinding(projectRoot: string, path: string): IssueFinding {
  try {
    const parsed: unknown = JSON.parse(readFileSync(projectFile(projectRoot, path), 'utf8'));
    if (!isFinding(parsed)) {
      throw new QualityInputError(
        'QUALITY_ISSUE_FINDING_INVALID',
        'the finding file needs checkId, ruleId, severity (error|warning) and message'
      );
    }
    return parsed;
  } catch (error) {
    if (error instanceof QualityInputError) throw error;
    throw new QualityInputError(
      'QUALITY_ISSUE_FINDING_UNREADABLE',
      `cannot read the finding file: ${getErrorMessage(error)}`
    );
  }
}

function readDraft(projectRoot: string, path: string): IssueDraft {
  try {
    const parsed: unknown = JSON.parse(readFileSync(projectFile(projectRoot, path), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('the draft is not a JSON object');
    }
    const draft = parsed as Partial<IssueDraft>;
    if (
      draft.schemaVersion !== ISSUE_DRAFT_SCHEMA ||
      typeof draft.fingerprint !== 'string' ||
      typeof draft.title !== 'string' ||
      typeof draft.issueClass !== 'string' ||
      typeof draft.defectAnalysis !== 'object' ||
      draft.defectAnalysis === null
    ) {
      throw new Error(`the file is not a ${ISSUE_DRAFT_SCHEMA} draft`);
    }
    return parsed as IssueDraft;
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_ISSUE_DRAFT_INVALID',
      `cannot read the draft: ${getErrorMessage(error)}`
    );
  }
}
function checkedPathValue(root: string, value: string): string {
  if (/^data:/i.test(value)) {
    throw new QualityInputError(
      'QUALITY_ISSUE_DATA_URI_REFUSED',
      '--evidence and --screenshot must be file paths, not data URIs'
    );
  }
  projectFile(root, value);
  return value;
}
function buildDraft(root: string, options: DraftOptions): { draft: IssueDraft; jsonPath: string } {
  const finding = readFinding(root, options.finding ?? '');
  const evidencePaths = (options.evidence ?? []).map((value) => checkedPathValue(root, value));
  const screenshots = (options.screenshot ?? []).map((value) => checkedPathValue(root, value));
  const draft = draftIssue({
    finding,
    role: roleOf(options.role),
    releaseId: options.release ?? 'local',
    buildId: options.build ?? null,
    environment: options.environment ?? 'local',
    evidencePaths,
    screenshots,
    now: new Date().toISOString()
  });
  const written = writeEvidence(
    root,
    `issue-${draft.fingerprint.slice(0, FINGERPRINT_STEM)}`,
    draft,
    draftMarkdown(draft)
  );
  return { draft, jsonPath: written.jsonPath };
}

export function runDraft(io: ProgramIO, options: DraftOptions): void {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    const { draft, jsonPath } = buildDraft(root, options);
    printResult(
      io,
      {
        ...ok('quality.issue.draft', { draft, evidencePath: jsonPath }),
        code: 'ISSUE_DRAFTED'
      },
      asJson
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.issue.draft',
        error instanceof QualityInputError ? error.code : 'QUALITY_ISSUE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

export function runAuthorize(io: ProgramIO, options: AuthorizeOptions): void {
  const asJson = options.json ?? false;
  const root = options.project ?? process.cwd();
  const scopes = (options.scope ?? '')
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);
  const recorded = recordAuthorization({
    projectRoot: root,
    boardId: options.board ?? '',
    scopes: scopes as IssueClass[],
    expiresAt: options.expires ?? '',
    approvedBy: options.approvedBy ?? '',
    now: new Date().toISOString()
  });
  if (!recorded.ok) {
    printResult(
      io,
      fail('quality.issue.authorize', 'QUALITY_ISSUE_AUTHORIZATION_INVALID', recorded.reason, {
        status: 'not-run'
      }),
      asJson
    );
    process.exitCode = 2;
    return;
  }
  printResult(
    io,
    {
      ...ok('quality.issue.authorize', { authorization: recorded.authorization }),
      code: 'ISSUE_AUTHORIZED'
    },
    asJson
  );
  process.exitCode = 0;
}

export async function runPublish(io: ProgramIO, options: PublishOptions): Promise<void> {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    if (options.draft === undefined) {
      throw new QualityInputError('QUALITY_ISSUE_DRAFT_REQUIRED', '--draft <path> is required');
    }
    const draft = readDraft(root, options.draft);
    const result = await publishIssue({
      projectRoot: root,
      draft,
      consent: options.consent === true,
      now: new Date().toISOString()
    });
    const published = result.status === 'published' || result.status === 'duplicate';
    printResult(
      io,
      published
        ? { ...ok('quality.issue.publish', result), code: result.reasonCode }
        : fail('quality.issue.publish', result.reasonCode, result.message, result),
      asJson
    );
    process.exitCode = published ? 0 : 2;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.issue.publish',
        error instanceof QualityInputError ? error.code : 'QUALITY_ISSUE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}

export function runHandoff(io: ProgramIO, options: HandoffOptions): void {
  const asJson = options.json ?? false;
  try {
    const root = options.project ?? process.cwd();
    const draft = options.draft === undefined ? null : readDraft(root, options.draft);
    const role = options.role === undefined ? draft?.role : roleOf(options.role);
    if (role === undefined) {
      throw new QualityInputError(
        'QUALITY_ISSUE_ROLE_REQUIRED',
        '--role or a draft with a role is required'
      );
    }
    const route = routeIssue(role);
    printResult(
      io,
      {
        ...ok('quality.issue.handoff', { route, draftPath: options.draft ?? null }),
        code: 'ISSUE_HANDOFF_READY'
      },
      asJson
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.issue.handoff',
        error instanceof QualityInputError ? error.code : 'QUALITY_ISSUE_ERROR',
        getErrorMessage(error),
        { status: 'not-run' }
      ),
      asJson
    );
    process.exitCode = 2;
  }
}
