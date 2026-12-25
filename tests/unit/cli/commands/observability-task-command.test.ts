// tests/unit/cli/commands/observability-task-command.test.ts
//
// `peaks observability task record|export`: option validation, local event
// append, scope selection, JSON + Markdown export, and failure envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import {
  runTaskExport,
  registerTaskCommands,
  type TaskExportOptions
} from '../../../../src/cli/commands/observability-commands-task.js';
import {
  runTaskRecord,
  type TaskRecordOptions
} from '../../../../src/cli/commands/observability-commands-task-record.js';
import { readObservabilityEvents } from '../../../../src/services/observability/observability-service.js';
import { emitTaskOutcomeEvent } from '../../../../src/services/observability/task-outcome.js';

declareDimensions('tests/unit/cli/commands/observability-task-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
};

let root = '';
let savedExitCode: string | number | null | undefined;

function baseRecord(): TaskRecordOptions {
  return { project: root, session: '2026-12-23-session-taskcmd', kind: 'bugfix', method: 'direct' };
}

function runRecord(options: TaskRecordOptions): { exitCode: number; envelope: Envelope } {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  runTaskRecord(io, { json: true, ...options });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { exitCode, envelope: JSON.parse(captured.text()) as Envelope };
}

function runExport(options: TaskExportOptions): { exitCode: number; envelope: Envelope } {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  runTaskExport(io, { json: true, ...options });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { exitCode, envelope: JSON.parse(captured.text()) as Envelope };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-task-command-'));
  savedExitCode = process.exitCode;
  withEnv('HOME', root);
  withEnv('USERPROFILE', root);
  withEnv('PEAKS_CALLER_ID', undefined);
  withEnv('CLAUDE_CODE_SESSION_ID', undefined);
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(root, { recursive: true, force: true });
});

