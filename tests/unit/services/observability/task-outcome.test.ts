// tests/unit/services/observability/task-outcome.test.ts
//
// Task-level local usage telemetry: emit/normalize one `task-outcome` event,
// aggregate a report, and render the Markdown summary.
//
// Dimensions covered: behavior, integration, render.
// Dimensions omitted: a11y (these are machine records and Markdown tables, not
// an interactive surface).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { ObservabilityEvent } from '../../../../src/services/observability/observability-schema.js';
import {
  TASK_USER_DECISIONS,
  emitTaskOutcomeEvent,
  normalizeTaskOutcomeDetail,
  type TaskOutcomeDetail,
  type TaskUserDecision
} from '../../../../src/services/observability/task-outcome.js';
import {
  buildTaskOutcomeReport,
  renderTaskOutcomeMarkdown
} from '../../../../src/services/observability/task-outcome-report.js';
import { readObservabilityEvents } from '../../../../src/services/observability/observability-service.js';
import { derivePathPatterns } from '../../../../src/services/observability/task-outcome-git.js';

declareDimensions(
  'tests/unit/services/observability/task-outcome.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'machine records and Markdown tables, not an interactive surface' }]
);

const SID = '2026-12-23-session-task-outcome';
const roots: string[] = [];

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-task-outcome-'));
  roots.push(dir);
  return dir;
}

function taskEvent(
  ts: string,
  sessionId: string,
  detail: Record<string, unknown>
): ObservabilityEvent {
  return {
    schemaVersion: 1,
    ts,
    sessionId,
    category: 'task-outcome',
    detail
  };
}

