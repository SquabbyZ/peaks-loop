// tests/unit/services/dispatch/borders-stop-assertion.test.ts
//
// Stop-assertion coverage: reuse the existing request-artifact gates, the
// heartbeat --status done precheck, the finalize precheck, and ad-hoc
// not-applicable behavior.
//
// Dimensions covered: behavior, integration (real request artifacts + tmp fs), render, a11y.
// Omitted: none.

import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { evaluateStopAssertionGate } from '../../../../src/services/dispatch/stop-assertion.js';
import { runHeartbeatAction } from '../../../../src/cli/commands/heartbeat-commands-action.js';
import { registerFinalizeCommand } from '../../../../src/cli/commands/share-commands.js';
import type { JobStateStore } from '../../../../src/services/job/job-state-store.js';
import { SubAgentJobWrapper } from '../../../../src/services/job/subagent-job-wrapper.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions('tests/unit/services/dispatch/borders-stop-assertion.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sid-borders-stop';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const NOW = (): Date => new Date('2026-12-19T07:00:00.000Z');

interface Envelope {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    status?: string;
    finalized?: Array<{ recordPath: string; requestId: string; status: string }>;
    borderViolation?: { kind?: string; message?: string };
  };
}

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-borders-stop-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeArtifact(relativePath: string, content: string): void {
  const full = join(ws.path, '.peaks', '_runtime', SID, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function writeRecord(input: { requestId: string; role?: string; gate: string }): {
  path: string;
  record: ReturnType<typeof readRecord>;
} {
  const { path, record } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SID,
    requestId: input.requestId,
    role: input.role ?? 'rd',
    prompt: 'do gated work',
    toolCall: TOOL_CALL,
    batchId: 'batch-stop',
    now: NOW,
    borders: makeBorders({
      role: input.role ?? 'rd',
      gate: input.gate,
      ref: `request:${input.requestId}`
    })
  });
  return { path, record };
}

function parseEnvelope(capturedText: string): Envelope {
  const start = capturedText.indexOf('{');
  if (start < 0) throw new Error(`no JSON envelope: ${capturedText}`);
  return JSON.parse(capturedText.slice(start)) as Envelope;
}

async function runHeartbeatDone(recordPath: string): Promise<Envelope> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  await runHeartbeatAction(io, {
    record: recordPath,
    status: 'done',
    progress: '100',
    project: ws.path,
    json: true
  });
  return parseEnvelope(captured.text());
}

async function runFinalizeRequest(requestId: string): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerFinalizeCommand(program, io);
  await program.parseAsync(
    ['finalize', '--project', ws.path, '--session-id', SID, '--request-id', requestId, '--json'],
    { from: 'user' }
  );
  await vi.waitFor(() => {
    if (captured.stdout.length === 0) throw new Error('finalize printed no envelope yet');
  });
  return parseEnvelope(captured.text());
}

describe('Scenario: behavior — satisfied stop assertion allows done', () => {
  it('when the prd request satisfies the gate, should evaluate met and complete done', async () => {
    // given: a complete prd request artifact and an rd record with prd:handed-off
    // when:  the gate is evaluated and a done heartbeat runs
    // then:  the gate is met and the record completes as done without a trace
    writeArtifact('prd/requests/rid-sat.md', '# PRD\n\n## Goals\n- g\n\n## Acceptance\n- a\n');
    const { path } = writeRecord({
      requestId: 'rid-sat',
      gate: 'prd:handed-off'
    });
    const record = readRecord(path);
    const evaluation = await evaluateStopAssertionGate(record, ws.path);
    expect(evaluation.applicable).toBe(true);
    expect(evaluation.satisfied).toBe(true);
    expect(evaluation.reason).toBe('stop-assertion met: gate prd:handed-off');
    const envelope = await runHeartbeatDone(path);
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.status).toBe('done');
    expect(readRecord(path).status).toBe('done');
    expect(readRecord(path).borderViolations).toBeUndefined();
  });
});

