// tests/unit/services/dispatch/borders-lifecycle.test.ts
//
// Dispatch-record lifecycle coverage for the bounded-subtask borders: additive
// declaration on new records, legacy read compatibility, step/cost violation
// stop traces, post-stop guards, and liveness readability.
//
// Dimensions covered: behavior, integration (real tmp fs + records), render.
// Omitted: a11y (no user-visible text or exit code).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  appendHeartbeat,
  markCompleted,
  readRecord,
  setStage,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { assertSafeDispatchRecordPath } from '../../../../src/services/security/safe-settings-path.js';
import { judgeDispatchLiveness } from '../../../../src/services/dispatch/dispatch-liveness.js';
import { recordBorderViolation } from '../../../../src/services/dispatch/borders-enforcement.js';
import { buildBorderViolation } from '../../../../src/services/dispatch/borders-evaluator.js';
import { FAILURE_EXIT_REF } from '../../../../src/services/dispatch/borders-types.js';
import { runLiveness } from '../../../../src/cli/commands/sub-agent-liveness-runner.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-types.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-lifecycle.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the lifecycle emits records and JSON, not user-visible text' }]
);

const SID = 'sid-borders-lifecycle';
const RID = 'rid-borders-lifecycle';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-19T06:00:00.000Z');
const T1 = (): Date => new Date('2026-12-19T06:01:00.000Z');
const T2 = (): Date => new Date('2026-12-19T06:02:00.000Z');

let ws: TmpWorkspace;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-borders-lifecycle-');
});

afterEach(() => {
  cleanupTmpWorkspace();
});

function writeRecord(input: {
  requestId?: string;
  role?: string;
  borders?: ReturnType<typeof makeBorders>;
  withBorders?: boolean;
}): { path: string; record: DispatchRecord } {
  const { path, record } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId: input.requestId ?? RID,
    role: input.role ?? 'rd',
    prompt: 'do bordered work',
    toolCall: TOOL_CALL,
    batchId: 'batch-borders',
    now: T0,
    ...(input.withBorders !== false ? { borders: input.borders ?? makeBorders() } : {})
  });
  return { path, record };
}

function readRaw(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function legacyRecord(version: string | number): Record<string, unknown> {
  return {
    version,
    createdAt: '2026-10-08T18:58:57.059Z',
    completedAt: null,
    outcome: 'no-execution',
    artifactPaths: [],
    disposed: false,
    disposedAt: null,
    role: 'rd',
    requestId: 'rid-legacy',
    sessionId: 'sid-legacy',
    prompt: 'p',
    toolCall: { name: 'Task', args: {} },
    batchId: 'legacy-batch',
    heartbeats: [],
    lastBeatAt: null,
    status: 'running',
    stage: null,
    leaseId: null,
    isolationStartedAt: null,
    serviceKill: [],
    mergeBackAttempts: 0,
    workflowId: null,
    graphNodeId: null,
    graphRef: null,
    mode: 'in-process',
    vendor: null,
    autoCompactEvents: [],
    tokenUsage: null,
    auditPlan: null
  };
}

describe('Scenario: render — new dispatch records carry the declaration', () => {
  it('when a new record is written without explicit borders, should resolve defaults into raw JSON', () => {
    // given: a fresh project with no preferences or role registry
    // when:  a new dispatch record is written
    // then:  the raw JSON carries all four borders plus failure exit
    const { path, record } = writeRecord({ withBorders: false });
    const raw = readRaw(path);
    const borders = raw.borders as Record<string, unknown>;
    expect(record.borders?.version).toBe(1);
    expect(record.borders?.stepBudget.maxSteps).toBe(24);
    expect(record.borders?.costBudget.maxCostUsd).toBe(5);
    expect(record.borders?.toolFace.allowedTools).toEqual([
      'read',
      'write',
      'edit',
      'shell',
      'search'
    ]);
    expect(record.borders?.stopAssertion).toEqual({
      gate: 'prd:handed-off',
      ref: 'request:rid-borders-lifecycle'
    });
    expect(borders).toMatchObject({
      version: 1,
      stepBudget: { maxSteps: 24 },
      costBudget: { maxCostUsd: 5 },
      failureExit: FAILURE_EXIT_REF
    });
    expect(record.version).toBe('4.1.0');
    expect(record.observedSteps).toBeUndefined();
    expect(record.borderViolations).toBeUndefined();
  });
});

describe('Scenario: integration — legacy and malformed records read safely', () => {
  it('when legacy versions are read, should leave border fields absent and bytes unchanged', () => {
    // given: legacy records across seven versions with no border fields
    // when:  each record is read through readRecord
    // then:  it parses with border fields undefined and raw bytes unchanged
    const dir = join(ws.path, '.peaks', '_sub_agents', 'sid-legacy');
    mkdirSync(dir, { recursive: true });
    for (const version of [1, 2, 3, '3.1', '3.2', '4.0.0', '4.1.0'] as const) {
      const path = join(dir, `dispatch-rid-legacy-${String(version)}.json`);
      writeFileSync(path, JSON.stringify(legacyRecord(version)), 'utf8');
      const before = readFileSync(path, 'utf8');
      const record = readRecord(path);
      expect(record.version).toBe('4.1.0');
      expect(record.borders).toBeUndefined();
      expect(record.observedSteps).toBeUndefined();
      expect(record.borderViolations).toBeUndefined();
      expect(readFileSync(path, 'utf8')).toBe(before);
    }
  });

  it('when border fields are malformed, should drop invalid shapes and keep valid traces', () => {
    // given: a raw record with malformed borders, bad steps and mixed violations
    // when:  the record is read
    // then:  malformed fields read as absent and only valid violations survive
    const dir = join(ws.path, '.peaks', '_sub_agents', 'sid-malformed');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'dispatch-rid-malformed.json');
    const valid = {
      id: 'step-budget:3',
      kind: 'step-budget',
      role: 'rd',
      limit: 2,
      observed: 3,
      message: 'step-budget exceeded: observed 3 > max 2',
      at: '2026-12-19T06:00:00.000Z'
    };
    writeFileSync(
      path,
      JSON.stringify({
        ...legacyRecord('4.1.0'),
        borders: { version: 1, stepBudget: { maxSteps: -1 } },
        observedSteps: -2,
        borderViolations: [{ id: 'broken' }, valid, { ...valid, kind: 'unknown-kind' }]
      }),
      'utf8'
    );
    const record = readRecord(path);
    expect(record.borders).toBeUndefined();
    expect(record.observedSteps).toBeUndefined();
    expect(record.borderViolations).toEqual([valid]);
  });
});

