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
