// tests/unit/cli/commands/dashboard-summary.test.ts
//
// `peaks dashboard summary`: the five-metric observability aggregation, session
// resolution (explicit flag / canonical binding / none), the since-window
// failure, JSON vs pretty output, and the read-failure catch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  emitObservabilityEvent,
  type ObservabilityCategory
} from '../../../../src/services/observability/observability-service.js';

declareDimensions('tests/unit/cli/commands/dashboard-summary.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  aggregateError: null as unknown
}));

vi.mock('../../../../src/services/observability/aggregation.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/observability/aggregation.js')>();
  return {
    ...actual,
    aggregateDashboardMetrics: (
      projectRoot: string,
      sessionId: string,
      since: Date
    ): ReturnType<typeof actual.aggregateDashboardMetrics> => {
      if (control.aggregateError !== null) throw control.aggregateError;
      return actual.aggregateDashboardMetrics(projectRoot, sessionId, since);
    }
  };
});

import { registerDashboardSummaryCommand } from '../../../../src/cli/commands/dashboard-summary.js';

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-dashboard-summary-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.aggregateError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.aggregateError = null;
  cleanupTmpWorkspace();
});

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
};

async function runSummary(args: readonly string[], clearSince = false): Promise<RunResult> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerDashboardSummaryCommand(program, io);
  if (clearSince) {
    program.hook('preAction', (_thisCommand, actionCommand) => {
      actionCommand.setOptionValue('since', undefined);
    });
  }
  await program.parseAsync(['summary', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function emit(
  projectRoot: string,
  sessionId: string,
  category: ObservabilityCategory,
  detail: Record<string, unknown> = {}
): void {
  emitObservabilityEvent(
    {
      schemaVersion: 1,
      ts: new Date().toISOString(),
      sessionId,
      category,
      detail
    },
    { projectRoot }
  );
}

function writeBinding(sessionId: string): void {
  const file = join(ws.path, '.peaks', '_runtime', 'session.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ sessionId, projectRoot: ws.path }), 'utf8');
}

function jsonOutput(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

describe('(integration) metric aggregation and session resolution', () => {
  it('when an explicit session has events in the window, should aggregate the five metric classes', async () => {
    // given: a session with one event in each class and an old event outside the window
    // when: dashboard summary runs with --since 8h and --json
    // then: only in-window events are counted and the envelope reports the window
    const sid = 'sid-events';
    emit(ws.path, sid, 'cycle');
    emit(ws.path, sid, 'token-usage', { totalTokens: 120 });
    emit(ws.path, sid, 'dispatch');
    emit(ws.path, sid, 'post-compact');
    emit(ws.path, sid, 'monotonic-trigger');
    emitObservabilityEvent(
      {
        schemaVersion: 1,
        ts: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
        sessionId: sid,
        category: 'cycle',
        detail: {}
      },
      { projectRoot: ws.path }
    );
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      sid,
      '--since',
      '8h',
      '--json'
    ]);
    const envelope = jsonOutput(captured) as {
      ok: boolean;
      data: {
        sessionId: string;
        since: string;
        sinceMs: number;
        windowStart: string;
        metrics: Record<string, number>;
      };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe(sid);
    expect(envelope.data.since).toBe('8h');
    expect(envelope.data.sinceMs).toBe(28_800_000);
    expect(Number.isNaN(Date.parse(envelope.data.windowStart))).toBe(false);
    expect(envelope.data.metrics).toEqual({
      cycleCount: 1,
      tokenCount: 120,
      dispatchCount: 1,
      compactCount: 1,
      monotonicTriggerCount: 1
    });
    expect(captured.stderr).toEqual([]);
  });

  it('when --project and --since are omitted with a canonical binding, should default to cwd and 24h', async () => {
    // given: a canonical session binding in the current workspace and a session event
    // when: dashboard summary runs with --json and the since option left unset
    // then: cwd and the 24h default window are used and the binding supplies the session
    const sid = 'sid-canonical';
    writeBinding(sid);
    emit(ws.path, sid, 'cycle');
    const { captured, exitCode } = await runSummary(['--json'], true);
    const envelope = jsonOutput(captured) as {
      ok: boolean;
      data: { sessionId: string; since: string; sinceMs: number; metrics: Record<string, number> };
    };
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.sessionId).toBe(sid);
    expect(envelope.data.since).toBe('24h');
    expect(envelope.data.sinceMs).toBe(86_400_000);
    expect(envelope.data.metrics.cycleCount).toBe(1);
  });

  it('when --json is omitted, should print the pretty data payload without the ok wrapper', async () => {
    // given: an explicit session with no events
    // when: dashboard summary runs in text mode
    // then: stdout is the JSON data object and the exit code stays zero
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      'sid-empty',
      '--since',
      '1h'
    ]);
    const payload = jsonOutput(captured) as Record<string, unknown>;
    expect(exitCode).toBe(0);
    expect(payload['sessionId']).toBe('sid-empty');
    expect(payload['since']).toBe('1h');
    expect(payload).not.toHaveProperty('ok');
    expect(captured.stdout[0]).toContain('\n  "sessionId"');
  });
});

