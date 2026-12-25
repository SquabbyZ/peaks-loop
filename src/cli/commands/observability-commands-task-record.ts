/**
 * `src/cli/commands/observability-commands-task-record.ts`
 *
 * `peaks observability task record` — validates the CLI options for one
 * task-level usage record and appends it to the session metrics stream.
 */

import { fail, ok } from 'peaks-loop-shared/result';

import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  TASK_KINDS,
  TASK_METHODS,
  TASK_OUTCOMES,
  TASK_USER_DECISIONS,
  emitTaskOutcomeEvent,
  normalizeTaskOutcomeDetail,
  type TaskOutcomeDetail,
  type TaskOutcome,
  type TaskUserDecision
} from '../../services/observability/task-outcome.js';
import {
  commitDerivationPatch,
  deriveTaskOutcomeFromCommit
} from '../../services/observability/task-outcome-git.js';
import { getSessionIdCanonical } from '../../services/session/session-manager.js';
import { resolveProjectRoot } from './observability-commands-queries.js';

export type TaskRecordOptions = {
  project?: string;
  session?: string;
  json?: boolean;
  kind: string;
  method: string;
  taskId?: string;
  templateId?: string;
  templateVersion?: string;
  scopes?: string;
  subapps?: string;
  sharedPackages?: string;
  pathPatterns?: string;
  filesChanged?: string;
  insertions?: string;
  deletions?: string;
  durationMs?: string;
  fixIterations?: string;
  turns?: string;
  testChanged?: boolean;
  testOutcome?: string;
  typecheckOutcome?: string;
  userDecision?: string;
  humanInterventions?: string;
  commit?: string;
  fromCommit?: string;
};

type MutableDetail = {
  taskKind: TaskOutcomeDetail['taskKind'];
  method: TaskOutcomeDetail['method'];
  taskId?: string;
  templateId?: string;
  templateVersion?: string;
  scopes?: readonly string[];
  subApps?: readonly string[];
  sharedPackages?: readonly string[];
  pathPatterns?: readonly string[];
  filesChanged?: number;
  insertions?: number;
  deletions?: number;
  testChanged?: boolean;
  durationMs?: number;
  fixIterations?: number;
  turns?: number;
  testOutcome?: TaskOutcome;
  typecheckOutcome?: TaskOutcome;
  userDecision?: TaskUserDecision;
  humanInterventions?: number;
  commit?: string;
};

function parseChoice<T extends string>(value: string, allowed: readonly T[], name: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`--${name} must be one of: ${allowed.join(', ')} (received "${value}")`);
  }
  return value as T;
}

function parseCount(raw: string | undefined, name: string): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`--${name} must be a non-negative integer (received "${raw}")`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`--${name} is outside the safe integer range`);
  }
  return value;
}

function parseList(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
  return values.length === 0 ? undefined : values;
}

function applyIdentity(detail: MutableDetail, options: TaskRecordOptions): void {
  if (options.taskId !== undefined) detail.taskId = options.taskId;
  if (options.templateId !== undefined) detail.templateId = options.templateId;
  if (options.templateVersion !== undefined) detail.templateVersion = options.templateVersion;
  if (options.commit !== undefined) detail.commit = options.commit;
}

function applyLists(detail: MutableDetail, options: TaskRecordOptions): void {
  const scopes = parseList(options.scopes);
  if (scopes !== undefined) detail.scopes = scopes;
  const subApps = parseList(options.subapps);
  if (subApps !== undefined) detail.subApps = subApps;
  const sharedPackages = parseList(options.sharedPackages);
  if (sharedPackages !== undefined) detail.sharedPackages = sharedPackages;
  const pathPatterns = parseList(options.pathPatterns);
  if (pathPatterns !== undefined) detail.pathPatterns = pathPatterns;
}

function applyNumbers(detail: MutableDetail, options: TaskRecordOptions): void {
  const filesChanged = parseCount(options.filesChanged, 'files-changed');
  if (filesChanged !== undefined) detail.filesChanged = filesChanged;
  const insertions = parseCount(options.insertions, 'insertions');
  if (insertions !== undefined) detail.insertions = insertions;
  const deletions = parseCount(options.deletions, 'deletions');
  if (deletions !== undefined) detail.deletions = deletions;
  const durationMs = parseCount(options.durationMs, 'duration-ms');
  if (durationMs !== undefined) detail.durationMs = durationMs;
  const fixIterations = parseCount(options.fixIterations, 'fix-iterations');
  if (fixIterations !== undefined) detail.fixIterations = fixIterations;
  const turns = parseCount(options.turns, 'turns');
  if (turns !== undefined) detail.turns = turns;
  const humanInterventions = parseCount(options.humanInterventions, 'human-interventions');
  if (humanInterventions !== undefined) detail.humanInterventions = humanInterventions;
}

