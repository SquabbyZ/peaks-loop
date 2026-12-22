// tests/unit/services/dispatch/borders-enforcement-branches.test.ts
//
// Branch coverage for the bounded-subtask border IO layer: observed cost
// parsing, usage merge validation, violation stamping, cancelled-record
// guards, completion guards, and record-border-violation locking.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — the layer returns records and typed errors, not a terminal
// surface; error codes and messages are asserted under behavior/render.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  applyBorderUpdateToRecord,
  applyCompletionBorderGuard,
  assertNotBorderStopped,
  readObservedCostUsd,
  recordBorderViolation
} from '../../../../src/services/dispatch/borders-enforcement.js';
import { buildBorderViolation } from '../../../../src/services/dispatch/borders-evaluator.js';
import {
  FAILURE_EXIT_REF,
  type BorderViolation
} from '../../../../src/services/dispatch/borders-types.js';
import type { DispatchRecord } from '../../../../src/services/dispatch/dispatch-record-types.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/dispatch/borders-enforcement-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'returns records and typed errors rather than a terminal surface' }]
);

const T0 = '2026-12-19T06:00:00.000Z';

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-borders-enforcement-'));
  tempRoots.push(root);
  return root;
}

function baseRecord(overrides: Partial<DispatchRecord> = {}): DispatchRecord {
  return {
    version: '4.1.0',
    createdAt: T0,
    completedAt: null,
    outcome: 'no-execution',
    artifactPaths: [],
    disposed: false,
    disposedAt: null,
    role: 'rd',
    requestId: 'rid-border',
    sessionId: 'sid-border',
    prompt: 'p',
    toolCall: { name: 'Task', args: {} },
    batchId: 'batch-border',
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
    auditPlan: null,
    ...overrides
  };
}

function violation(overrides: Partial<BorderViolation> = {}): BorderViolation {
  return {
    ...buildBorderViolation('step-budget', 'rd', 1, 2, 'step-budget exceeded: observed 2 > max 1'),
    ...overrides
  };
}

function writeRecordFile(record: DispatchRecord): { root: string; path: string } {
  const root = makeTempRoot();
  const path = join(root, 'dispatch.json');
  writeFileSync(path, JSON.stringify(record), 'utf8');
  return { root, path };
}

