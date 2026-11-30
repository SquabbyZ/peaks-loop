// tests/unit/cli/code-control-evidence.test.ts
//
// The read-only control evidence reader: it joins this session's dispatch
// records with its gate events by slice rid and derives the per-rid evidence
// rows and escape lengths. The fixture writes real on-disk records and real
// observability events, so the module's fs boundaries are exercised rather
// than mocked.
//
// Dimensions covered:
//   - behavior: the rows and escapes a given set of facts produces
//   - integration: real dispatch records and observability JSONL on a temp root
// Dimensions omitted:
//   - render: the reader returns data; the CLI's line output is not asserted here
//   - a11y: no human-visible text or exit code in the reader

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { readControlEvidence } from '~/src/services/control/evidence-reader.js';
import { writeInitialDispatchRecord } from '~/src/services/dispatch/dispatch-record-writer.js';
import { emitObservabilityEvent } from '~/src/services/observability/observability-service.js';

declareDimensions(
  'tests/unit/cli/code-control-evidence.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the reader returns data; the CLI line output is asserted elsewhere' },
    { dim: 'a11y', reason: 'no human-visible text or exit code in the reader' }
  ]
);

const DISPATCH_AT = '2026-11-29T00:00:00.000Z';
const GATE_AT = '2026-11-29T01:00:00.000Z';
const SESSION_A = '2026-11-29-session-a';
const SESSION_B = '2026-11-29-session-b';

/** A throwaway project root; the records and metrics live under it. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-control-evidence-'));
}

/** Write a real dispatch record and return its path. */
function writeDispatch(input: {
  projectRoot: string;
  sessionId: string;
  requestId: string;
  sliceRid: string;
}): string {
  const { path } = writeInitialDispatchRecord({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    requestId: input.requestId,
    role: 'rd',
    prompt: 'evidence fixture',
    toolCall: {
      name: 'Task',
      args: { subagent_type: 'general-purpose', description: 'fixture', prompt: 'evidence fixture' }
    },
    batchId: 'batch-1',
    now: () => new Date(DISPATCH_AT),
    sliceRid: input.sliceRid,
    tokenUsage: { promptTokens: 10, completionTokens: 5 }
  });
  return path;
}

/** Emit one real gate event for a session. */
function emitGate(input: { projectRoot: string; sessionId: string; outcome: string }): void {
  const result = emitObservabilityEvent(
    {
      schemaVersion: 1,
      ts: GATE_AT,
      sessionId: input.sessionId,
      category: 'gate',
      sliceRid: 'rid-7',
      detail: { gateId: 'g1', outcome: input.outcome }
    },
    { projectRoot: input.projectRoot }
  );
  expect(result.written).toBe(true);
}

describe('Scenario: integration — control evidence joins dispatch records and gate events', () => {
  it('when a rid has a dispatch and no gate events, should report zero failures and no escape', () => {
    // given: one dispatch record for rid-7 in this session and no gate event
    // when: readControlEvidence runs scoped to rid-7
    // then: the row exists with zero failures and no escape row is invented
    const projectRoot = tempRoot();
    writeDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-7', sliceRid: 'rid-7' });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-7' });

    expect(report.rid).toBe('rid-7');
    expect(report.rows.map((row) => row.rid)).toEqual(['rid-7']);
    expect(report.rows[0]?.dispatchCount).toBe(1);
    expect(report.rows[0]?.gateFail).toBe(0);
    expect(report.escapes).toEqual([]);
  });

  it('when the same rid appears in two sessions, should not join gate events across them', () => {
    // given: rid-7 dispatched in session a and session b, with a failing gate only in b
    // when: each session is read on its own
    // then: a reports zero failures and b reports one, so the two never merge
    const projectRoot = tempRoot();
    writeDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-7', sliceRid: 'rid-7' });
    writeDispatch({ projectRoot, sessionId: SESSION_B, requestId: 'rid-7', sliceRid: 'rid-7' });
    emitGate({ projectRoot, sessionId: SESSION_B, outcome: 'fail' });

    const sessionA = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-7' });
    const sessionB = readControlEvidence({ projectRoot, sessionId: SESSION_B, rid: 'rid-7' });

    expect(sessionA.rows[0]?.gateFail).toBe(0);
    expect(sessionB.rows[0]?.gateFail).toBe(1);
  });

  it('when a dispatch record is corrupt, should skip it and still report the valid rid', () => {
    // given: a valid rid-8 record and a second rid-8 record overwritten with invalid JSON
    // when: readControlEvidence runs over the index
    // then: it does not throw, and only the valid record is counted for rid-8
    const projectRoot = tempRoot();
    writeDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-8', sliceRid: 'rid-8' });
    const corruptPath = writeDispatch({
      projectRoot,
      sessionId: SESSION_A,
      requestId: 'rid-8-corrupt',
      sliceRid: 'rid-8'
    });
    writeFileSync(corruptPath, '{ not json', 'utf8');

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-8' });

    expect(report.rows.find((row) => row.rid === 'rid-8')?.dispatchCount).toBe(1);
  });
});