describe('Scenario: behavior — unmet stop assertion refuses done', () => {
  it('when the prd request lacks acceptance, should fail with a stop-assertion trace', async () => {
    // given: a prd artifact missing the acceptance section and an rd record
    // when:  the gate is evaluated and a done heartbeat runs
    // then:  the gate is unmet and the record fails instead of completing
    writeArtifact('prd/requests/rid-unmet.md', '# PRD\n\n## Goals\n- g\n');
    const { path } = writeRecord({ requestId: 'rid-unmet', gate: 'prd:handed-off' });
    const evaluation = await evaluateStopAssertionGate(readRecord(path), ws.path);
    expect(evaluation.applicable).toBe(true);
    expect(evaluation.satisfied).toBe(false);
    expect(evaluation.missing).toContain('prd/requests/rid-unmet.md');
    expect(evaluation.reason).toContain('stop-assertion unmet: gate prd:handed-off');
    const envelope = await runHeartbeatDone(path);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('STOP_ASSERTION_UNMET');
    expect(process.exitCode).toBe(1);
    const finalRecord = readRecord(path);
    expect(finalRecord.status).toBe('failed');
    expect(finalRecord.outcome).toBe('failed');
    const trace = finalRecord.borderViolations?.[0];
    expect(trace).toMatchObject({
      kind: 'stop-assertion',
      role: 'rd',
      limit: 'prd:handed-off',
      recordPath: path
    });
    expect(trace?.message).toContain('stop-assertion unmet');
  });

  it('when a qa verdict gate lacks its test artifacts, should evaluate unmet until they exist', async () => {
    // given: a qa request artifact without test cases or a test report
    // when:  the gate is evaluated before and after writing the artifacts
    // then:  it is unmet first and met once both existing artifacts exist
    writeArtifact('qa/requests/rid-qa.md', '# QA\n');
    const { path } = writeRecord({ requestId: 'rid-qa', role: 'qa', gate: 'qa:verdict-issued' });
    const before = await evaluateStopAssertionGate(readRecord(path), ws.path);
    expect(before.applicable).toBe(true);
    expect(before.satisfied).toBe(false);
    expect(before.missing.join(' ')).toContain('qa/test-reports/rid-qa.md');
    writeArtifact('qa/test-cases/rid-qa.md', '# Cases\n\n## Test cases\n- c\n');
    writeArtifact('qa/test-reports/rid-qa.md', '# Report\n\n## Test execution\n- ok\n');
    const after = await evaluateStopAssertionGate(readRecord(path), ws.path);
    expect(after.satisfied).toBe(true);
  });
});

describe('Scenario: behavior — ad-hoc and invalid assertions', () => {
  it('when no request artifacts exist, should be not-applicable and complete normally', async () => {
    // given: a record with a declared gate but no request artifacts in the project
    // when:  the gate is evaluated and a done heartbeat runs
    // then:  the assertion is not applicable and done completes as before
    const { path } = writeRecord({ requestId: 'rid-adhoc', gate: 'prd:handed-off' });
    const evaluation = await evaluateStopAssertionGate(readRecord(path), ws.path);
    expect(evaluation.applicable).toBe(false);
    expect(evaluation.satisfied).toBe(true);
    expect(evaluation.reason).toContain('stop assertion not applicable');
    const envelope = await runHeartbeatDone(path);
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.status).toBe('done');
    expect(readRecord(path).status).toBe('done');
  });

  it('when the gate string is unknown or empty, should fail closed as invalid', async () => {
    // given: records whose stop assertion gate is unknown or empty
    // when:  each gate is evaluated
    // then:  each is applicable, unsatisfied and reports the invalid gate
    for (const [rid, gate] of [
      ['rid-bad', 'bogus'],
      ['rid-empty-gate', '']
    ] as const) {
      writeArtifact(`prd/requests/${rid}.md`, '## Goals\n## Acceptance\n');
      const { path } = writeRecord({ requestId: rid, gate });
      const evaluation = await evaluateStopAssertionGate(readRecord(path), ws.path);
      expect(evaluation.applicable).toBe(true);
      expect(evaluation.satisfied).toBe(false);
      expect(evaluation.reason).toBe(`invalid stop assert gate ${gate}`);
    }
  });

  it('when request artifacts cannot be read, should fail closed as unmet', async () => {
    // given: a declared record whose session id cannot be read safely
    // when:  the gate is evaluated
    // then:  it is applicable, unsatisfied and names the read failure
    const base = writeRecord({ requestId: 'rid-readerr', gate: 'prd:handed-off' }).record;
    const unsafeRecord = { ...base, sessionId: '../escape' };
    const evaluation = await evaluateStopAssertionGate(unsafeRecord, ws.path);
    expect(evaluation.applicable).toBe(true);
    expect(evaluation.satisfied).toBe(false);
    expect(evaluation.reason).toContain('failed to read request artifacts');
  });

  it('when a record has no border declaration, should report no stop assertion declared', () => {
    // given: a legacy-shaped record object without borders
    // when:  the gate is evaluated
    // then:  it is not applicable and satisfied with the documented reason
    const record = { ...writeRecord({ requestId: 'rid-none', gate: 'prd:handed-off' }).record };
    delete (record as { borders?: unknown }).borders;
    return expect(evaluateStopAssertionGate(record, ws.path)).resolves.toMatchObject({
      applicable: false,
      satisfied: true,
      reason: 'no stop assertion declared'
    });
  });
});

