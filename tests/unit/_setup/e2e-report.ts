// tests/unit/_setup/e2e-report.ts
//
// Shared report builders for the e2e-check unit tests. They produce the shape
// the real `report-1` document carries — run summary, results, serial groups,
// attempts and per-step cache/model detail — so the two test files stay under
// the file-size cap without duplicating the fixtures.

import type { E2eSuiteRunner, E2eToolState } from '~/src/services/quality/quality-e2e-types.js';

export const TOOL: E2eToolState = { ok: true, path: '/fake/e2e/dist/cli/bin.js' };
export const REPLAY = [{ name: 'smoke', file: 'e2e/smoke.e2e.ts', mode: 'replay' }];
export const LIVE = [{ name: 'checkout', file: 'e2e/checkout.e2e.ts', mode: 'live' }];

export type StepShape = Record<string, unknown>;

export function selfStep(label: string): StepShape {
  return {
    id: label,
    label,
    status: 'passed',
    cache: { mode: 'self-finalized', replayedActions: 3, totalActions: 3 }
  };
}

/** A step whose cache replayed but whose metrics still report a model call. */
export function countedStep(label: string): StepShape {
  return {
    id: label,
    label,
    status: 'passed',
    cache: { mode: 'self-finalized', replayedActions: 1, totalActions: 1 },
    metrics: { modelCalls: 1 }
  };
}

export function healedStep(label: string): StepShape {
  return {
    id: label,
    label,
    status: 'passed',
    cache: { mode: 'agent-concluded', reason: 'ui-drift', replayedActions: 1, totalActions: 3 },
    model: { model: 'vision-model' }
  };
}

export function liveStep(label: string): StepShape {
  return {
    id: label,
    label,
    status: 'passed',
    model: { model: 'vision-model' },
    metrics: { modelCalls: 2 }
  };
}

export function testResult(
  title: string,
  steps: StepShape[],
  status = 'passed'
): Record<string, unknown> {
  return {
    file: 'e2e/smoke.e2e.ts',
    titlePath: ['smoke', title],
    status,
    selected: true,
    attempts: [{ steps }]
  };
}

/** One serial group whose single member runs the given steps. */
export function serialGroup(
  title: string,
  memberStatus: string,
  steps: StepShape[],
  groupStatus = memberStatus
): Record<string, unknown> {
  return {
    file: 'e2e/serial.e2e.ts',
    titlePath: ['serial', title],
    status: groupStatus,
    memberTestIds: [title],
    attempts: [{ members: [{ id: title, testId: title, status: memberStatus, steps }] }]
  };
}

/** The zero-step duplicate row a real report carries in `results` for a serial member. */
export function serialMemberRow(title: string): Record<string, unknown> {
  return {
    file: 'e2e/serial.e2e.ts',
    titlePath: ['serial', title],
    status: 'passed',
    selected: true,
    serialGroupId: 'serial-group-1',
    attempts: []
  };
}

/** Build a report; the `over` fields override the values derived from the results. */
export function reportDocument(
  results: Record<string, unknown>[],
  over: {
    readonly status?: string;
    readonly failed?: number;
    readonly executed?: number;
    readonly skipped?: number;
    readonly serialGroups?: readonly unknown[];
    readonly usage?: Readonly<Record<string, number>>;
  } = {}
): Record<string, unknown> {
  const derived = results.filter((entry) =>
    ['failed', 'timed-out', 'interrupted', 'flaky'].includes(String(entry['status']))
  ).length;
  const status = over.status ?? (derived === 0 ? 'passed' : 'failed');
  return {
    schemaVersion: 'report-1',
    run: {
      status,
      exitCode: status === 'passed' ? 0 : status === 'error' ? 2 : 1,
      summary: {
        selected: results.length,
        executed: over.executed ?? results.length,
        passed: results.length - derived,
        failed: over.failed ?? derived,
        interrupted: 0,
        flaky: 0,
        skipped: over.skipped ?? 0
      },
      results,
      ...(over.serialGroups === undefined ? {} : { serialGroups: over.serialGroups }),
      ...(over.usage === undefined ? {} : { usage: over.usage })
    }
  };
}

export function fixedRunner(document: unknown): {
  runner: E2eSuiteRunner;
  calls: () => number;
} {
  let calls = 0;
  return {
    runner: async () => {
      calls += 1;
      return { exitCode: 0, report: document, reportFound: true, error: null };
    },
    calls: () => calls
  };
}

/** One runner call per document, in order; the last document repeats. */
export function sequenceRunner(documents: readonly unknown[]): {
  runner: E2eSuiteRunner;
  calls: () => number;
} {
  let calls = 0;
  return {
    runner: async () => {
      const document = documents[calls] ?? documents[documents.length - 1] ?? null;
      calls += 1;
      return { exitCode: 0, report: document, reportFound: document !== null, error: null };
    },
    calls: () => calls
  };
}