/** Write a real dispatch record with independent control over rid, tokens and time. */
function writeEvidenceDispatch(input: {
  projectRoot: string;
  sessionId: string;
  requestId: string;
  sliceRid?: string;
  tokenUsage?: { promptTokens: number; completionTokens: number };
  at?: string;
}): void {
  writeInitialDispatchRecord({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    requestId: input.requestId,
    role: 'rd',
    prompt: 'evidence fixture',
    toolCall: {
      name: 'Task',
      args: { subagent_type: 'general-purpose', description: 'fixture', prompt: 'evidence fixture' }
    },
    batchId: 'batch-1',
    now: () => new Date(input.at ?? DISPATCH_AT),
    ...(input.sliceRid === undefined ? {} : { sliceRid: input.sliceRid }),
    ...(input.tokenUsage === undefined ? {} : { tokenUsage: input.tokenUsage })
  });
}

/** Emit one real observability event whose shape the caller chooses. */
function emitEvent(input: {
  projectRoot: string;
  sessionId: string;
  category: 'gate' | 'checkpoint';
  sliceRid?: string;
  at: string;
  detail: Record<string, unknown>;
}): void {
  const event: Parameters<typeof emitObservabilityEvent>[0] = {
    schemaVersion: 1,
    ts: input.at,
    sessionId: input.sessionId,
    category: input.category,
    detail: input.detail,
    ...(input.sliceRid === undefined ? {} : { sliceRid: input.sliceRid })
  };
  const result = emitObservabilityEvent(event, { projectRoot: input.projectRoot });
  expect(result.written).toBe(true);
}

describe('Scenario: behavior — dispatch facts feed the row rid and token totals', () => {
  it('when a dispatch names no slice rid, should attribute it to the request id', () => {
    // given: a dispatch record that carries only its request id
    // when: the evidence is read for that rid
    // then: the row is keyed by the request id
    const projectRoot = tempRoot();
    writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-9' });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-9' });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-9']);
    expect(report.rows[0]?.dispatchCount).toBe(1);
  });

  it('when a dispatch recorded both token fields, should sum them into the escape', () => {
    // given: one dispatch of 10 + 5 tokens followed by a failing gate an hour later
    // when: the evidence is read for that rid
    // then: the row, the escape span and the tokens before failure are measured
    const projectRoot = tempRoot();
    writeEvidenceDispatch({
      projectRoot,
      sessionId: SESSION_A,
      requestId: 'rid-10',
      tokenUsage: { promptTokens: 10, completionTokens: 5 }
    });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-10',
      at: GATE_AT,
      detail: { gateId: 'g1', outcome: 'fail' }
    });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-10' });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-10']);
    expect(report.rows[0]?.gateFail).toBe(1);
    expect(report.escapes).toHaveLength(1);
    expect(report.escapes[0]?.tokensBeforeFailure).toBe(15);
    expect(report.escapes[0]?.wallClockMs).toBe(3_600_000);
    expect(report.escapes[0]?.observationsBeforeFailure).toBe(0);
    expect(report.escapes[0]?.firstFailureGateId).toBe('g1');
  });

  it('when token usage was not recorded, should count zero tokens and keep the dispatch', () => {
    // given: one dispatch with no token usage followed by a failing gate
    // when: the evidence is read for that rid
    // then: the dispatch is still counted and the token total is zero
    const projectRoot = tempRoot();
    writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-11' });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-11',
      at: GATE_AT,
      detail: { gateId: 'g1', outcome: 'fail' }
    });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-11' });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-11']);
    expect(report.rows[0]?.dispatchCount).toBe(1);
    expect(report.escapes[0]?.tokensBeforeFailure).toBe(0);
  });
});

