// tests/unit/services/workflow/pipeline-verify-phases.test.ts
//
// Behaviour-focused coverage for pipeline-verify-phases.ts:
// skip-record application, skipped-gate finalization and the feedback-promotion
// gate (including its fail-open scan-failure path and exempt/exempted notes).
//
// Dimensions: all four. `render` pins returned sets/gate shapes, `integration`
// drives the real skip-state store and the real .peaks/memory scan, `a11y`
// pins the user-visible nextAction/violation/detail text.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  collectSkippedGateNames,
  evaluateFeedbackGates,
  finalizeSkippedGates
} from '../../../../src/services/workflow/pipeline-verify-phases.js';
import { writeSkipState } from '../../../../src/services/workflow/workflow-state-store.js';
import type { PipelineGate } from '../../../../src/services/workflow/pipeline-verify-types.js';

declareDimensions('tests/unit/services/workflow/pipeline-verify-phases.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-pipeline-phases-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function gate(name: string, description: string): PipelineGate {
  return { name, description, passed: false, detail: '' };
}

function sampleGates(): { rdGates: PipelineGate[]; qaGates: PipelineGate[] } {
  return {
    rdGates: [gate('rd-request-exists', 'RD request'), gate('code-review', 'Code review evidence')],
    qaGates: [gate('test-cases', 'QA test cases'), gate('test-report', 'QA test report')]
  };
}