function applyOutcomes(detail: MutableDetail, options: TaskRecordOptions): void {
  if (options.testChanged === true) detail.testChanged = true;
  if (options.testOutcome !== undefined) {
    detail.testOutcome = parseChoice(options.testOutcome, TASK_OUTCOMES, 'test-outcome');
  }
  if (options.typecheckOutcome !== undefined) {
    detail.typecheckOutcome = parseChoice(
      options.typecheckOutcome,
      TASK_OUTCOMES,
      'typecheck-outcome'
    );
  }
  if (options.userDecision !== undefined) {
    detail.userDecision = parseChoice(options.userDecision, TASK_USER_DECISIONS, 'user-decision');
  }
}

function applyCommitDerivation(
  detail: MutableDetail,
  options: TaskRecordOptions,
  projectRoot: string
): void {
  if (options.fromCommit === undefined) return;
  const summary = deriveTaskOutcomeFromCommit(projectRoot, options.fromCommit);
  Object.assign(detail, commitDerivationPatch(summary, detail));
}

function buildDetail(options: TaskRecordOptions, projectRoot: string): TaskOutcomeDetail {
  const detail: MutableDetail = {
    taskKind: parseChoice(options.kind, TASK_KINDS, 'kind'),
    method: parseChoice(options.method, TASK_METHODS, 'method')
  };
  applyIdentity(detail, options);
  applyLists(detail, options);
  applyNumbers(detail, options);
  applyOutcomes(detail, options);
  applyCommitDerivation(detail, options, projectRoot);
  return detail;
}

function failRecord(input: {
  io: ProgramIO;
  options: TaskRecordOptions;
  code: string;
  message: string;
  data: Record<string, unknown>;
  nextActions: string[];
}): void {
  printResult(
    input.io,
    fail('observability.task.record', input.code, input.message, input.data, input.nextActions),
    input.options.json
  );
  process.exitCode = 1;
}

function printRecordSuccess(input: {
  io: ProgramIO;
  options: TaskRecordOptions;
  path: string;
  sessionId: string;
  detail: TaskOutcomeDetail;
}): void {
  const event = {
    category: 'task-outcome',
    sessionId: input.sessionId,
    detail: normalizeTaskOutcomeDetail(input.detail)
  };
  printResult(
    input.io,
    ok('observability.task.record', { path: input.path, event }, []),
    input.options.json
  );
}

export function runTaskRecord(io: ProgramIO, options: TaskRecordOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const detail = buildDetail(options, projectRoot);
    const sessionId = options.session ?? getSessionIdCanonical(projectRoot) ?? null;
    if (sessionId === null) {
      failRecord({
        io,
        options,
        code: 'TASK_OUTCOME_NO_SESSION',
        message: 'No active peaks-loop session is bound for this project.',
        data: { projectRoot },
        nextActions: [
          'Run `peaks workspace init --project . --json` to bind a session, or pass --session <id>.'
        ]
      });
      return;
    }
    const result = emitTaskOutcomeEvent({ projectRoot, sessionId, detail });
    if (!result.written) {
      failRecord({
        io,
        options,
        code: 'TASK_OUTCOME_WRITE_FAILED',
        message: `Task outcome could not be written (${result.reason ?? 'unknown'}).`,
        data: { projectRoot, sessionId, path: result.path },
        nextActions: ['Check that the session metrics directory is writable, then retry.']
      });
      return;
    }
    printRecordSuccess({ io, options, path: result.path, sessionId, detail });
  } catch (error) {
    failRecord({
      io,
      options,
      code: 'TASK_OUTCOME_INVALID_OPTION',
      message: getErrorMessage(error),
      data: { projectRoot },
      nextActions: [
        'Pass --kind and --method from their allowed vocabularies, with non-negative counts.'
      ]
    });
  }
}