describe('(behavior) since-window validation', () => {
  it('when --since is malformed with --json, should emit INVALID_SINCE and exit 1', async () => {
    // given: a malformed duration string and JSON mode
    // when: dashboard summary runs
    // then: the JSON failure envelope names INVALID_SINCE and the exit code is 1
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      'sid-x',
      '--since',
      'not-a-duration',
      '--json'
    ]);
    const envelope = jsonOutput(captured) as Record<string, unknown>;
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'INVALID_SINCE',
      message: '--since must match <n><s|m|h|d> (got not-a-duration)'
    });
    expect(captured.stderr).toEqual([]);
  });

  it('when --since is malformed without --json, should print the message and set exit code 1', async () => {
    // given: a malformed duration string and text mode
    // when: dashboard summary runs
    // then: stdout carries the parse error text and the exit code is 1
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      'sid-x',
      '--since',
      '24'
    ]);
    expect(exitCode).toBe(1);
    expect(captured.stdout.join('')).toContain('--since must match <n><s|m|h|d> (got 24)');
    expect(captured.stdout.join('')).toContain('\n\n');
  });
});

describe('(render) failure envelopes', () => {
  it('when no session id and no canonical binding exist in JSON mode, should emit NO_ACTIVE_SESSION', async () => {
    // given: an empty workspace with no session binding and JSON mode
    // when: dashboard summary runs
    // then: the JSON failure envelope names NO_ACTIVE_SESSION and exits 1
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--since',
      '1h',
      '--json'
    ]);
    const envelope = jsonOutput(captured) as Record<string, unknown>;
    expect(exitCode).toBe(1);
    expect(envelope).toEqual({
      ok: false,
      code: 'NO_ACTIVE_SESSION',
      message: 'no --session-id and no canonical binding'
    });
    expect(captured.stdout[0]?.endsWith('\n')).toBe(false);
  });

  it('when no session id and no canonical binding exist in text mode, should emit the code line', async () => {
    // given: an empty workspace in text mode
    // when: dashboard summary runs
    // then: stdout carries the NO_ACTIVE_SESSION code line and exits 1
    const { captured, exitCode } = await runSummary(['--project', ws.path, '--since', '1h']);
    expect(exitCode).toBe(1);
    expect(captured.stdout.join('')).toContain(
      'NO_ACTIVE_SESSION: no --session-id and no canonical binding\n'
    );
  });

  it('when the aggregation throws in JSON mode, should emit SUMMARY_READ_FAILED', async () => {
    // given: the aggregation boundary throwing an error and JSON mode
    // when: dashboard summary runs with a valid explicit session
    // then: the catch emits SUMMARY_READ_FAILED with the error message and exit 1
    control.aggregateError = new Error('read exploded');
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      'sid-boom',
      '--since',
      '1h',
      '--json'
    ]);
    const envelope = jsonOutput(captured) as Record<string, unknown>;
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SUMMARY_READ_FAILED',
      message: 'read exploded'
    });
  });
});

describe('(a11y) human-visible failure text and exit code', () => {
  it('when aggregation fails in text mode, should print the code and message to stdout with exit 1', async () => {
    // given: the aggregation boundary throwing a plain string-ish error
    // when: dashboard summary runs in text mode
    // then: stdout names SUMMARY_READ_FAILED and process.exitCode is 1
    control.aggregateError = 'plain failure';
    const { captured, exitCode } = await runSummary([
      '--project',
      ws.path,
      '--session-id',
      'sid-boom',
      '--since',
      '1h'
    ]);
    expect(exitCode).toBe(1);
    expect(captured.stdout.join('')).toContain('SUMMARY_READ_FAILED: plain failure');
    expect(captured.stderr).toEqual([]);
  });
});
