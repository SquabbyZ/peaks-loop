// tests/unit/services/dispatch/stop-assertion-branches.test.ts
//
// Branch coverage for stop-assertion evaluation and the shared completion
// precheck: malformed gates, request-ref parsing, missing artifacts, deduped
// missing paths, unreadable summaries, ad-hoc records, satisfied/unmet
// prechecks and the deterministic violation skeleton.
//
// Dimensions covered: behavior, integration (real request artifacts and temp
// records), render (evaluation envelope and violation fields), a11y (readable
// reason strings). Omitted: none.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildStopAssertionViolation,
  evaluateStopAssertionGate,
  precheckStopAssertionForCompletion
} from '../../../../src/services/dispatch/stop-assertion.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-types.js';
import type { StopAssertionEvaluation } from '../../../../src/services/dispatch/borders-types.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions('tests/unit/services/dispatch/stop-assertion-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sid-stop-branches';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const NOW = (): Date => new Date('2026-12-19T08:00:00.000Z');

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(label = 'stop'): string {
  const root = mkdtempSync(join(tmpdir(), `peaks-stop-${label}-`));
  roots.push(root);
  return root;
}

function writeArtifact(root: string, relative: string, content: string): void {
  const full = join(root, '.peaks', '_runtime', SID, relative);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function writeRecord(
  root: string,
  request: { requestId: string; role?: string; gate: string; ref?: string }
): { path: string; record: DispatchRecord } {
  const built = writeInitialDispatchRecord({
    projectRoot: root,
    sessionId: SID,
    requestId: request.requestId,
    role: request.role ?? 'rd',
    prompt: 'do gated work',
    toolCall: TOOL_CALL,
    batchId: 'batch-stop-branches',
    now: NOW,
    borders: makeBorders({
      role: request.role ?? 'rd',
      gate: request.gate,
      ref: request.ref ?? `request:${request.requestId}`
    })
  });
  return { path: built.path, record: readRecord(built.path) };
}

function withGate(
  record: DispatchRecord,
  gate: string,
  ref: string,
  role = record.role
): DispatchRecord {
  const borders = record.borders;
  if (borders === undefined) throw new Error('expected borders');
  return { ...record, role, borders: { ...borders, stopAssertion: { gate, ref } } };
}

function withoutBorders(record: DispatchRecord): DispatchRecord {
  const copy = { ...record } as Record<string, unknown>;
  delete copy.borders;
  return copy as unknown as DispatchRecord;
}

describe('Scenario: behavior — gate parsing and request-ref resolution', () => {
  it('when a gate is malformed or names an unknown role or state, should fail closed as invalid', async () => {
    // given: a record whose gate varies across malformed, unknown-role and unknown-state forms
    // when: each gate is evaluated
    // then: each is applicable, unsatisfied and reports the invalid gate
    const root = workspace('invalid-gates');
    const { record } = writeRecord(root, { requestId: 'rid-invalid', gate: 'prd:handed-off' });
    const gates = [
      '',
      'prd',
      ':handed-off',
      'prd:',
      'bogus:handed-off',
      'prd:bogus',
      'prd:handed-off:extra'
    ];
    for (const gate of gates) {
      const evaluation = await evaluateStopAssertionGate(
        withGate(record, gate, 'request:rid-invalid'),
        root
      );
      expect(evaluation).toMatchObject({
        applicable: true,
        satisfied: false,
        gate,
        requestId: 'rid-invalid',
        missing: [],
        reason: `invalid stop assert gate ${gate}`
      });
    }
  });

  it('when the assertion ref is foreign or empty, should fall back to the record request id', async () => {
    // given: records whose assertion ref is foreign, empty after the prefix, or a concrete id
    // when: each gate is evaluated
    // then: the request id is taken from the ref only when it names one
    const root = workspace('refs');
    const { record } = writeRecord(root, { requestId: 'rid-base', gate: 'prd:handed-off' });
    const cases: Array<{ ref: string; requestId: string }> = [
      { ref: 'other:rid-ref', requestId: 'rid-base' },
      { ref: 'request:', requestId: 'rid-base' },
      { ref: 'request:rid-ref', requestId: 'rid-ref' }
    ];
    for (const testCase of cases) {
      const evaluation = await evaluateStopAssertionGate(
        withGate(record, 'bad', testCase.ref),
        root
      );
      expect(evaluation.requestId).toBe(testCase.requestId);
    }
  });

  it('when the record has no stop assertion or no borders, should report not applicable', async () => {
    // given: records whose borders or stopAssertion field is removed
    // when: each gate is evaluated
    // then: both are not applicable and satisfied with the documented reason
    const root = workspace('no-assertion');
    const { record } = writeRecord(root, { requestId: 'rid-none', gate: 'prd:handed-off' });
    const borders = record.borders;
    if (borders === undefined) throw new Error('expected borders');
    const bordersWithoutAssertion = { ...borders } as Record<string, unknown>;
    delete bordersWithoutAssertion.stopAssertion;
    const records: DispatchRecord[] = [
      { ...record, borders: bordersWithoutAssertion as unknown as typeof borders },
      withoutBorders(record)
    ];
    for (const candidate of records) {
      const evaluation = await evaluateStopAssertionGate(candidate, root);
      expect(evaluation).toMatchObject({
        applicable: false,
        satisfied: true,
        reason: 'no stop assertion declared'
      });
    }
  });
});

describe('Scenario: integration — real request artifacts', () => {
  it('when no request artifact matches, should be not applicable with the request id', async () => {
    // given: a record whose request has no artifacts under a fresh project
    // when: the gate is evaluated
    // then: it is not applicable and names the request id
    const root = workspace('no-artifact');
    const { record } = writeRecord(root, {
      requestId: 'rid-absent',
      gate: 'prd:handed-off',
      ref: 'request:rid-absent'
    });
    const evaluation = await evaluateStopAssertionGate(record, root);
    expect(evaluation).toMatchObject({
      applicable: false,
      satisfied: true,
      gate: 'prd:handed-off',
      requestId: 'rid-absent',
      reason: 'no request artifacts for rid-absent; stop assertion not applicable'
    });
  });

  it('when a matched summary cannot be shown, should still collect and dedupe missing paths', async () => {
    // given: a prd artifact file whose request id holds a space and lacks the acceptance section
    // when: the gate is evaluated through a request ref naming that id
    // then: the artifact is treated as missing once and the prerequisite path is not duplicated
    const root = workspace('unshown');
    writeArtifact(root, 'prd/requests/bad id.md', '# PRD\n\n## Goals\n- g\n');
    const { record } = writeRecord(root, {
      requestId: 'rid-base',
      gate: 'prd:handed-off',
      ref: 'request:bad id'
    });
    const evaluation = await evaluateStopAssertionGate(record, root);
    expect(evaluation.applicable).toBe(true);
    expect(evaluation.satisfied).toBe(false);
    expect(evaluation.requestId).toBe('bad id');
    expect(evaluation.missing).toEqual(['prd/requests/bad id.md']);
    expect(evaluation.reason).toBe(
      'stop-assertion unmet: gate prd:handed-off rejected: missing prd/requests/bad id.md'
    );
  });

  it('when a matched artifact satisfies its gate, should report the gate met', async () => {
    // given: a prd artifact with both goals and acceptance sections
    // when: the gate is evaluated
    // then: it is applicable, satisfied with no missing paths
    const root = workspace('met');
    writeArtifact(
      root,
      'prd/requests/rid-met.md',
      '# PRD\n\n## Goals\n- g\n\n## Acceptance\n- a\n'
    );
    const { record } = writeRecord(root, { requestId: 'rid-met', gate: 'prd:handed-off' });
    const evaluation = await evaluateStopAssertionGate(record, root);
    expect(evaluation).toMatchObject({
      applicable: true,
      satisfied: true,
      gate: 'prd:handed-off',
      requestId: 'rid-met',
      missing: [],
      reason: 'stop-assertion met: gate prd:handed-off'
    });
  });

  it('when request summaries cannot be read, should fail closed as unmet', async () => {
    // given: a record copied with an unsafe session id
    // when: the gate is evaluated
    // then: it is applicable, unsatisfied and names the artifact read failure
    const root = workspace('read-error');
    const { record } = writeRecord(root, { requestId: 'rid-readerr', gate: 'prd:handed-off' });
    const unsafe: DispatchRecord = { ...record, sessionId: '../escape' };
    const evaluation = await evaluateStopAssertionGate(unsafe, root);
    expect(evaluation.applicable).toBe(true);
    expect(evaluation.satisfied).toBe(false);
    expect(evaluation.reason).toContain('failed to read request artifacts');
  });
});

describe('Scenario: integration — completion prechecks', () => {
  it('when the record has no borders, should allow completion without a declaration reason', async () => {
    // given: a record file with its borders field removed
    // when: the completion precheck runs
    // then: it does not block and reports the missing declaration
    const root = workspace('precheck-noborders');
    const { path, record } = writeRecord(root, {
      requestId: 'rid-none-borders',
      gate: 'prd:handed-off'
    });
    writeFileSync(path, JSON.stringify(withoutBorders(record)), 'utf8');
    await expect(
      precheckStopAssertionForCompletion({ recordPath: path, projectRoot: root })
    ).resolves.toEqual({ blocked: false, reason: 'no border declaration' });
  });

  it('when no request artifacts exist, should not block completion for an ad-hoc record', async () => {
    // given: a bordered record whose request has no artifacts
    // when: the completion precheck runs
    // then: it allows completion and reports not applicable
    const root = workspace('precheck-adhoc');
    const { path } = writeRecord(root, {
      requestId: 'rid-adhoc-branch',
      gate: 'prd:handed-off'
    });
    const precheck = await precheckStopAssertionForCompletion({
      recordPath: path,
      projectRoot: root
    });
    expect(precheck.blocked).toBe(false);
    expect(precheck.reason).toContain('stop assertion not applicable');
  });

  it('when the stop assertion is met, should allow completion', async () => {
    // given: a bordered record whose prd artifact satisfies the gate
    // when: the completion precheck runs
    // then: it does not block and reports the gate met
    const root = workspace('precheck-met');
    writeArtifact(root, 'prd/requests/rid-ok.md', '# PRD\n\n## Goals\n- g\n\n## Acceptance\n- a\n');
    const { path } = writeRecord(root, { requestId: 'rid-ok', gate: 'prd:handed-off' });
    await expect(
      precheckStopAssertionForCompletion({ recordPath: path, projectRoot: root })
    ).resolves.toEqual({ blocked: false, reason: 'stop-assertion met: gate prd:handed-off' });
  });

  it('when the stop assertion is unmet, should record a violation and block a repeat', async () => {
    // given: a bordered record whose prd artifact lacks the acceptance section
    // when: the completion precheck runs twice
    // then: the first run records a stop-assertion violation and the second sees the record stopped
    const root = workspace('precheck-unmet');
    writeArtifact(root, 'prd/requests/rid-unmet.md', '# PRD\n\n## Goals\n- g\n');
    const { path } = writeRecord(root, { requestId: 'rid-unmet', gate: 'prd:handed-off' });
    const first = await precheckStopAssertionForCompletion({
      recordPath: path,
      projectRoot: root
    });
    expect(first.blocked).toBe(true);
    expect(first.reason).toBe(
      'stop-assertion unmet: gate prd:handed-off rejected: missing prd/requests/rid-unmet.md'
    );
    const stopped = readRecord(path);
    expect(stopped.status).toBe('failed');
    expect(stopped.outcome).toBe('failed');
    expect(stopped.borderViolations?.[0]).toMatchObject({
      kind: 'stop-assertion',
      role: 'rd',
      limit: 'prd:handed-off',
      observed: 'prd/requests/rid-unmet.md',
      evidence: 'stop-assertion:prd:handed-off'
    });
    const second = await precheckStopAssertionForCompletion({
      recordPath: path,
      projectRoot: root
    });
    expect(second).toEqual({
      blocked: true,
      reason: 'record is already stopped by a border violation'
    });
  });
});

describe('Scenario: render — stop-assertion violation skeleton', () => {
  it('when the evaluation has no missing paths, should mark the observed field as unmet', () => {
    // given: an unsatisfied evaluation whose missing list is empty
    // when: the violation skeleton is built
    // then: the observed marker, id and evidence name the gate
    const evaluation: StopAssertionEvaluation = {
      applicable: true,
      satisfied: false,
      gate: 'bad',
      role: 'rd',
      requestId: 'rid',
      missing: [],
      reason: 'invalid stop assert gate bad'
    };
    const violation = buildStopAssertionViolation({ role: 'rd' } as DispatchRecord, evaluation);
    expect(violation).toMatchObject({
      id: 'stop-assertion:unmet',
      kind: 'stop-assertion',
      role: 'rd',
      limit: 'bad',
      observed: 'unmet',
      message: 'invalid stop assert gate bad',
      evidence: 'stop-assertion:bad'
    });
  });

  it('when missing paths exist, should join them as the observed field', () => {
    // given: an unsatisfied evaluation with two missing artifact paths
    // when: the violation skeleton is built
    // then: the observed text and id carry the comma-joined paths
    const evaluation: StopAssertionEvaluation = {
      applicable: true,
      satisfied: false,
      gate: 'prd:handed-off',
      role: 'rd',
      requestId: 'rid',
      missing: ['a.md', 'b.md'],
      reason: 'missing a.md, b.md'
    };
    const violation = buildStopAssertionViolation({ role: 'rd' } as DispatchRecord, evaluation);
    expect(violation.observed).toBe('a.md, b.md');
    expect(violation.id).toBe('stop-assertion:a.md, b.md');
    expect(violation.evidence).toBe('stop-assertion:prd:handed-off');
  });
});