describe('Scenario: behavior — step-budget violation stops and guards the record', () => {
  it('when steps reach N then N+1 is reported, should stop with a full trace', () => {
    // given: a record capped at 2 steps
    // when:  heartbeat reports 2 steps then 3 steps
    // then:  the first stays running and the second fails with a step trace
    const { path } = writeRecord({ borders: makeBorders({ maxSteps: 2 }) });
    const atLimit = appendHeartbeat({
      recordPath: path,
      status: 'running',
      progress: 20,
      steps: 2,
      now: T1
    });
    expect(atLimit.borderViolation).toBeUndefined();
    expect(atLimit.record.status).toBe('running');
    expect(atLimit.record.observedSteps).toBe(2);
    expect(atLimit.record.borderViolations).toBeUndefined();

    const beyond = appendHeartbeat({
      recordPath: path,
      status: 'running',
      progress: 30,
      steps: 3,
      now: T2
    });
    const trace = beyond.record.borderViolations?.[0];
    expect(beyond.borderViolation).toBeDefined();
    expect(beyond.record.status).toBe('failed');
    expect(beyond.record.outcome).toBe('failed');
    expect(beyond.record.completedAt).toBe(T2().toISOString());
    expect(trace).toMatchObject({
      kind: 'step-budget',
      role: 'rd',
      limit: 2,
      observed: 3,
      message: 'step-budget exceeded: observed 3 > max 2',
      at: T2().toISOString(),
      recordPath: path,
      evidence: 'heartbeat#2',
      failureExit: FAILURE_EXIT_REF
    });
    expect(trace?.id).toBe('step-budget:3');
  });

  it('when a stopped record receives more updates, should reject them and keep failed', () => {
    // given: a record stopped by a step-budget violation
    // when:  another heartbeat and setStage and a success completion are attempted
    // then:  the updates error or keep the record failed with the same trace
    const { path } = writeRecord({ borders: makeBorders({ maxSteps: 1 }) });
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, steps: 2, now: T1 });
    let heartbeatCode: string | undefined;
    try {
      appendHeartbeat({ recordPath: path, status: 'running', progress: 50, steps: 2, now: T2 });
    } catch (error) {
      heartbeatCode = (error as { code?: string }).code;
    }
    expect(heartbeatCode).toBe('BORDER_STOPPED');
    let stageCode: string | undefined;
    try {
      setStage({ recordPath: path, stage: 'writing', now: T2 });
    } catch (error) {
      stageCode = (error as { code?: string }).code;
    }
    expect(stageCode).toBe('BORDER_STOPPED');
    markCompleted({
      recordPath: path,
      outcome: 'success',
      status: 'done',
      projectRoot: ws.path,
      now: T2
    });
    const after = readRecord(path);
    expect(after.status).toBe('failed');
    expect(after.outcome).toBe('failed');
    expect(after.borderViolations).toHaveLength(1);
    expect(after.borderViolations?.[0]?.kind).toBe('step-budget');
  });

  it('when the same violation is recorded twice, should not duplicate the trace', () => {
    // given: a record already stopped with a step-budget trace
    // when:  the same violation id is recorded again
    // then:  the trace list keeps one entry and the record stays failed
    const { path } = writeRecord({ borders: makeBorders({ maxSteps: 2 }) });
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, steps: 3, now: T1 });
    const duplicate = buildBorderViolation(
      'step-budget',
      'rd',
      2,
      3,
      'step-budget exceeded: observed 3 > max 2'
    );
    const result = recordBorderViolation({
      recordPath: path,
      violation: duplicate,
      now: T2,
      projectRoot: ws.path
    });
    expect(result.record.borderViolations).toHaveLength(1);
    expect(result.record.status).toBe('failed');
  });
});

