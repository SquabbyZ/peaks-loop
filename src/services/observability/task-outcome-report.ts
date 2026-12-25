/**
 * `src/services/observability/task-outcome-report.ts`
 *
 * Aggregation and Markdown rendering for the task-outcome export. Kept beside
 * the emit/normalize module so every function stays under the repository's
 * function-size and file-size caps.
 */

import type { ObservabilityEvent } from './observability-schema.js';
import type { TaskOutcomeRecord, TaskOutcomeReport } from './task-outcome.js';

interface MutableBuckets {
  byKind: Record<string, number>;
  byMethod: Record<string, number>;
  byTestOutcome: Record<string, number>;
  byTypecheckOutcome: Record<string, number>;
  byUserDecision: Record<string, number>;
  byTemplateId: Record<string, number>;
}

interface MutableTotals {
  filesChanged: number;
  insertions: number;
  deletions: number;
  durationMs: number;
  fixIterations: number;
  turns: number;
  humanInterventions: number;
  tasksWithDuration: number;
  tasksWithFixIterations: number;
  tasksWithTurns: number;
  tasksWithHumanInterventions: number;
}

const NUMERIC_KEYS = [
  'filesChanged',
  'insertions',
  'deletions',
  'durationMs',
  'fixIterations',
  'turns',
  'humanInterventions'
] as const;