describe('Scenario: behavior — only real gate events become observations', () => {
  it('when an event is not a gate category, should not count it as an observation', () => {
    // given: a checkpoint event carrying gate-like detail before a failing gate
    // when: the evidence is read for that rid
    // then: the checkpoint is ignored and the failure counts once
    const projectRoot = tempRoot();
    writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-12' });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'checkpoint',
      sliceRid: 'rid-12',
      at: '2026-11-29T00:30:00.000Z',
      detail: { gateId: 'g-extra', outcome: 'pass' }
    });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-12',
      at: GATE_AT,
      detail: { gateId: 'g1', outcome: 'fail' }
    });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-12' });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-12']);
    expect(report.rows[0]?.gatePass).toBe(0);
    expect(report.rows[0]?.gateFail).toBe(1);
    expect(report.escapes[0]?.observationsBeforeFailure).toBe(0);
  });

  it('when a gate event carries no slice rid, should not create a row for it', () => {
    // given: a gate-category event with no slice rid beside one real dispatch
    // when: the evidence is read for that rid
    // then: only the dispatched rid appears in the report
    const projectRoot = tempRoot();
    writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-13' });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      at: '2026-11-29T00:30:00.000Z',
      detail: { gateId: 'g-orphan', outcome: 'pass' }
    });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-13']);
    expect(report.escapes).toEqual([]);
  });

  it('when a gate event omits the outcome or the gate id, should not count it', () => {
    // given: two gate events missing a string outcome and a string gate id
    // when: the evidence is read for that rid
    // then: neither is counted and the later failing gate is the first failure
    const projectRoot = tempRoot();
    writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: 'rid-14' });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-14',
      at: '2026-11-29T00:15:00.000Z',
      detail: { gateId: 'g-no-outcome' }
    });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-14',
      at: '2026-11-29T00:30:00.000Z',
      detail: { outcome: 'pass' }
    });
    emitEvent({
      projectRoot,
      sessionId: SESSION_A,
      category: 'gate',
      sliceRid: 'rid-14',
      at: GATE_AT,
      detail: { gateId: 'g1', outcome: 'fail' }
    });

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-14' });

    expect(report.rows.map((row) => row.rid)).toEqual(['rid-14']);
    expect(report.rows[0]?.gatePass).toBe(0);
    expect(report.escapes[0]?.observationsBeforeFailure).toBe(0);
  });
});

describe('Scenario: behavior — the requested rid filters rows and escapes', () => {
  it('when no rid is requested, should report every rid', () => {
    // given: two rids that each dispatched and failed
    // when: the evidence is read without a rid
    // then: both rows and both escapes are returned
    const projectRoot = tempRoot();
    for (const rid of ['rid-10', 'rid-11']) {
      writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: rid });
      emitEvent({
        projectRoot,
        sessionId: SESSION_A,
        category: 'gate',
        sliceRid: rid,
        at: GATE_AT,
        detail: { gateId: 'g1', outcome: 'fail' }
      });
    }

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A });

    expect(report.rid).toBeNull();
    expect(report.rows.map((row) => row.rid)).toEqual(['rid-10', 'rid-11']);
    expect(report.escapes.map((escape) => escape.rid)).toEqual(['rid-10', 'rid-11']);
  });

  it('when a rid is requested, should return only that rid', () => {
    // given: two rids that each dispatched and failed
    // when: the evidence is read for the first rid only
    // then: the rows and the escapes are both filtered to it
    const projectRoot = tempRoot();
    for (const rid of ['rid-10', 'rid-11']) {
      writeEvidenceDispatch({ projectRoot, sessionId: SESSION_A, requestId: rid });
      emitEvent({
        projectRoot,
        sessionId: SESSION_A,
        category: 'gate',
        sliceRid: rid,
        at: GATE_AT,
        detail: { gateId: 'g1', outcome: 'fail' }
      });
    }

    const report = readControlEvidence({ projectRoot, sessionId: SESSION_A, rid: 'rid-10' });

    expect(report.rid).toBe('rid-10');
    expect(report.rows.map((row) => row.rid)).toEqual(['rid-10']);
    expect(report.escapes.map((escape) => escape.rid)).toEqual(['rid-10']);
  });
});
