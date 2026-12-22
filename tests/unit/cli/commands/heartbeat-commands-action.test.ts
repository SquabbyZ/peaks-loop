// tests/unit/cli/commands/heartbeat-commands-action.test.ts
//
// Branch coverage for the `peaks sub-agent heartbeat` write path: lease hints,
// optional note/usage/stage forwarding, terminal auto-release, stop-assertion
// refusal, border violations, path guards and the writer-error catch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runHeartbeatAction } from '../../../../src/cli/commands/heartbeat-commands-action.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { makeBorders } from '../../services/dispatch/_borders-fixtures.js';
import type { DispatchBorders } from '../../../../src/services/dispatch/borders-types.js';

declareDimensions('tests/unit/cli/commands/heartbeat-commands-action.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const __calls = vi.hoisted(() => ({
  releases: [] as unknown[],
  logs: [] as unknown[]
}));

type WriterModule = typeof import('../../../../src/services/dispatch/dispatch-record-writer.js');
type LoggerModule = typeof import('../../../../src/services/log/logger.js');

vi.mock('../../../../src/services/dispatch/dispatch-record-writer.js', async (importOriginal) => {
  const actual = await importOriginal<WriterModule>();
  return {
    ...actual,
    tryAutoReleaseLease: (args: unknown): void => {
      __calls.releases.push(args);
    }
  };
});

vi.mock('../../../../src/services/log/logger.js', async (importOriginal) => {
  const actual = await importOriginal<LoggerModule>();
  return {
    ...actual,
    writeLogEntry: (entry: unknown): string | null => {
      __calls.logs.push(entry);
      return null;
    }
  };
});

const ws = withTmpWorkspacePerTest('peaks-heartbeat-action-');

const SID = '2026-12-23-session-hb-action';
const LEASE_ID = 'a1b2c3d4e5f60718';

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  __calls.releases.length = 0;
  __calls.logs.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  __calls.releases.length = 0;
  __calls.logs.length = 0;
});

function createRecord(
  overrides: {
    requestId?: string;
    leaseId?: string;
    borders?: DispatchBorders;
  } = {}
): string {
  const leaseId = overrides.leaseId ?? null;
  return writeInitialDispatchRecord({
    projectRoot: ws().path,
    sessionId: SID,
    requestId: overrides.requestId ?? 'rid-hb',
    role: 'rd',
    prompt: 'do the work',
    toolCall: { name: 'Task', args: {} },
    batchId: 'batch-hb',
    ...(overrides.borders !== undefined ? { borders: overrides.borders } : {}),
    leaseId
  }).path;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

async function heartbeat(options: Parameters<typeof runHeartbeatAction>[1]): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  await runHeartbeatAction(io, options);
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) successful heartbeat writes', () => {
  it('when a running heartbeat supplies note, usage and stage, should print the lease hint and promote the stage', async () => {
    // given: a dispatch record owning a lease
    // when:  a running heartbeat carries note, steps, cost and stage
    // then:  the success envelope reports the lease hint and the stage is stored
    const recordPath = createRecord({ leaseId: LEASE_ID });
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      note: 'halfway',
      steps: '1',
      costUsd: '0.25',
      stage: 'planning',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({
      envelopeVersion: '2.2.0',
      recordPath,
      status: 'running',
      truncated: false
    });
    expect(String(envelope.data['leaseHint'])).toContain(LEASE_ID);
    const stored = readRecord(recordPath);
    expect(stored.stage).toBe('planning');
    expect(stored.heartbeats).toHaveLength(1);
    expect(stored.heartbeats[0]?.note).toBe('halfway');
    expect(__calls.releases).toHaveLength(0);
    expect(__calls.logs).toHaveLength(1);
  });

  it('when a heartbeat omits note, usage, stage and lease, should report a null lease hint', async () => {
    // given: a dispatch record with no lease
    // when:  a minimal heartbeat runs
    // then:  optional fields are omitted and leaseHint is null
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '0',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(true);
    expect(envelope.data['leaseHint']).toBeNull();
    const stored = readRecord(recordPath);
    expect(stored.stage).toBeNull();
    expect(stored.heartbeats[0]?.note).toBeNull();
    expect(__calls.releases).toHaveLength(0);
  });

  it('when project is omitted, should trust the current working directory', async () => {
    // given: the process cwd is the temp workspace
    // when:  a heartbeat runs without --project
    // then:  the path guard passes and the heartbeat succeeds
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '25',
      json: true
    });
    expect(envelope.ok).toBe(true);
    expect(readRecord(recordPath).heartbeats).toHaveLength(1);
  });

  it('when the status is done and a lease is owned, should trigger the auto-release hook', async () => {
    // given: a dispatch record owning a lease and a done heartbeat
    // when:  the terminal heartbeat is written
    // then:  the detached release hook is invoked with the lease identity
    const recordPath = createRecord({ leaseId: LEASE_ID });
    const envelope = await heartbeat({
      record: recordPath,
      status: 'done',
      progress: '100',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(true);
    expect(__calls.releases).toHaveLength(1);
    expect(__calls.releases[0]).toMatchObject({ leaseId: LEASE_ID, sessionId: SID });
  });

  it('when the status is done without a lease, should not trigger auto-release', async () => {
    // given: a dispatch record with no lease
    // when:  a done heartbeat is written
    // then:  no release hook runs
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'done',
      progress: '100',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(true);
    expect(__calls.releases).toHaveLength(0);
  });
});