describe('Scenario: render — observed cost parsing is explicit', () => {
  it('when cost is absent or unusable, should return null', () => {
    // given: records with no usage, no cost, or bogus cost values
    // when: observed cost is read
    // then: every unusable value returns null rather than a number
    const stringCost = baseRecord({
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalCostUsd: '1' as unknown as number }
    });
    expect(readObservedCostUsd(baseRecord())).toBeNull();
    expect(
      readObservedCostUsd(baseRecord({ tokenUsage: { promptTokens: 1, completionTokens: 2 } }))
    ).toBeNull();
    expect(
      readObservedCostUsd(
        baseRecord({
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalCostUsd: Number.NaN }
        })
      )
    ).toBeNull();
    expect(
      readObservedCostUsd(
        baseRecord({
          tokenUsage: {
            promptTokens: 0,
            completionTokens: 0,
            totalCostUsd: Number.POSITIVE_INFINITY
          }
        })
      )
    ).toBeNull();
    expect(
      readObservedCostUsd(
        baseRecord({ tokenUsage: { promptTokens: 0, completionTokens: 0, totalCostUsd: -0.01 } })
      )
    ).toBeNull();
    expect(readObservedCostUsd(stringCost)).toBeNull();
  });

  it('when cost is finite and non-negative, should return the value including zero', () => {
    // given: records carrying zero and fractional cost totals
    // when: observed cost is read
    // then: zero is kept as a real number and fractions survive unchanged
    const zero = baseRecord({
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalCostUsd: 0 }
    });
    const paid = baseRecord({
      tokenUsage: { promptTokens: 10, completionTokens: 20, totalCostUsd: 1.25 }
    });
    expect(readObservedCostUsd(zero)).toBe(0);
    expect(readObservedCostUsd(paid)).toBe(1.25);
  });
});
describe('Scenario: behavior — border updates validate and merge usage', () => {
  it('when the record has no borders declaration, should return it untouched with no evaluation', () => {
    // given: a legacy record without borders and a step update
    // when: the update is applied
    // then: the record is returned unchanged with null evaluation and violation
    const existing = baseRecord();
    const result = applyBorderUpdateToRecord(existing, { steps: 3, at: T0 });
    expect(result.record).toBe(existing);
    expect(result.evaluation).toBeNull();
    expect(result.violation).toBeNull();
  });

  it('when the record is already stopped, should throw BORDER_STOPPED with the supplied path', () => {
    // given: a record already carrying a border violation
    // when: an update is applied with and without a recordPath
    // then: both throw BORDER_STOPPED and the message names the path when present
    const stopped = baseRecord({ borderViolations: [violation({ at: T0 })] });
    let withPath: { code?: string; message?: string } = {};
    try {
      applyBorderUpdateToRecord(stopped, { steps: 1, at: T0, recordPath: 'rec.json' });
    } catch (error) {
      withPath = error as { code?: string; message?: string };
    }
    let withoutPath: { code?: string; message?: string } = {};
    try {
      applyBorderUpdateToRecord(stopped, { steps: 1, at: T0 });
    } catch (error) {
      withoutPath = error as { code?: string; message?: string };
    }
    expect(withPath.code).toBe('BORDER_STOPPED');
    expect(withPath.message).toContain('rec.json');
    expect(withoutPath.code).toBe('BORDER_STOPPED');
    expect(withoutPath.message).toContain('border violation');
  });

  it('when steps are negative, fractional or NaN, should throw INVALID_STEPS', () => {
    // given: a bordered record and invalid step observations
    // when: each update is applied
    // then: every invalid step count throws INVALID_STEPS and leaves the record alone
    for (const bad of [-1, 1.5, Number.NaN]) {
      let code: string | undefined;
      try {
        applyBorderUpdateToRecord(baseRecord({ borders: makeBorders() }), { steps: bad, at: T0 });
      } catch (error) {
        code = (error as { code?: string }).code;
      }
      expect(code).toBe('INVALID_STEPS');
    }
  });

  it('when cost is negative, NaN or infinite, should throw INVALID_COST_USD', () => {
    // given: a bordered record and invalid cost observations
    // when: each update is applied
    // then: every invalid cost throws INVALID_COST_USD
    for (const bad of [-0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      let code: string | undefined;
      try {
        applyBorderUpdateToRecord(baseRecord({ borders: makeBorders() }), {
          costUsd: bad,
          at: T0
        });
      } catch (error) {
        code = (error as { code?: string }).code;
      }
      expect(code).toBe('INVALID_COST_USD');
    }
  });

  it('when valid steps and cost merge, should fold usage and keep existing token counts', () => {
    // given: a record with prior token counts under the declared caps
    // when: steps and cost are both updated
    // then: token counts are preserved, cost is replaced, and the evaluation is ok
    const existing = baseRecord({
      borders: makeBorders({ maxSteps: 5, maxCostUsd: 5 }),
      tokenUsage: { promptTokens: 10, completionTokens: 20, totalCostUsd: 0.5 }
    });
    const result = applyBorderUpdateToRecord(existing, { steps: 2, costUsd: 1.5, at: T0 });
    expect(result.violation).toBeNull();
    expect(result.evaluation?.violated).toBe(false);
    expect(result.evaluation?.message).toBe('ok');
    expect(result.record.observedSteps).toBe(2);
    expect(result.record.tokenUsage).toEqual({
      promptTokens: 10,
      completionTokens: 20,
      totalCostUsd: 1.5
    });
  });

  it('when a cost is reported with null usage, should fold zero token counts and keep the unavailable note without cost', () => {
    // given: one bordered record with null usage and one step-only update
    // when: cost and then steps alone are applied
    // then: null usage folds to zero counts and a step-only update leaves cost unavailable
    const costResult = applyBorderUpdateToRecord(baseRecord({ borders: makeBorders() }), {
      costUsd: 0.5,
      at: T0
    });
    expect(costResult.record.tokenUsage).toEqual({
      promptTokens: 0,
      completionTokens: 0,
      totalCostUsd: 0.5
    });
    const stepsResult = applyBorderUpdateToRecord(baseRecord({ borders: makeBorders() }), {
      steps: 1,
      at: T0
    });
    expect(stepsResult.violation).toBeNull();
    expect(stepsResult.evaluation?.message).toBe('ok: cost usage unavailable (cap 5 kept)');
  });

  it('when a step violation omits path and evidence, should stamp only the defaults', () => {
    // given: a record capped at one step and an update without path/evidence
    // when: two steps are reported
    // then: the violation has the time and failure exit but no optional path or evidence
    const existing = baseRecord({ borders: makeBorders({ maxSteps: 1 }) });
    const result = applyBorderUpdateToRecord(existing, { steps: 2, at: T0 });
    expect(result.violation?.kind).toBe('step-budget');
    expect(result.violation?.at).toBe(T0);
    expect(result.violation?.failureExit).toEqual(FAILURE_EXIT_REF);
    expect('recordPath' in (result.violation ?? {})).toBe(false);
    expect('evidence' in (result.violation ?? {})).toBe(false);
    expect(result.record.status).toBe('failed');
    expect(result.record.outcome).toBe('failed');
    expect(result.record.completedAt).toBe(T0);
    expect(result.record.borderViolations).toHaveLength(1);
  });

  it('when a cost violation includes path and evidence, should keep an existing completion time', () => {
    // given: a completed-time record with an empty violation list and a cost cap
    // when: a cost overrun carries a path and evidence
    // then: the trace carries both extras and the record keeps its old completion time
    const existing = baseRecord({
      borders: makeBorders({ maxCostUsd: 1 }),
      completedAt: '2026-12-18T00:00:00.000Z',
      borderViolations: []
    });
    const result = applyBorderUpdateToRecord(existing, {
      costUsd: 2,
      at: T0,
      recordPath: 'rec.json',
      evidence: 'heartbeat#1'
    });
    expect(result.violation).toMatchObject({
      kind: 'cost-budget',
      recordPath: 'rec.json',
      evidence: 'heartbeat#1',
      failureExit: FAILURE_EXIT_REF
    });
    expect(result.record.completedAt).toBe('2026-12-18T00:00:00.000Z');
    expect(result.record.borderViolations).toEqual([result.violation]);
  });
});
describe('Scenario: integration — border violations lock and stamp the record', () => {
  it('when a violation carries its own time, should keep it and default path and exit', () => {
    // given: a record file and a violation with a non-empty timestamp
    // when: the violation is recorded with a project root
    // then: the file is rewritten as failed with the stamped trace and defaults filled
    const { root, path } = writeRecordFile(baseRecord());
    const result = recordBorderViolation({
      recordPath: path,
      violation: violation({ at: '2026-12-19T07:00:00.000Z' }),
      now: () => new Date(T0),
      projectRoot: root
    });
    expect(result.violation.at).toBe('2026-12-19T07:00:00.000Z');
    expect(result.violation.recordPath).toBe(path);
    expect(result.violation.failureExit).toEqual(FAILURE_EXIT_REF);
    const written = JSON.parse(readFileSync(path, 'utf8')) as DispatchRecord;
    expect(written.status).toBe('failed');
    expect(written.outcome).toBe('failed');
    expect(written.completedAt).toBe('2026-12-19T07:00:00.000Z');
    expect(written.borderViolations).toHaveLength(1);
  });

  it('when the timestamp is empty and now/projectRoot are omitted, should use the clock and supplied exit', () => {
    // given: a completed record and a violation with empty time and a supplied exit object
    // when: the violation is recorded without an injected clock or project root
    // then: the clock fills the time, the previous completion is kept, and the supplied exit reference survives
    const suppliedExit = { ...FAILURE_EXIT_REF };
    const { path } = writeRecordFile(baseRecord({ completedAt: '2026-12-18T00:00:00.000Z' }));
    const result = recordBorderViolation({
      recordPath: path,
      violation: violation({ at: '', failureExit: suppliedExit })
    });
    expect(result.violation.at.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(result.violation.at))).toBe(false);
    expect(result.violation.failureExit).toBe(suppliedExit);
    expect(result.violation.failureExit).toEqual(FAILURE_EXIT_REF);
    expect(result.record.completedAt).toBe('2026-12-18T00:00:00.000Z');
    expect(result.record.borderViolations).toHaveLength(1);
  });

  it('when the record is cancelled, should return it without writing a violation', () => {
    // given: cancelled records in both status and outcome forms
    // when: a border violation is recorded
    // then: the record is returned unchanged, the file bytes are untouched, and the trace is stamped
    for (const cancelled of [
      baseRecord({ status: 'cancelled' }),
      baseRecord({ status: 'running', outcome: 'cancelled', completedAt: T0 })
    ]) {
      const { path } = writeRecordFile(cancelled);
      const before = readFileSync(path, 'utf8');
      const result = recordBorderViolation({
        recordPath: path,
        violation: violation({ at: '2026-12-19T08:00:00.000Z' })
      });
      expect(result.record.status).toBe(cancelled.status);
      expect(result.record.borderViolations).toBeUndefined();
      expect(result.violation.at).toBe('2026-12-19T08:00:00.000Z');
      expect(result.violation.recordPath).toBe(path);
      expect(readFileSync(path, 'utf8')).toBe(before);
    }
  });

  it('when a stopped record receives another distinct badge, should append it to the existing list', () => {
    // given: a record file already holding one violation
    // when: a different violation id is recorded
    // then: both traces remain after the write
    const first = violation({ id: 'step-budget:2', at: T0 });
    const { path } = writeRecordFile(baseRecord({ borderViolations: [first] }));
    const second = violation({ id: 'cost-budget:9', kind: 'cost-budget', at: T0 });
    const result = recordBorderViolation({
      recordPath: path,
      violation: second
    });
    expect(result.record.borderViolations?.map((entry) => entry.id)).toEqual([
      'step-budget:2',
      'cost-budget:9'
    ]);
  });
});