function writeMemory(name: string, text: string): void {
  const dir = join(root, '.peaks', 'memory');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.md`), text, 'utf8');
}

describe('Scenario: collectSkippedGateNames resolves named, aliased and ignored skips', () => {
  it('when no session id is supplied, should return an empty set and leave next actions alone', () => {
    // given: a docs slice with a persisted skip record for an unrelated session
    // when: collectSkippedGateNames runs without a session id
    // then: it reads nothing and adds no next action
    writeSkipState(root, 'session-a', {
      rid: 'rid-1',
      skippedGates: ['QA'],
      skipReason: 'approved',
      skipAppliedAt: '2026-01-01T00:00:00.000Z',
      skipAppliedBy: 'tester',
      callerKind: 'human'
    });
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: undefined,
      rid: 'rid-1',
      requestType: 'docs',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.size).toBe(0);
    expect(nextActions).toEqual([]);
  });

  it('when the request type is not skippable, should return an empty set even with a session id', () => {
    // given: a feature slice with a persisted skip record
    // when: collectSkippedGateNames checks the request-type policy
    // then: the skip is not honoured for feature
    writeSkipState(root, 'session-a', {
      rid: 'rid-2',
      skippedGates: ['RD'],
      skipReason: 'approved',
      skipAppliedAt: '2026-01-01T00:00:00.000Z',
      skipAppliedBy: 'tester',
      callerKind: 'llm'
    });
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: 'session-a',
      rid: 'rid-2',
      requestType: 'feature',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.size).toBe(0);
    expect(nextActions).toEqual([]);
  });

  it('when a skippable slice has no skip record, should return an empty set', () => {
    // given: a docs slice with no workflow-state file
    // when: collectSkippedGateNames reads the skip state
    // then: it reports no skipped gates and pushes no next action
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: 'session-missing',
      rid: 'rid-3',
      requestType: 'docs',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.size).toBe(0);
    expect(nextActions).toEqual([]);
  });

  it('when a valid record names QA, RD and a concrete gate, should expand the phase names', () => {
    // given: a docs slice with a skip record naming both phases and one gate
    // when: collectSkippedGateNames expands the record
    // then: every phase gate plus the concrete gate is marked skipped and an audit next action is added
    writeSkipState(root, 'session-b', {
      rid: 'rid-4',
      skippedGates: ['QA', 'RD', 'slice-check'],
      skipReason: 'user approved',
      skipAppliedAt: '2026-01-02T00:00:00.000Z',
      skipAppliedBy: 'owner',
      callerKind: 'script'
    });
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: 'session-b',
      rid: 'rid-4',
      requestType: 'docs',
      rdGates,
      qaGates,
      nextActions
    });

    expect([...skipped].sort()).toEqual([
      'code-review',
      'rd-request-exists',
      'slice-check',
      'test-cases',
      'test-report'
    ]);
    expect(nextActions).toHaveLength(1);
    expect(nextActions[0]).toContain(
      'Skipped gates (via peaks workflow skip): [QA, RD, slice-check]'
    );
    expect(nextActions[0]).toContain('reason: user approved');
    expect(nextActions[0]).toContain('caller: script');
  });

  it('when a record uses the lowercase phase aliases, should expand each phase', () => {
    // given: a chore slice whose skip record uses qa-phase and rd-phase aliases
    // when: collectSkippedGateNames expands the aliases
    // then: both gate arrays are folded into the skipped set
    writeSkipState(root, 'session-c', {
      rid: 'rid-5',
      skippedGates: ['qa-phase', 'rd-phase'],
      skipReason: 'chore-only change',
      skipAppliedAt: '2026-01-03T00:00:00.000Z',
      skipAppliedBy: 'owner',
      callerKind: 'human'
    });
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: 'session-c',
      rid: 'rid-5',
      requestType: 'chore',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.has('test-cases')).toBe(true);
    expect(skipped.has('code-review')).toBe(true);
  });

  it('when a record uses the short lowercase phase aliases, should expand each phase', () => {
    // given: a docs slice whose skip record uses qa and rd
    // when: collectSkippedGateNames expands the aliases
    // then: the qa gate names are present in the skipped set
    writeSkipState(root, 'session-d', {
      rid: 'rid-6',
      skippedGates: ['qa', 'rd'],
      skipReason: 'docs only',
      skipAppliedAt: '2026-01-04T00:00:00.000Z',
      skipAppliedBy: 'owner',
      callerKind: 'human'
    });
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: 'session-d',
      rid: 'rid-6',
      requestType: 'docs',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.has('test-report')).toBe(true);
    expect(skipped.has('rd-request-exists')).toBe(true);
  });

  it('when the session id is not a single path segment, should return an empty set', () => {
    // given: a docs slice with an invalid session id containing a separator
    // when: collectSkippedGateNames attempts to resolve the state path
    // then: it treats the state as absent
    const { rdGates, qaGates } = sampleGates();
    const nextActions: string[] = [];

    const skipped = collectSkippedGateNames({
      projectRoot: root,
      sessionId: '../escape',
      rid: 'rid-7',
      requestType: 'docs',
      rdGates,
      qaGates,
      nextActions
    });

    expect(skipped.size).toBe(0);
  });
});

describe('Scenario: finalizeSkippedGates marks gates and removes only their violations', () => {
  it('when no gates are skipped, should leave gates and violations untouched', () => {
    // given: two gates that failed and one violation
    // when: finalizeSkippedGates runs with an empty skip set
    // then: nothing is modified
    const { rdGates, qaGates } = sampleGates();
    const violations = ['RD evidence missing: Code review evidence'];

    finalizeSkippedGates(rdGates, qaGates, new Set<string>(), violations);

    expect(rdGates.every((g) => g.status === undefined && g.passed === false)).toBe(true);
    expect(violations).toEqual(['RD evidence missing: Code review evidence']);
  });

  it('when gates are skipped, should mark them passed and drop their evidence violations', () => {
    // given: the code-review RD gate and test-cases QA gate are skipped
    // when: finalizeSkippedGates runs
    // then: those gates become status skipped and their RD/QA evidence violations disappear
    const { rdGates, qaGates } = sampleGates();
    const skipped = new Set(['code-review', 'test-cases']);
    const violations = [
      'RD evidence missing: Code review evidence',
      'QA evidence missing: QA test cases',
      'RD evidence missing: RD request',
      'unrelated violation'
    ];

    finalizeSkippedGates(rdGates, qaGates, skipped, violations);

    expect(rdGates[1]?.status).toBe('skipped');
    expect(rdGates[1]?.passed).toBe(true);
    expect(rdGates[1]?.detail).toBe('skipped via peaks workflow skip');
    expect(qaGates[0]?.status).toBe('skipped');
    expect(qaGates[0]?.passed).toBe(true);
    expect(qaGates[0]?.detail).toBe('skipped via peaks workflow skip');
    expect(rdGates[0]?.passed).toBe(false);
    expect(violations).toEqual(['RD evidence missing: RD request', 'unrelated violation']);
  });

  it('when a violation list contains an undefined hole, should skip the hole while pruning', () => {
    // given: a malformed violations array with a hole at index 1
    // when: finalizeSkippedGates walks from the end
    // then: the undefined slot is ignored and only the matching violation is removed
    const { rdGates, qaGates } = sampleGates();
    const violations = [
      'RD evidence missing: Code review evidence',
      undefined as unknown as string,
      'keep'
    ];

    finalizeSkippedGates(rdGates, qaGates, new Set(['code-review']), violations);

    expect(violations).toEqual([undefined, 'keep']);
  });
});

describe('Scenario: evaluateFeedbackGates reports unpromoted and exempt memories', () => {
  it('when the memory directory does not exist, should pass with a zero-memory detail', () => {
    // given: an empty project root with no .peaks/memory directory
    // when: evaluateFeedbackGates scans it
    // then: the gate passes and reports zero unpromoted memories
    const violations: string[] = [];
    const nextActions: string[] = [];

    const gates = evaluateFeedbackGates(root, violations, nextActions);

    expect(gates).toHaveLength(1);
    expect(gates[0]?.name).toBe('feedback-promotion');
    expect(gates[0]?.passed).toBe(true);
    expect(gates[0]?.detail).toBe('0 unpromoted feedback memories in .peaks/memory/');
    expect(violations).toEqual([]);
    expect(nextActions).toEqual([]);
  });

  it('when a memory is declared exempt, should pass and name the exemption', () => {
    // given: one non-actionable feedback memory with a valid not-to-promote declaration
    // when: evaluateFeedbackGates scans it
    // then: the detail names the exempt memory and its code
    writeMemory(
      'exempt-rule',
      [
        '---',
        'name: exempt-rule',
        'type: feedback',
        'scope: non-actionable',
        'notToPromote: non-actionable',
        'notToPromoteReason: purely historical note',
        '---',
        'No action required.'
      ].join('\n')
    );
    const violations: string[] = [];
    const nextActions: string[] = [];

    const gates = evaluateFeedbackGates(root, violations, nextActions);

    expect(gates[0]?.passed).toBe(true);
    expect(gates[0]?.detail).toContain(
      '1 declared not-to-be-promoted: exempt-rule (non-actionable)'
    );
    expect(violations).toEqual([]);
    expect(nextActions).toEqual([]);
  });

  it('when one feedback memory is unpromoted, should fail with singular wording and a next action', () => {
    // given: one unpromoted feedback memory
    // when: evaluateFeedbackGates scans it
    // then: the gate fails, uses singular wording and pushes promote guidance
    writeMemory(
      'rule-one',
      ['---', 'name: rule-one', 'type: feedback', '---', 'Do the thing.'].join('\n')
    );
    const violations: string[] = [];
    const nextActions: string[] = [];

    const gates = evaluateFeedbackGates(root, violations, nextActions);

    expect(gates[0]?.passed).toBe(false);
    expect(gates[0]?.detail).toContain('1 feedback memory without a backed promotion: rule-one');
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('1 feedback memory is not yet promoted');
    expect(nextActions).toHaveLength(1);
    expect(nextActions[0]).toContain('peaks feedback promote');
  });

  it('when two feedback memories are unpromoted, should fail with plural wording', () => {
    // given: two unpromoted feedback memories
    // when: evaluateFeedbackGates scans them
    // then: the failure uses plural wording and lists both names
    writeMemory('rule-a', ['---', 'name: rule-a', 'type: feedback', '---', 'A'].join('\n'));
    writeMemory('rule-b', ['---', 'name: rule-b', 'type: feedback', '---', 'B'].join('\n'));
    const violations: string[] = [];
    const nextActions: string[] = [];

    const gates = evaluateFeedbackGates(root, violations, nextActions);

    expect(gates[0]?.passed).toBe(false);
    expect(gates[0]?.detail).toContain('2 feedback memories without a backed promotion');
    expect(violations[0]).toContain('2 feedback memories are not yet promoted');
    expect(violations[0]).toContain('rule-a, rule-b');
  });

  it('when the memory path is a file rather than a directory, should fail open and explain the skip', () => {
    // given: .peaks/memory exists as a regular file so directory scanning throws
    // when: evaluateFeedbackGates attempts the scan
    // then: the gate passes with the scan-skipped detail instead of throwing
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'memory'), 'not a directory', 'utf8');
    const violations: string[] = [];
    const nextActions: string[] = [];

    const gates = evaluateFeedbackGates(root, violations, nextActions);

    expect(gates[0]?.passed).toBe(true);
    expect(gates[0]?.detail).toBe(
      'feedback-promotion scan skipped (memory dir unreadable; treating as no feedback)'
    );
    expect(violations).toEqual([]);
    expect(nextActions).toEqual([]);
  });
});