describe('(behavior) border and stop-assertion refusals', () => {
  it('when a done heartbeat has an unmet stop assertion, should block before appending', async () => {
    // given: a bordered record whose prd artifact lacks the acceptance section
    // when:  a done heartbeat runs
    // then:  it fails with STOP_ASSERTION_UNMET and writes no heartbeat
    const artifact = join(ws().path, '.peaks', '_runtime', SID, 'prd', 'requests', 'rid-unmet.md');
    mkdirSync(join(artifact, '..'), { recursive: true });
    writeFileSync(artifact, '# PRD\n\n## Goals\n- g\n', 'utf8');
    const recordPath = createRecord({
      requestId: 'rid-unmet',
      borders: makeBorders({ gate: 'prd:handed-off', ref: 'request:rid-unmet' })
    });
    const envelope = await heartbeat({
      record: recordPath,
      status: 'done',
      progress: '100',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('STOP_ASSERTION_UNMET');
    expect(process.exitCode).toBe(1);
    expect(readRecord(recordPath).heartbeats).toHaveLength(0);
  });

  it('when reported steps exceed the declared budget, should print BORDER_VIOLATION and log it', async () => {
    // given: a bordered record with a step budget of two
    // when:  a heartbeat reports five cumulative steps
    // then:  the border violation failure is printed and logged
    const recordPath = createRecord({
      borders: makeBorders({ maxSteps: 2, maxCostUsd: 5 })
    });
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      steps: '5',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('BORDER_VIOLATION');
    expect(process.exitCode).toBe(1);
    expect(readRecord(recordPath).heartbeats).toHaveLength(1);
    expect(__calls.logs).toHaveLength(1);
  });
});

describe('(integration) path and validation guards', () => {
  it('when --record is absent, should reject INVALID_RECORD_PATH with the empty marker', async () => {
    // given: a heartbeat call with no record option at all
    // when:  the action resolves the record path
    // then:  it fails with the empty marker in the message and a null recordPath
    const envelope = await heartbeat({ status: 'running', progress: '50', json: true });
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_RECORD_PATH');
    expect(envelope.message).toContain('(empty)');
    expect(envelope.data['recordPath']).toBeNull();
    expect(process.exitCode).toBe(1);
  });

  it('when --record points at a missing file, should reject INVALID_RECORD_PATH naming the path', async () => {
    // given: a record path that does not exist on disk
    // when:  the heartbeat action runs
    // then:  the failure envelope names the missing path
    const missing = join(ws().path, 'missing-record.json');
    const envelope = await heartbeat({
      record: missing,
      status: 'running',
      progress: '50',
      json: true
    });
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_RECORD_PATH');
    expect(envelope.message).toContain(missing);
    expect(envelope.data['recordPath']).toBe(missing);
  });

  it('when --stage is unknown, should reject INVALID_STAGE before writing', async () => {
    // given: a valid record and an unbounded stage label
    // when:  the heartbeat action runs
    // then:  it fails with INVALID_STAGE and leaves the record untouched
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      stage: 'bogus-stage',
      project: ws().path,
      json: true
    });
    expect(envelope.code).toBe('INVALID_STAGE');
    expect(envelope.ok).toBe(false);
    expect(readRecord(recordPath).heartbeats).toHaveLength(0);
  });

  it('when --steps is negative, should reject INVALID_STEPS before writing', async () => {
    // given: a valid record and an invalid steps value
    // when:  the heartbeat action runs
    // then:  it fails with INVALID_STEPS and leaves the record untouched
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      steps: '-1',
      project: ws().path,
      json: true
    });
    expect(envelope.code).toBe('INVALID_STEPS');
    expect(envelope.ok).toBe(false);
    expect(readRecord(recordPath).heartbeats).toHaveLength(0);
  });

  it('when the record file is corrupt, should catch the writer error and report its code', async () => {
    // given: a record path whose file content is not valid JSON
    // when:  the heartbeat action runs
    // then:  the writer error is caught and rendered as INVALID_RECORD_JSON
    const recordPath = createRecord();
    writeFileSync(recordPath, 'not valid json', 'utf8');
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      project: ws().path,
      json: true
    });
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_RECORD_JSON');
    expect(envelope.nextActions[0]).toContain('record file is corrupted');
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) success envelope fields', () => {
  it('when a heartbeat succeeds, should print command, warnings and the next action hint', async () => {
    // given: a valid record
    // when:  a running heartbeat is printed
    // then:  the envelope has empty warnings and the fire-and-forget hint
    const recordPath = createRecord();
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '10',
      project: ws().path,
      json: true
    });
    expect(envelope).toMatchObject({
      ok: true,
      command: 'sub-agent.heartbeat',
      warnings: []
    });
    expect(envelope.nextActions).toEqual([
      'Continue business logic; heartbeat is fire-and-forget.'
    ]);
  });
});

describe('(a11y) failure envelopes', () => {
  it('when a border violation occurs, should carry the failure-exit next action', async () => {
    // given: a bordered record and over-budget steps
    // when:  the heartbeat action runs
    // then:  the next action names the existing peaks job block route
    const recordPath = createRecord({
      borders: makeBorders({ maxSteps: 1, maxCostUsd: 5 })
    });
    const envelope = await heartbeat({
      record: recordPath,
      status: 'running',
      progress: '50',
      steps: '2',
      project: ws().path,
      json: true
    });
    expect(envelope.nextActions[0]).toContain('peaks job block');
  });
});