describe('Scenario: behavior — completion guard refuses over-budget success', () => {
  it('when the record has no borders, should accept completion and choose artifact paths', () => {
    // given: a legacy record with an existing artifact path
    // when: completion runs first without new paths and then with new paths
    // then: the fallback keeps the old path while the supplied list replaces it
    const existing = baseRecord({ artifactPaths: ['old.md'] });
    const fallback = applyCompletionBorderGuard(
      existing,
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(fallback.status).toBe('done');
    expect(fallback.outcome).toBe('success');
    expect(fallback.completedAt).toBe(T0);
    expect(fallback.artifactPaths).toEqual(['old.md']);
    const replaced = applyCompletionBorderGuard(
      existing,
      { status: 'done', outcome: 'success', artifactPaths: ['new.md'] },
      T0,
      'rec.json'
    );
    expect(replaced.artifactPaths).toEqual(['new.md']);
  });

  it('when the record carries borders within budget, should complete normally', () => {
    // given: a bordered record with one observed step under a cap of five
    // when: completion runs
    // then: the requested success status is kept and no violation is added
    const existing = baseRecord({
      borders: makeBorders({ maxSteps: 5 }),
      observedSteps: 1
    });
    const result = applyCompletionBorderGuard(
      existing,
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(result.status).toBe('done');
    expect(result.outcome).toBe('success');
    expect(result.borderViolations).toBeUndefined();
  });

  it('when the record already carries violations, should force failure and preserve completion time', () => {
    // given: stopped records with and without a previous completion time
    // when: completion asks for success
    // then: status and outcome stay failed and the earlier completion time wins
    const stopped = violation({ at: T0 });
    const kept = applyCompletionBorderGuard(
      baseRecord({ borderViolations: [stopped], completedAt: '2026-12-18T00:00:00.000Z' }),
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(kept.status).toBe('failed');
    expect(kept.outcome).toBe('failed');
    expect(kept.completedAt).toBe('2026-12-18T00:00:00.000Z');
    const stamped = applyCompletionBorderGuard(
      baseRecord({ borderViolations: [stopped] }),
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(stamped.status).toBe('failed');
    expect(stamped.completedAt).toBe(T0);
    expect(stamped.borderViolations).toEqual([stopped]);
  });

  it('when completion finds an over-budget record, should add a completion violation', () => {
    // given: records over the step cap, one fresh and one with a prior completion and empty list
    // when: completion runs
    // then: each fails with a completion-evidence trace and the prior completion time is kept when present
    const fresh = applyCompletionBorderGuard(
      baseRecord({
        borders: makeBorders({ maxSteps: 1 }),
        observedSteps: 2
      }),
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(fresh.status).toBe('failed');
    expect(fresh.completedAt).toBe(T0);
    expect(fresh.borderViolations?.[0]).toMatchObject({
      kind: 'step-budget',
      at: T0,
      recordPath: 'rec.json',
      evidence: 'completion'
    });
    const prior = applyCompletionBorderGuard(
      baseRecord({
        borders: makeBorders({ maxSteps: 1 }),
        observedSteps: 2,
        completedAt: '2026-12-18T00:00:00.000Z',
        borderViolations: []
      }),
      { status: 'done', outcome: 'success' },
      T0,
      'rec.json'
    );
    expect(prior.completedAt).toBe('2026-12-18T00:00:00.000Z');
    expect(prior.borderViolations).toHaveLength(1);
  });

  it('when a record has violations, should reject assertNotBorderStopped with the path', () => {
    // given: one stopped record and records with no or empty violations
    // when: the guard is called
    // then: only the non-empty trace list throws and its message names the path
    const stopped = baseRecord({ borderViolations: [violation({ at: T0 })] });
    expect(() => assertNotBorderStopped(stopped, 'rec.json')).toThrow('rec.json');
    expect(() => assertNotBorderStopped(baseRecord(), 'rec.json')).not.toThrow();
    expect(() =>
      assertNotBorderStopped(baseRecord({ borderViolations: [] }), 'rec.json')
    ).not.toThrow();
  });
});