describe('Scenario: behavior — cost-budget violation stops and keeps usage', () => {
  it('when cost reaches C then C+epsilon, should stop and preserve usage values', () => {
    // given: a record capped at 1 USD and no prior token usage
    // when:  heartbeat reports cost 1 then 1.01
    // then:  the first is ok and the second fails with a cost trace
    const { path } = writeRecord({ borders: makeBorders({ maxCostUsd: 1 }) });
    const atCap = appendHeartbeat({
      recordPath: path,
      status: 'running',
      progress: 20,
      costUsd: 1,
      now: T1
    });
    expect(atCap.borderViolation).toBeUndefined();
    expect(atCap.record.tokenUsage).toEqual({
      promptTokens: 0,
      completionTokens: 0,
      totalCostUsd: 1
    });
    const beyond = appendHeartbeat({
      recordPath: path,
      status: 'running',
      progress: 40,
      costUsd: 1.01,
      now: T2
    });
    expect(beyond.record.status).toBe('failed');
    expect(beyond.record.tokenUsage?.totalCostUsd).toBe(1.01);
    expect(beyond.record.borderViolations?.[0]).toMatchObject({
      kind: 'cost-budget',
      limit: 1,
      observed: 1.01,
      message: 'cost-budget exceeded: observed 1.01 > max 1',
      failureExit: FAILURE_EXIT_REF
    });
  });

  it('when no cost is reported, should not fabricate a violation or clear the cap', () => {
    // given: a record capped at 1 USD with null token usage
    // when:  a normal heartbeat without cost arrives
    // then:  it stays running and the declared cost cap remains on the record
    const { path } = writeRecord({ borders: makeBorders({ maxCostUsd: 1 }) });
    const beat = appendHeartbeat({ recordPath: path, status: 'running', progress: 10, now: T1 });
    expect(beat.borderViolation).toBeUndefined();
    expect(beat.record.status).toBe('running');
    expect(beat.record.tokenUsage).toBeNull();
    expect(readRecord(path).borders?.costBudget.maxCostUsd).toBe(1);
  });
});

describe('Scenario: integration — liveness and row readability', () => {
  it('when a stopped record is judged, should be terminal with the violation reason', () => {
    // given: a record stopped by a step-budget violation
    // when:  the pure liveness judge runs
    // then:  it is terminal and its reason carries the violation message
    const { path } = writeRecord({ borders: makeBorders({ maxSteps: 2 }) });
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, steps: 3, now: T1 });
    const record = readRecord(path);
    const verdict = judgeDispatchLiveness(record, T2());
    expect(verdict.state).toBe('terminal');
    expect(verdict.reason).toContain('border violation: step-budget exceeded: observed 3 > max 2');
  });

  it('when the liveness probe runs, should expose violation count and message on the row', async () => {
    // given: a stopped record in the session directory
    // when:  the read-only liveness runner runs
    // then:  its JSON row carries the violation count and message
    const { path } = writeRecord({ borders: makeBorders({ maxSteps: 2 }) });
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, steps: 3, now: T1 });
    const { io, captured } = makeCapturedIo();
    await runLiveness({ project: ws.path, sessionId: SID, json: true }, io);
    const envelope = JSON.parse(captured.text()) as {
      data: {
        dispatches: Array<{
          recordPath: string;
          status: string;
          liveness: string;
          reason: string;
          borderViolationCount?: number;
          borderViolation?: string;
        }>;
      };
    };
    const row = envelope.data.dispatches.find((entry) => entry.recordPath === path);
    expect(row?.status).toBe('failed');
    expect(row?.liveness).toBe('terminal');
    expect(row?.borderViolationCount).toBe(1);
    expect(row?.borderViolation).toContain('step-budget exceeded');
  });

  it('when a record path escapes the session tree, should be refused by the safe-path guard', () => {
    // given: a path outside the project's sub-agent directory
    // when:  the safe dispatch record path guard runs
    // then:  it refuses with INVALID_RECORD_PATH
    expect(() => assertSafeDispatchRecordPath('/etc/passwd', ws.path)).toThrow(
      /Unsafe dispatch record path/
    );
  });
});