afterEach(() => {
  while (roots.length > 0) {
    const dir = roots.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('task-outcome emit and normalization', () => {
  it('when a minimal task outcome is emitted, should append a task-outcome event', () => {
    // given: a throwaway project root and a minimal bugfix detail
    // when: the task outcome is emitted
    // then: the metrics stream holds the event under the task-outcome category
    const dir = root();
    const result = emitTaskOutcomeEvent({
      projectRoot: dir,
      sessionId: SID,
      detail: { taskKind: 'bugfix', method: 'direct' },
      now: '2026-12-23T00:00:00.000Z'
    });
    expect(result.written).toBe(true);
    expect(readObservabilityEvents(dir, SID)).toEqual([
      {
        schemaVersion: 1,
        ts: '2026-12-23T00:00:00.000Z',
        sessionId: SID,
        category: 'task-outcome',
        detail: { taskKind: 'bugfix', method: 'direct' }
      }
    ]);
  });

  it('when every optional detail field is given, should trim lists and keep valid fields', () => {
    // given: a detail carrying every optional field, including messy list entries
    // when: it is normalized
    // then: empty/duplicate entries and empty strings are dropped, valid values survive
    const detail: TaskOutcomeDetail = {
      taskKind: 'feature',
      method: 'template-generator',
      taskId: '  BUG-1 ',
      templateId: 'tpl-a',
      templateVersion: '1.2.0',
      commit: 'abc123',
      scopes: [' shell ', 'subapp', 'shell', ''],
      subApps: ['governance', 'governance'],
      sharedPackages: ['shared-ui'],
      pathPatterns: ['src/pages/**'],
      filesChanged: 3,
      insertions: 10,
      deletions: 2,
      testChanged: true,
      durationMs: 1200,
      fixIterations: 2,
      turns: 5,
      testOutcome: 'pass',
      typecheckOutcome: 'not-run',
      userDecision: 'reworked',
      humanInterventions: 2
    };
    expect(normalizeTaskOutcomeDetail(detail)).toEqual({
      taskKind: 'feature',
      method: 'template-generator',
      taskId: 'BUG-1',
      templateId: 'tpl-a',
      templateVersion: '1.2.0',
      commit: 'abc123',
      scopes: ['shell', 'subapp'],
      subApps: ['governance'],
      sharedPackages: ['shared-ui'],
      pathPatterns: ['src/pages/**'],
      filesChanged: 3,
      insertions: 10,
      deletions: 2,
      testChanged: true,
      durationMs: 1200,
      fixIterations: 2,
      turns: 5,
      testOutcome: 'pass',
      typecheckOutcome: 'not-run',
      userDecision: 'reworked',
      humanInterventions: 2
    });
  });

  it('when optional values are empty or invalid, should omit them from the detail', () => {
    // given: blank strings, empty lists and negative/non-finite counts
    // when: the detail is normalized
    // then: every invalid optional value is dropped rather than stored as junk
    const normalized = normalizeTaskOutcomeDetail({
      taskKind: 'other',
      method: 'unknown',
      taskId: '   ',
      templateId: '',
      templateVersion: ' ',
      commit: '',
      scopes: ['', '  '],
      subApps: [],
      sharedPackages: [''],
      pathPatterns: [' ', ''],
      filesChanged: -1,
      insertions: Number.NaN,
      deletions: Number.POSITIVE_INFINITY,
      durationMs: -5,
      fixIterations: 1.7,
      turns: 0,
      humanInterventions: -2
    });
    expect(normalized).toEqual({
      taskKind: 'other',
      method: 'unknown',
      fixIterations: 1,
      turns: 0
    });
  });

  it('when a user decision is provided, should keep only vocabulary values', () => {
    // given: every valid decision plus an invalid one
    // when: each detail is normalized
    // then: valid decisions survive trimmed and invalid decisions are omitted
    for (const decision of TASK_USER_DECISIONS) {
      expect(
        normalizeTaskOutcomeDetail({ taskKind: 'bugfix', method: 'direct', userDecision: decision })
          .userDecision
      ).toBe(decision);
    }
    expect(
      normalizeTaskOutcomeDetail({
        taskKind: 'bugfix',
        method: 'direct',
        userDecision: ' maybe ' as unknown as TaskUserDecision
      })
    ).toEqual({ taskKind: 'bugfix', method: 'direct' });
  });

  it('when human feedback fields are emitted, should persist decision and intervention count', () => {
    // given: a false-stop decision and an explicit zero intervention count
    // when: the task outcome is emitted
    // then: both fields are stored on the event detail, including the explicit zero
    const dir = root();
    emitTaskOutcomeEvent({
      projectRoot: dir,
      sessionId: SID,
      detail: {
        taskKind: 'feature',
        method: 'direct',
        userDecision: 'false-stop',
        humanInterventions: 0
      },
      now: '2026-12-23T00:00:00.000Z'
    });
    expect(readObservabilityEvents(dir, SID)[0]?.detail).toEqual({
      taskKind: 'feature',
      method: 'direct',
      userDecision: 'false-stop',
      humanInterventions: 0
    });
  });
});

describe('task-outcome report aggregation and rendering', () => {
  it('when no task events exist, should return zero counts with a warning', () => {
    // given: an empty event list
    // when: the report is built
    // then: counts/totals are zero and the warning says nothing was recorded
    const report = buildTaskOutcomeReport(
      [],
      { allSessions: true, sessionId: null },
      '2026-01-01T00:00:00.000Z'
    );
    expect(report.counts.total).toBe(0);
    expect(report.tasks).toEqual([]);
    expect(report.warnings).toEqual(['No task-outcome events recorded in this scope.']);
    const markdown = renderTaskOutcomeMarkdown(report);
    expect(markdown).toContain('| (none) |');
    expect(markdown).toContain('## Warnings');
  });

  it('when task events mix with other categories, should aggregate only task-outcome', () => {
    // given: two task outcomes and one non-task observability event
    // when: the report is built
    // then: counts, template tally and totals come only from the task outcomes
    const events: ObservabilityEvent[] = [
      {
        schemaVersion: 1,
        ts: '2026-12-23T00:00:00.000Z',
        sessionId: 's1',
        category: 'dispatch',
        role: 'rd',
        detail: {}
      },
      taskEvent('2026-12-23T00:00:02.000Z', 's2', {
        taskKind: 'bugfix',
        method: 'direct',
        taskId: 'T-2',
        commit: 'abcdef123456',
        templateId: 'tpl-a',
        subApps: ['governance', 'ontologies'],
        sharedPackages: ['shared-ui'],
        pathPatterns: ['src/pages/**'],
        testChanged: true,
        testOutcome: 'pass',
        typecheckOutcome: 'pass',
        userDecision: 'accepted',
        humanInterventions: 2,
        filesChanged: 4,
        insertions: 20,
        deletions: 3,
        durationMs: 1000,
        fixIterations: 1,
        turns: 3
      }),
      taskEvent('2026-12-23T00:00:01.000Z', 's1', {
        taskKind: 'feature',
        method: 'template-generator',
        templateId: 'tpl-a',
        testOutcome: 'fail',
        typecheckOutcome: 'fail',
        userDecision: 'reworked',
        humanInterventions: 1,
        filesChanged: 'bad',
        insertions: -1,
        durationMs: 500
      })
    ];
    const report = buildTaskOutcomeReport(
      events,
      { allSessions: true, sessionId: null },
      '2026-01-01T00:00:00.000Z'
    );
    expect(report.counts).toEqual({
      total: 2,
      byKind: { bugfix: 1, feature: 1 },
      byMethod: { direct: 1, 'template-generator': 1 },
      byTestOutcome: { pass: 1, fail: 1 },
      byTypecheckOutcome: { pass: 1, fail: 1 },
      byUserDecision: { accepted: 1, reworked: 1 },
      byTemplateId: { 'tpl-a': 2 }
    });
    expect(report.totals).toEqual({
      filesChanged: 4,
      insertions: 20,
      deletions: 3,
      durationMs: 1500,
      fixIterations: 1,
      turns: 3,
      humanInterventions: 3,
      tasksWithDuration: 2,
      tasksWithFixIterations: 1,
      tasksWithTurns: 1,
      tasksWithHumanInterventions: 2
    });
    expect(report.tasks.map((task) => task.sessionId)).toEqual(['s1', 's2']);
    expect(report.warnings).toEqual([]);
    const markdown = renderTaskOutcomeMarkdown(report);
    expect(markdown).toContain('- kind: bugfix=1, feature=1');
    expect(markdown).toContain('- method: direct=1, template-generator=1');
    expect(markdown).toContain('- userDecision: accepted=1, reworked=1');
    expect(markdown).toContain('- humanInterventions: 3');
    expect(markdown).toContain('| s1 |');
    expect(markdown).toContain('| s2 |');
    expect(markdown).toContain('T-2');
    expect(markdown).toContain('abcdef123456');
    expect(markdown).toContain('governance, ontologies');
    expect(markdown).toContain('shared-ui');
    expect(markdown).toContain('src/pages/**');
  });

  it('when task details lack standard fields, should bucket them as unknown', () => {
    // given: a task-outcome event whose detail carries no kind/method/outcomes
    // when: the report is built
    // then: unknown/not-recorded buckets absorb it and no template count appears
    const report = buildTaskOutcomeReport(
      [taskEvent('2026-12-23T00:00:00.000Z', 's1', { durationMs: 'not-a-number' })],
      { allSessions: false, sessionId: 's1' },
      '2026-01-01T00:00:00.000Z'
    );
    expect(report.counts).toEqual({
      total: 1,
      byKind: { unknown: 1 },
      byMethod: { unknown: 1 },
      byTestOutcome: { 'not-recorded': 1 },
      byTypecheckOutcome: { 'not-recorded': 1 },
      byUserDecision: { 'not-recorded': 1 },
      byTemplateId: {}
    });
    expect(report.totals.tasksWithDuration).toBe(0);
    expect(report.totals.humanInterventions).toBe(0);
    expect(report.totals.tasksWithHumanInterventions).toBe(0);
    expect(report.scope).toEqual({ allSessions: false, sessionId: 's1' });
  });

  it('when legacy events lack human feedback fields, should export without fabricating values', () => {
    // given: an old-format task event carrying only kind and method
    // when: the report is built and rendered
    // then: the decision buckets as not-recorded, totals stay zero and row cells stay blank
    const report = buildTaskOutcomeReport(
      [taskEvent('2026-12-23T00:00:00.000Z', 's1', { taskKind: 'bugfix', method: 'direct' })],
      { allSessions: false, sessionId: 's1' },
      '2026-01-01T00:00:00.000Z'
    );
    expect(report.tasks[0]?.detail).toEqual({ taskKind: 'bugfix', method: 'direct' });
    expect(report.counts.byUserDecision).toEqual({ 'not-recorded': 1 });
    expect(report.totals.humanInterventions).toBe(0);
    expect(report.totals.tasksWithHumanInterventions).toBe(0);
    const markdown = renderTaskOutcomeMarkdown(report);
    expect(markdown).toContain('| userDecision | humanInterventions |');
    expect(markdown).toContain('- userDecision: not-recorded=1');
    const row = markdown.split('\n').find((line) => line.startsWith('| 2026-12-23'));
    const cells = row?.split('|').map((cell) => cell.trim()) ?? [];
    expect(cells[14]).toBe('');
    expect(cells[15]).toBe('');
  });

  it('when a cell contains pipes or newlines, should escape them in the Markdown table', () => {
    // given: a report task whose kind string has a pipe and a newline
    // when: the Markdown is rendered
    // then: the cell stays on one line with escaped pipes
    const report = buildTaskOutcomeReport(
      [taskEvent('2026-12-23T00:00:00.000Z', 's1', { taskKind: 'a|b\nc', method: 'direct' })],
      { allSessions: false, sessionId: 's1' },
      '2026-01-01T00:00:00.000Z'
    );
    const markdown = renderTaskOutcomeMarkdown(report);
    expect(markdown).toContain('a\\|b c');
  });
});

describe('commit-derived task outcome fields', () => {
  it('when changed paths span directories, should derive stable path patterns', () => {
    // given: files in a service directory, a nested page area, a root file and a package
    // when: derivePathPatterns runs
    // then: each path collapses to its sorted directory prefix (root files stay whole)
    expect(
      derivePathPatterns([
        'src/services/asset.ts',
        'src/pages/data-manage/components/modal.tsx',
        'mock/asset.ts',
        'packages/shared/shared-ui/src/index.ts'
      ])
    ).toEqual(['mock', 'packages/shared/shared-ui', 'src/pages/data-manage', 'src/services']);
  });
});