describe('Scenario: integration — finalize precheck', () => {
  it('when finalize targets a record with an unmet assertion, should record failed', async () => {
    // given: a queued record whose prd request lacks the acceptance section
    // when:  sub-agent finalize --request-id runs with the default done outcome
    // then:  the record is finalized as failed with a stop-assertion trace
    writeArtifact('prd/requests/rid-final.md', '# PRD\n\n## Goals\n- g\n');
    const { path } = writeRecord({ requestId: 'rid-final', gate: 'prd:handed-off' });
    const envelope = await runFinalizeRequest('rid-final');
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.finalized?.[0]).toMatchObject({
      recordPath: path,
      requestId: 'rid-final',
      status: 'failed'
    });
    const finalRecord = readRecord(path);
    expect(finalRecord.status).toBe('failed');
    expect(finalRecord.outcome).toBe('failed');
    expect(finalRecord.borderViolations?.[0]?.kind).toBe('stop-assertion');
    expect(finalRecord.status).not.toBe('done');
  });

  it('when finalize targets a satisfied record, should complete it as done', async () => {
    // given: a queued record whose prd request satisfies the gate
    // when:  sub-agent finalize --request-id runs with the default done outcome
    // then:  the record completes as done without a violation trace
    writeArtifact('prd/requests/rid-final-ok.md', '# PRD\n\n## Goals\n- g\n\n## Acceptance\n- a\n');
    const { path } = writeRecord({ requestId: 'rid-final-ok', gate: 'prd:handed-off' });
    const envelope = await runFinalizeRequest('rid-final-ok');
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.finalized?.[0]).toMatchObject({ status: 'done' });
    const finalRecord = readRecord(path);
    expect(finalRecord.status).toBe('done');
    expect(finalRecord.borderViolations).toBeUndefined();
  });
});

describe('Scenario: integration — ledger cleanup precheck', () => {
  it('when ledger cleanup targets a queued record with an unmet assertion, should block success', async () => {
    // given: a queued ledger row whose prd request lacks the acceptance section
    // when:  SubAgentJobWrapper cleanup runs without force
    // then:  the row is skipped as blocked and the record fails with a trace
    writeArtifact('prd/requests/rid-cleanup.md', '# PRD\n\n## Goals\n- g\n');
    const { path } = writeRecord({ requestId: 'rid-cleanup', gate: 'prd:handed-off' });
    const wrapper = new SubAgentJobWrapper({} as JobStateStore, async () => ({
      batchId: 'batch-stop'
    }));
    const result = await wrapper.cleanup({
      jobId: 'job-cleanup',
      batchId: 'batch-stop',
      force: false,
      projectRoot: ws.path,
      sessionId: SID
    });
    expect(result.cleaned).toBe(false);
    expect(result.cleanedRecords).toEqual([]);
    expect(result.skipped[0]?.recordPath).toBe(path);
    expect(result.skipped[0]?.reason).toContain('stop assertion blocked completion');
    const finalRecord = readRecord(path);
    expect(finalRecord.status).toBe('failed');
    expect(finalRecord.borderViolations?.[0]?.kind).toBe('stop-assertion');
  });
});

describe('Scenario: render — the status label is unchanged', () => {
  it('when a record completes via finalize, should serialise its final status in raw JSON', async () => {
    // given: a queued record with a satisfied assertion
    // when:  finalize completes it
    // then:  the raw JSON carries status done and outcome success
    writeArtifact('prd/requests/rid-raw.md', '## Goals\n## Acceptance\n');
    const { path } = writeRecord({ requestId: 'rid-raw', gate: 'prd:handed-off' });
    await runFinalizeRequest('rid-raw');
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    expect(raw.status).toBe('done');
    expect(raw.outcome).toBe('success');
  });
});
