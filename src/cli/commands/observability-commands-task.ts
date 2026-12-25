/**
 * `src/cli/commands/observability-commands-task.ts`
 *
 * `peaks observability task export` aggregates local task-outcome events into
 * a portable JSON + Markdown report; `registerTaskCommands` registers the
 * `peaks observability task record|export` surface.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  readAllSessionEvents,
  readSessionEvents
} from '../../services/observability/aggregation-helpers.js';
import {
  TASK_KINDS,
  TASK_METHODS,
  TASK_OUTCOMES
} from '../../services/observability/task-outcome.js';
import {
  buildTaskOutcomeReport,
  renderTaskOutcomeMarkdown
} from '../../services/observability/task-outcome-report.js';
import { resolveProjectRoot, resolveSessionId } from './observability-commands-queries.js';
import { runTaskRecord, type TaskRecordOptions } from './observability-commands-task-record.js';

export type TaskExportOptions = {
  project?: string;
  session?: string;
  allSessions?: boolean;
  out?: string;
  json?: boolean;
};

type OutPaths = { readonly json: string; readonly markdown: string };

function writeReportFiles(
  report: ReturnType<typeof buildTaskOutcomeReport>,
  projectRoot: string,
  out: string
): OutPaths {
  const raw = resolve(projectRoot, out);
  const jsonPath = raw.endsWith('.json') ? raw : `${raw}.json`;
  const markdownPath = jsonPath.replace(/\.json$/, '.md');
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(markdownPath, renderTaskOutcomeMarkdown(report), 'utf8');
  return { json: jsonPath, markdown: markdownPath };
}

export function runTaskExport(io: ProgramIO, options: TaskExportOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const sessionId = resolveSessionId(options.session, projectRoot, options.allSessions === true);
    const events =
      sessionId === undefined
        ? readAllSessionEvents(projectRoot)
        : readSessionEvents(projectRoot, sessionId);
    const report = buildTaskOutcomeReport(events, {
      allSessions: sessionId === undefined,
      sessionId: sessionId ?? null
    });
    const outPaths =
      options.out === undefined ? null : writeReportFiles(report, projectRoot, options.out);
    const data = {
      scope: report.scope,
      counts: report.counts,
      totals: report.totals,
      outPaths,
      report
    };
    printResult(io, ok('observability.task.export', data, [...report.warnings]), options.json);
  } catch (error) {
    printResult(
      io,
      fail(
        'observability.task.export',
        'TASK_OUTCOME_EXPORT_FAILED',
        getErrorMessage(error),
        {
          projectRoot
        },
        ['Check the --out path is writable, then retry.']
      ),
      options.json
    );
    process.exitCode = 1;
  }
}

function registerTaskRecordCommand(task: Command, io: ProgramIO): void {
  addJsonOption(
    task
      .command('record')
      .description(
        'Record one local task-outcome event in the session metrics stream. Carries task kind, method, optional template identity, affected scopes/files and outcomes; never leaves the project machine.'
      )
      .requiredOption('--kind <kind>', `task kind: ${TASK_KINDS.join(' | ')}`)
      .requiredOption('--method <method>', `method used: ${TASK_METHODS.join(' | ')}`)
      .option('--task-id <id>', 'local task or bug identifier')
      .option('--template-id <id>', 'template or codemod identifier, when one was used')
      .option('--template-version <version>', 'template version, when known')
      .option(
        '--scopes <list>',
        'comma-separated areas: shell, subapp, shared, config, test, style, route, auth, api, ui'
      )
      .option('--subapps <list>', 'comma-separated sub-application identifiers touched')
      .option('--shared-packages <list>', 'comma-separated shared package identifiers touched')
      .option('--path-patterns <list>', 'comma-separated relative path patterns touched')
      .option('--files-changed <n>', 'number of changed files')
      .option('--insertions <n>', 'inserted line count')
      .option('--deletions <n>', 'deleted line count')
      .option('--duration-ms <n>', 'wall-clock task duration in milliseconds')
      .option('--fix-iterations <n>', 'number of fix/repair iterations')
      .option('--turns <n>', 'number of model turns, when known')
      .option('--test-changed', 'whether tests changed (flag = true)')
      .option('--test-outcome <outcome>', `test result: ${TASK_OUTCOMES.join(' | ')}`)
      .option('--typecheck-outcome <outcome>', `typecheck result: ${TASK_OUTCOMES.join(' | ')}`)
      .option(
        '--user-decision <decision>',
        'user decision: accepted | reworked | false-stop | unknown'
      )
      .option('--human-interventions <n>', 'number of human interventions during the task')
      .option('--commit <hash>', 'commit hash associated with the task, when known')
      .option(
        '--session <sessionId>',
        'session stream to write (defaults to the canonical session)'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
  ).action((options: TaskRecordOptions) => runTaskRecord(io, options));
}

function registerTaskExportCommand(task: Command, io: ProgramIO): void {
  addJsonOption(
    task
      .command('export')
      .description(
        'Export recorded task-outcome events as a JSON + Markdown report. With --out <file>, writes <file> (JSON) and the sibling .md; without it, prints the envelope.'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
      .option(
        '--session <sessionId>',
        'scope to one session (defaults to the canonical session binding)'
      )
      .option('--all-sessions', 'read the whole recorded history of the project')
      .option('--out <file>', 'write JSON to <file> and Markdown to the sibling .md path')
  ).action((options: TaskExportOptions) => runTaskExport(io, options));
}

export function registerTaskCommands(observability: Command, io: ProgramIO): void {
  const task = observability
    .command('task')
    .description(
      'Local task-level usage telemetry: record one finished task outcome, or export the recorded task outcomes.'
    );
  registerTaskRecordCommand(task, io);
  registerTaskExportCommand(task, io);
}