function readString(detail: Record<string, unknown>, key: string): string | undefined {
  const value = detail[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function readNumber(detail: Record<string, unknown>, key: string): number | undefined {
  const value = detail[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function bump(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function emptyBuckets(): MutableBuckets {
  return {
    byKind: {},
    byMethod: {},
    byTestOutcome: {},
    byTypecheckOutcome: {},
    byUserDecision: {},
    byTemplateId: {}
  };
}

function emptyTotals(): MutableTotals {
  return {
    filesChanged: 0,
    insertions: 0,
    deletions: 0,
    durationMs: 0,
    fixIterations: 0,
    turns: 0,
    humanInterventions: 0,
    tasksWithDuration: 0,
    tasksWithFixIterations: 0,
    tasksWithTurns: 0,
    tasksWithHumanInterventions: 0
  };
}

function recordBuckets(detail: Record<string, unknown>, buckets: MutableBuckets): void {
  bump(buckets.byKind, readString(detail, 'taskKind') ?? 'unknown');
  bump(buckets.byMethod, readString(detail, 'method') ?? 'unknown');
  bump(buckets.byTestOutcome, readString(detail, 'testOutcome') ?? 'not-recorded');
  bump(buckets.byTypecheckOutcome, readString(detail, 'typecheckOutcome') ?? 'not-recorded');
  bump(buckets.byUserDecision, readString(detail, 'userDecision') ?? 'not-recorded');
  const templateId = readString(detail, 'templateId');
  if (templateId !== undefined) bump(buckets.byTemplateId, templateId);
}

function recordTotals(detail: Record<string, unknown>, totals: MutableTotals): void {
  for (const key of NUMERIC_KEYS) {
    const value = readNumber(detail, key);
    if (value !== undefined) totals[key] += value;
  }
  if (readNumber(detail, 'durationMs') !== undefined) totals.tasksWithDuration += 1;
  if (readNumber(detail, 'fixIterations') !== undefined) totals.tasksWithFixIterations += 1;
  if (readNumber(detail, 'turns') !== undefined) totals.tasksWithTurns += 1;
  if (readNumber(detail, 'humanInterventions') !== undefined) {
    totals.tasksWithHumanInterventions += 1;
  }
}

/** Aggregate task-outcome events into a portable, machine-readable report. */
export function buildTaskOutcomeReport(
  events: readonly ObservabilityEvent[],
  scope: { readonly allSessions: boolean; readonly sessionId: string | null },
  generatedAt: string = new Date().toISOString()
): TaskOutcomeReport {
  const tasks: TaskOutcomeRecord[] = [];
  const buckets = emptyBuckets();
  const totals = emptyTotals();
  for (const event of events) {
    if (event.category !== 'task-outcome') continue;
    tasks.push({ sessionId: event.sessionId, ts: event.ts, detail: event.detail });
    recordBuckets(event.detail, buckets);
    recordTotals(event.detail, totals);
  }
  tasks.sort((a, b) =>
    a.ts === b.ts ? a.sessionId.localeCompare(b.sessionId) : a.ts.localeCompare(b.ts)
  );
  const warnings = tasks.length === 0 ? ['No task-outcome events recorded in this scope.'] : [];
  return {
    schemaVersion: 1,
    generatedAt,
    scope,
    counts: { total: tasks.length, ...buckets },
    totals,
    tasks,
    warnings
  };
}

function formatRecord(record: Record<string, number>): string {
  const entries = Object.entries(record).sort(([a], [b]) => a.localeCompare(b));
  return entries.length === 0
    ? 'none'
    : entries.map(([key, value]) => `${key}=${String(value)}`).join(', ');
}

function cellText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function escapeCell(value: unknown): string {
  return cellText(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function joinList(value: unknown): string {
  if (!Array.isArray(value)) return cellText(value);
  return value.filter((item): item is string => typeof item === 'string').join(', ');
}

function renderTaskRow(task: TaskOutcomeRecord): string {
  const d = task.detail;
  return `| ${escapeCell(task.ts)} | ${escapeCell(task.sessionId)} | ${escapeCell(d['taskId'])} | ${escapeCell(d['commit'])} | ${escapeCell(d['taskKind'])} | ${escapeCell(d['method'])} | ${escapeCell(d['templateId'])} | ${escapeCell(d['testChanged'])} | ${escapeCell(d['testOutcome'])} | ${escapeCell(d['typecheckOutcome'])} | ${escapeCell(d['filesChanged'])} | ${escapeCell(d['durationMs'])} | ${escapeCell(d['fixIterations'])} | ${escapeCell(d['userDecision'])} | ${escapeCell(d['humanInterventions'])} | ${escapeCell(joinList(d['subApps']))} | ${escapeCell(joinList(d['sharedPackages']))} | ${escapeCell(joinList(d['pathPatterns']))} |`;
}

/** Render the report as a short Markdown summary for humans and PR notes. */
export function renderTaskOutcomeMarkdown(report: TaskOutcomeReport): string {
  const scope = report.scope.allSessions
    ? 'all sessions'
    : (report.scope.sessionId ?? 'canonical session');
  const lines = [
    '# Task Outcome Usage Report',
    '',
    `- generatedAt: ${report.generatedAt}`,
    `- scope: ${scope}`,
    `- task outcomes: ${String(report.counts.total)}`,
    '',
    '## Counts',
    '',
    `- kind: ${formatRecord(report.counts.byKind)}`,
    `- method: ${formatRecord(report.counts.byMethod)}`,
    `- testOutcome: ${formatRecord(report.counts.byTestOutcome)}`,
    `- typecheckOutcome: ${formatRecord(report.counts.byTypecheckOutcome)}`,
    `- userDecision: ${formatRecord(report.counts.byUserDecision)}`,
    `- templateId: ${formatRecord(report.counts.byTemplateId)}`,
    '',
    '## Totals',
    '',
    `- filesChanged: ${String(report.totals.filesChanged)}`,
    `- insertions: ${String(report.totals.insertions)}`,
    `- deletions: ${String(report.totals.deletions)}`,
    `- durationMs: ${String(report.totals.durationMs)}`,
    `- fixIterations: ${String(report.totals.fixIterations)}`,
    `- turns: ${String(report.totals.turns)}`,
    `- humanInterventions: ${String(report.totals.humanInterventions)}`,
    '',
    '## Tasks',
    '',
    '| ts | session | taskId | commit | kind | method | template | testChanged | test | typecheck | files | durationMs | fixIters | userDecision | humanInterventions | subApps | sharedPackages | pathPatterns |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ];
  if (report.tasks.length === 0) {
    lines.push('| (none) | | | | | | | | | | | | | | | | |');
  } else {
    for (const task of report.tasks) lines.push(renderTaskRow(task));
  }
  if (report.warnings.length > 0) {
    lines.push('', '## Warnings', '');
    for (const warning of report.warnings) lines.push(`- ${warning}`);
  }
  return `${lines.join('\n')}\n`;
}