describe('(behavior) observability task record', () => {
  it('when a full record is given, should append one task-outcome event and report it', () => {
    // given: all task-record options filled with representative values
    // when: runTaskRecord runs
    // then: the event is appended and the envelope echoes the normalized detail
    const run = runRecord({
      ...baseRecord(),
      taskId: 'BUG-7',
      templateId: 'v2-spacing',
      templateVersion: '1.0.0',
      scopes: 'subapp, style',
      subapps: 'governance,ontologies',
      sharedPackages: 'shared-ui',
      pathPatterns: 'src/pages/**',
      filesChanged: '4',
      insertions: '12',
      deletions: '3',
      durationMs: '1500',
      fixIterations: '1',
      turns: '6',
      testChanged: true,
      testOutcome: 'pass',
      typecheckOutcome: 'pass',
      userDecision: 'accepted',
      humanInterventions: '2',
      commit: 'abc1234'
    });
    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('observability.task.record');
    const events = readObservabilityEvents(root, '2026-12-23-session-taskcmd');
    expect(events).toHaveLength(1);
    expect(events[0]?.category).toBe('task-outcome');
    expect(events[0]?.detail).toEqual({
      taskKind: 'bugfix',
      method: 'direct',
      taskId: 'BUG-7',
      templateId: 'v2-spacing',
      templateVersion: '1.0.0',
      commit: 'abc1234',
      scopes: ['subapp', 'style'],
      subApps: ['governance', 'ontologies'],
      sharedPackages: ['shared-ui'],
      pathPatterns: ['src/pages/**'],
      filesChanged: 4,
      insertions: 12,
      deletions: 3,
      durationMs: 1500,
      fixIterations: 1,
      turns: 6,
      testChanged: true,
      testOutcome: 'pass',
      typecheckOutcome: 'pass',
      userDecision: 'accepted',
      humanInterventions: 2
    });
  });

  it('when human feedback options are omitted, should not write placeholder values', () => {
    // given: a minimal record with no user-decision or human-interventions options
    // when: runTaskRecord runs
    // then: the stored detail has neither key, so no zero or unknown placeholder is written
    const run = runRecord(baseRecord());
    expect(run.exitCode).toBe(0);
    const detail = readObservabilityEvents(root, '2026-12-23-session-taskcmd')[0]?.detail;
    expect(detail).toEqual({ taskKind: 'bugfix', method: 'direct' });
    expect(detail).not.toHaveProperty('userDecision');
    expect(detail).not.toHaveProperty('humanInterventions');
  });

  it('when human feedback options are provided, should persist the decision and explicit zero count', () => {
    // given: a false-stop decision and an explicit zero intervention count
    // when: runTaskRecord runs
    // then: both fields are stored, including the explicit zero
    const run = runRecord({ ...baseRecord(), userDecision: 'false-stop', humanInterventions: '0' });
    expect(run.exitCode).toBe(0);
    const detail = readObservabilityEvents(root, '2026-12-23-session-taskcmd')[0]?.detail;
    expect(detail).toEqual({
      taskKind: 'bugfix',
      method: 'direct',
      userDecision: 'false-stop',
      humanInterventions: 0
    });
    const event = (run.envelope.data as { event: { detail: Record<string, unknown> } }).event;
    expect(event.detail).toEqual(detail);
  });

  it('when --from-commit is given, should derive commit stats while keeping explicit overrides', () => {
    // given: a temp git repo with a source file and a test file committed
    // when: runTaskRecord records the commit with an explicit files-changed override
    // then: commit, taskId, insertions, testChanged and path patterns come from git
    execFileSync('git', ['-C', root, 'init', '-q'], { windowsHide: true });
    execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.com'], {
      windowsHide: true
    });
    execFileSync('git', ['-C', root, 'config', 'user.name', 'Test'], { windowsHide: true });
    mkdirSync(join(root, 'src', '__tests__'), { recursive: true });
    writeFileSync(join(root, 'src', 'feature.ts'), 'line1\nline2\n', 'utf8');
    writeFileSync(join(root, 'src', '__tests__', 'feature.test.ts'), 'test\n', 'utf8');
    execFileSync('git', ['-C', root, 'add', '.'], { windowsHide: true });
    execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'feat: add feature'], {
      windowsHide: true
    });
    const full = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true
    }).trim();

    const run = runRecord({ ...baseRecord(), fromCommit: 'HEAD', filesChanged: '99' });

    expect(run.exitCode).toBe(0);
    const events = readObservabilityEvents(root, '2026-12-23-session-taskcmd');
    expect(events[0]?.detail).toMatchObject({
      commit: full,
      taskId: full.slice(0, 7),
      filesChanged: 99,
      insertions: 3,
      deletions: 0,
      testChanged: true,
      pathPatterns: ['src', 'src/__tests__']
    });
  });

  it('when list options are blank, should omit them from the event detail', () => {
    // given: blank comma lists and no optional counts
    // when: runTaskRecord runs with the minimal required options
    // then: only taskKind and method are stored
    const run = runRecord({ ...baseRecord(), scopes: ' , ', subapps: ' , ', pathPatterns: '' });
    expect(run.exitCode).toBe(0);
    const events = readObservabilityEvents(root, '2026-12-23-session-taskcmd');
    expect(events[0]?.detail).toEqual({ taskKind: 'bugfix', method: 'direct' });
  });

  it('when kind, method, outcome or a count is invalid, should fail with INVALID_OPTION', () => {
    // given: invalid enum values and malformed/unsafe counts
    // when: runTaskRecord runs for each invalid value
    // then: every run fails with the validation code and writes no event
    const invalid: TaskRecordOptions[] = [
      { ...baseRecord(), kind: 'nope' },
      { ...baseRecord(), method: 'nope' },
      { ...baseRecord(), testOutcome: 'maybe' },
      { ...baseRecord(), typecheckOutcome: 'maybe' },
      { ...baseRecord(), filesChanged: '-1' },
      { ...baseRecord(), durationMs: '1.5' },
      { ...baseRecord(), turns: '9007199254740992' },
      { ...baseRecord(), userDecision: 'maybe' },
      { ...baseRecord(), humanInterventions: '-1' },
      { ...baseRecord(), humanInterventions: '1.5' },
      { ...baseRecord(), humanInterventions: 'abc' },
      { ...baseRecord(), humanInterventions: '9007199254740992' },
      { ...baseRecord(), fromCommit: '--help' }
    ];
    for (const options of invalid) {
      const run = runRecord(options);
      expect(run.exitCode).toBe(1);
      expect(run.envelope.ok).toBe(false);
      expect(run.envelope.code).toBe('TASK_OUTCOME_INVALID_OPTION');
    }
    expect(readObservabilityEvents(root, '2026-12-23-session-taskcmd')).toEqual([]);
  });

  it('when no session is bound, should fail with TASK_OUTCOME_NO_SESSION', () => {
    // given: no canonical session binding and no --session option
    // when: runTaskRecord runs
    // then: it refuses instead of guessing a session directory
    const run = runRecord({ project: root, kind: 'bugfix', method: 'direct' });
    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('TASK_OUTCOME_NO_SESSION');
  });

  it('when the session id is not a valid axis segment, should fail with WRITE_FAILED', () => {
    // given: a session id that tries to escape the session tree
    // when: runTaskRecord runs
    // then: the emitter refusal becomes a failed envelope, not a throw
    const run = runRecord({ ...baseRecord(), session: '../../escape' });
    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('TASK_OUTCOME_WRITE_FAILED');
  });
});

describe('(behavior) observability task export', () => {
  it('when events exist in two sessions, should scope to one session by default and all with --all-sessions', () => {
    // given: one task-outcome event in each of two session streams
    // when: runTaskExport runs for one session and then for all sessions
    // then: the single scope counts one task, and all-sessions counts both
    emitTaskOutcomeEvent({
      projectRoot: root,
      sessionId: 's1',
      detail: { taskKind: 'bugfix', method: 'direct', durationMs: 100 },
      now: '2026-12-23T00:00:00.000Z'
    });
    emitTaskOutcomeEvent({
      projectRoot: root,
      sessionId: 's2',
      detail: { taskKind: 'feature', method: 'codemod', durationMs: 200 },
      now: '2026-12-23T00:00:01.000Z'
    });
    const one = runExport({ project: root, session: 's1' });
    expect(one.exitCode).toBe(0);
    const oneData = one.envelope.data as {
      scope: { allSessions: boolean; sessionId: string | null };
      counts: { total: number };
      outPaths: unknown;
    };
    expect(oneData.scope).toEqual({ allSessions: false, sessionId: 's1' });
    expect(oneData.counts.total).toBe(1);
    expect(oneData.outPaths).toBeNull();

    const all = runExport({ project: root, allSessions: true });
    expect(all.exitCode).toBe(0);
    const allData = all.envelope.data as {
      scope: { allSessions: boolean; sessionId: string | null };
      counts: { total: number };
    };
    expect(allData.scope).toEqual({ allSessions: true, sessionId: null });
    expect(allData.counts.total).toBe(2);
  });

  it('when --out is given, should write JSON and sibling Markdown files', () => {
    // given: one task-outcome event and an --out path without an extension
    // when: runTaskExport runs
    // then: both files exist, the JSON report parses, and the Markdown repeats the totals
    emitTaskOutcomeEvent({
      projectRoot: root,
      sessionId: 's1',
      detail: {
        taskKind: 'bugfix',
        method: 'template-generator',
        templateId: 'tpl',
        filesChanged: 2
      }
    });
    const run = runExport({ project: root, session: 's1', out: 'reports/task-outcomes' });
    expect(run.exitCode).toBe(0);
    const data = run.envelope.data as { outPaths: { json: string; markdown: string } };
    expect(existsSync(data.outPaths.json)).toBe(true);
    expect(existsSync(data.outPaths.markdown)).toBe(true);
    const report = JSON.parse(readFileSync(data.outPaths.json, 'utf8')) as {
      counts: { total: number; byTemplateId: Record<string, number> };
    };
    expect(report.counts.total).toBe(1);
    expect(report.counts.byTemplateId).toEqual({ tpl: 1 });
    expect(readFileSync(data.outPaths.markdown, 'utf8')).toContain('templateId: tpl=1');

    const withJson = runExport({ project: root, session: 's1', out: 'reports/explicit.json' });
    const explicitData = withJson.envelope.data as {
      outPaths: { json: string; markdown: string };
    };
    expect(explicitData.outPaths.json.endsWith('explicit.json')).toBe(true);
    expect(explicitData.outPaths.markdown.endsWith('explicit.md')).toBe(true);
  });

  it('when legacy events lack human feedback fields, should export without fabricated fields', () => {
    // given: an old-format task event carrying only kind and method
    // when: runTaskExport writes JSON and Markdown reports
    // then: the JSON task detail is unchanged and the Markdown shows blank new columns
    emitTaskOutcomeEvent({
      projectRoot: root,
      sessionId: 's1',
      detail: { taskKind: 'bugfix', method: 'direct' }
    });
    const run = runExport({ project: root, session: 's1', out: 'reports/legacy' });
    expect(run.exitCode).toBe(0);
    const data = run.envelope.data as { outPaths: { json: string; markdown: string } };
    const report = JSON.parse(readFileSync(data.outPaths.json, 'utf8')) as {
      tasks: { detail: Record<string, unknown> }[];
      counts: { byUserDecision: Record<string, number> };
    };
    expect(report.tasks[0]?.detail).toEqual({ taskKind: 'bugfix', method: 'direct' });
    expect(report.counts.byUserDecision).toEqual({ 'not-recorded': 1 });
    const markdown = readFileSync(data.outPaths.markdown, 'utf8');
    expect(markdown).toContain('| userDecision | humanInterventions |');
    expect(markdown).toContain('- userDecision: not-recorded=1');
  });

  it('when there are no task outcomes, should warn instead of reporting a silent zero', () => {
    // given: an empty project root
    // when: runTaskExport runs across all sessions
    // then: the envelope warns that no task-outcome events were recorded
    const run = runExport({ project: root, allSessions: true });
    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.warnings).toEqual(['No task-outcome events recorded in this scope.']);
  });

  it('when the --out path cannot be written, should fail with EXPORT_FAILED', () => {
    // given: a regular file occupying the parent directory the --out path needs
    // when: runTaskExport tries to write the report
    // then: the write error becomes a failed envelope, not a throw
    writeFileSync(join(root, 'blocked'), 'not a directory', 'utf8');
    const run = runExport({
      project: root,
      allSessions: true,
      out: 'blocked/report.json'
    });
    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(false);
    expect(run.envelope.code).toBe('TASK_OUTCOME_EXPORT_FAILED');
  });
});

describe('(behavior) observability task command registration', () => {
  it('when registerTaskCommands is called, should register record and export subcommands', () => {
    // given: a commander observability command and captured IO
    // when: registerTaskCommands attaches the task command tree
    // then: both subcommands are present with their names
    const observability = new Command('observability');
    const { io } = makeCapturedIo();
    registerTaskCommands(observability, io);
    const task = observability.commands.find((command) => command.name() === 'task');
    expect(task?.commands.map((command) => command.name())).toEqual(['record', 'export']);
  });
});
