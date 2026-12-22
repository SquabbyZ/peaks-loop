// tests/unit/services/design/experience-check-fields.test.ts
//
// Branch coverage for the P1 experience-evaluation field validators: identity,
// flags, HEART metrics, evidence triangulation and path containment, principle
// and state maps, and findings severity checks.
//
// Dimensions:
//   - behavior:    every validator error arm and its success arm
//   - integration: evidence paths measured against a temporary project root
//   - render:      OMITTED (validators return arrays, no rendered output)
//   - a11y:        OMITTED (no user-facing surface beyond error messages)

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkEvidence,
  checkFindings,
  checkFlags,
  checkIdentity,
  checkMap,
  checkMetrics
} from '../../../../src/services/design/experience-check-fields.js';

declareDimensions(
  'tests/unit/services/design/experience-check-fields.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'validators return error arrays, no rendered output' },
    { dim: 'a11y', reason: 'no user-facing surface beyond structured error messages' }
  ]
);

let container: string;
let projectRoot: string;

function makeProject(): string {
  container = mkdtempSync(join(tmpdir(), 'peaks-experience-fields-'));
  projectRoot = join(container, 'project');
  mkdirSync(projectRoot, { recursive: true });
  writeFileSync(join(projectRoot, 'exists.txt'), 'ok', 'utf8');
  writeFileSync(join(container, 'outside.txt'), 'outside', 'utf8');
  return projectRoot;
}

afterEach(() => {
  if (container !== undefined) {
    rmSync(container, { recursive: true, force: true });
    container = '';
  }
});

function metric(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dimension: 'happiness',
    metric: 'csat',
    baseline: '80',
    target: '90',
    source: 'survey',
    current: 82,
    ...overrides
  };
}

function evidenceItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'quantitative', summary: 'measured', ...overrides };
}

describe('(behavior) identity and flags', () => {
  it('when identity fields are valid, should add no errors', () => {
    // given: a record with version 1, a surface, a known stage and a task
    // when: checkIdentity is called
    // then: the errors array stays empty
    const errors: string[] = [];
    checkIdentity(
      { schemaVersion: 1, surface: 'home', stage: 'prototype-usability', task: 'find' },
      errors
    );
    expect(errors).toEqual([]);
  });

  it('when identity fields are invalid, should report one error per field', () => {
    // given: a record with the wrong version, blank surface, unknown stage and non-string task
    // when: checkIdentity is called
    // then: all four errors are reported
    const errors: string[] = [];
    checkIdentity({ schemaVersion: 2, surface: '  ', stage: 'launch', task: 7 }, errors);
    expect(errors).toEqual([
      'schemaVersion must be 1',
      'surface must be a non-empty string',
      'stage must be one of: pre-concept, prototype-usability, post-launch',
      'task must be a non-empty string'
    ]);
  });

  it('when flags are valid with conflicts omitted, should add no errors', () => {
    // given: boolean flags, a known verdict, a string-array limitations and no conflicts
    // when: checkFlags is called
    // then: no error is reported
    const errors: string[] = [];
    checkFlags(
      { proxyEvidence: true, highStakes: false, verdict: 'pass', limitations: ['small sample'] },
      errors
    );
    expect(errors).toEqual([]);
  });

  it('when flags carry every invalid shape, should report each error and accept conflicts arrays', () => {
    // given: non-boolean flags, an unknown verdict, a non-array limitations and a bad conflicts value
    // when: checkFlags is called
    // then: each failure is reported
    const errors: string[] = [];
    checkFlags(
      {
        proxyEvidence: 'yes',
        highStakes: 1,
        verdict: 'maybe',
        limitations: 'none',
        conflicts: [1]
      },
      errors
    );
    expect(errors).toEqual([
      'proxyEvidence must be a boolean',
      'highStakes must be a boolean',
      'verdict must be one of: pass, pass-with-findings, iterate, blocked',
      'limitations must be an array of strings',
      'conflicts must be an array of strings when present'
    ]);
    const valid: string[] = [];
    checkFlags(
      {
        proxyEvidence: false,
        highStakes: true,
        verdict: 'iterate',
        limitations: [],
        conflicts: ['a']
      },
      valid
    );
    expect(valid).toEqual([]);
  });
});

describe('(behavior) HEART metrics', () => {
  it('when metrics are not an array, too few or too many, should report the range error', () => {
    // given: a non-array, an array of one metric and an array of five metrics
    // when: checkMetrics is called for each record
    // then: every shape reports the same range message
    const message = 'metrics must contain 2 to 4 HEART entries';
    const notArray: string[] = [];
    checkMetrics({ metrics: 'none' }, notArray);
    expect(notArray).toEqual([message]);
    const tooFew: string[] = [];
    checkMetrics({ metrics: [metric()] }, tooFew);
    expect(tooFew).toEqual([message]);
    const five = ['happiness', 'engagement', 'adoption', 'retention', 'task-success'].map(
      (dimension) => metric({ dimension })
    );
    const tooMany: string[] = [];
    checkMetrics({ metrics: five }, tooMany);
    expect(tooMany).toEqual([message]);
  });

  it('when two distinct metrics are valid, should add no errors', () => {
    // given: two metrics with different HEART dimensions and a string current value
    // when: checkMetrics is called
    // then: no error is reported
    const errors: string[] = [];
    checkMetrics(
      {
        metrics: [metric(), metric({ dimension: 'engagement', current: '82' })]
      },
      errors
    );
    expect(errors).toEqual([]);
  });

  it('when a metric item is malformed, should report object, dimension and duplicate errors', () => {
    // given: a non-object item, an unknown dimension and two metrics with the same dimension
    // when: checkMetrics is called
    // then: the object error, dimension error and duplicate error are all reported
    const errors: string[] = [];
    checkMetrics(
      {
        metrics: [
          'not-an-object',
          metric({ dimension: 'unknown' }),
          metric({ dimension: 'adoption' }),
          metric({ dimension: 'adoption' })
        ]
      },
      errors
    );
    expect(errors).toContain('metrics[0] must be an object');
    expect(errors).toContain(
      'metrics[1].dimension must be one of: happiness, engagement, adoption, retention, task-success'
    );
    expect(errors).toContain('metrics[3].dimension is duplicated: adoption');
    expect(errors).not.toContain('metrics[2].dimension is duplicated: adoption');
  });

  it('when metric fields and current values are malformed, should report each field error', () => {
    // given: a metric with empty fields and non-finite or non-string current values
    // when: checkMetrics is called with two bad items
    // then: each malformed field is named
    const errors: string[] = [];
    checkMetrics(
      {
        metrics: [
          metric({ metric: '', baseline: 1, target: '   ', source: null, current: Number.NaN }),
          metric({ dimension: 'retention', current: Number.POSITIVE_INFINITY })
        ]
      },
      errors
    );
    expect(errors).toEqual([
      'metrics[0].metric must be non-empty',
      'metrics[0].baseline must be non-empty',
      'metrics[0].target must be non-empty',
      'metrics[0].source must be non-empty',
      'metrics[0].current must be a non-empty string or finite number',
      'metrics[1].current must be a non-empty string or finite number'
    ]);
  });

  it('when baseline says no baseline yet, should require proxyEvidence true', () => {
    // given: one record with a missing baseline and proxyEvidence false/absent, one with true
    // when: checkMetrics is called for each
    // then: only the non-proxy record reports the missing baseline
    const failing: string[] = [];
    checkMetrics(
      {
        proxyEvidence: false,
        metrics: [metric({ baseline: 'No Baseline Yet' }), metric({ dimension: 'adoption' })]
      },
      failing
    );
    expect(failing).toEqual(['metrics[0].baseline is missing and proxyEvidence is not true']);
    const passing: string[] = [];
    checkMetrics(
      {
        proxyEvidence: true,
        metrics: [metric({ baseline: 'no baseline yet' }), metric({ dimension: 'adoption' })]
      },
      passing
    );
    expect(passing).toEqual([]);
  });
});

describe('(integration) evidence triangulation and paths', () => {
  it('when evidence is absent or empty, should report the non-empty array error', () => {
    // given: records with missing and empty evidence arrays
    // when: checkEvidence is called
    // then: both return an empty kinds list and the same error
    const root = makeProject();
    const missing: string[] = [];
    expect(checkEvidence({}, root, missing)).toEqual([]);
    expect(missing).toEqual(['evidence must be a non-empty array']);
    const empty: string[] = [];
    expect(checkEvidence({ evidence: [] }, root, empty)).toEqual([]);
    expect(empty).toEqual(['evidence must be a non-empty array']);
  });

  it('when evidence items are malformed, should report object, kind and summary errors', () => {
    // given: a non-object item, an unknown kind with bad summary and a numeric kind
    // when: checkEvidence is called
    // then: item errors are reported and kinds are derived from string kinds only
    const root = makeProject();
    const errors: string[] = [];
    const kinds = checkEvidence(
      {
        evidence: ['nope', { kind: 'bogus', summary: '' }, { kind: 7, summary: 'numeric kind' }]
      },
      root,
      errors
    );
    expect(errors).toContain('evidence[0] must be an object');
    expect(errors).toContain('evidence[1].kind must be one of: quantitative, qualitative, expert');
    expect(errors).toContain('evidence[1].summary must be non-empty');
    expect(errors).toContain('evidence must include at least two independent kinds');
    expect(kinds).toEqual(['bogus']);
  });

  it('when evidence paths are invalid or missing, should refuse every bad path', () => {
    // given: evidence with non-string, missing, escaping and missing-file paths
    // when: checkEvidence is called against a temporary project root
    // then: each bad path is reported while the inside path is accepted
    const root = makeProject();
    const errors: string[] = [];
    checkEvidence(
      {
        evidence: [
          evidenceItem({ path: 42 }),
          evidenceItem({ kind: 'qualitative', path: 'missing.txt' }),
          evidenceItem({ kind: 'expert', path: '../outside.txt' })
        ]
      },
      root,
      errors
    );
    expect(errors).toEqual([
      'evidence[0].path must be a non-empty string when present',
      'evidence[1].path must exist inside the project root: missing.txt',
      'evidence[2].path must exist inside the project root: ../outside.txt'
    ]);

    const accepted: string[] = [];
    checkEvidence(
      {
        evidence: [
          evidenceItem({ path: 'exists.txt' }),
          evidenceItem({ kind: 'qualitative', path: join(root, 'exists.txt') })
        ]
      },
      root,
      accepted
    );
    expect(accepted).toEqual([]);
  });

  it('when evidence has two kinds and is not high stakes, should pass with sorted kinds', () => {
    // given: quantitative and qualitative evidence on a non-high-stakes record
    // when: checkEvidence is called
    // then: no triangulation error is reported and the kinds come back sorted
    const root = makeProject();
    const errors: string[] = [];
    const kinds = checkEvidence(
      {
        highStakes: false,
        evidence: [evidenceItem(), evidenceItem({ kind: 'qualitative' })]
      },
      root,
      errors
    );
    expect(errors).toEqual([]);
    expect(kinds).toEqual(['qualitative', 'quantitative']);
  });

  it('when high stakes evidence has only two kinds, should require three kinds', () => {
    // given: high-stakes evidence with two kinds, then with all three kinds
    // when: checkEvidence is called for each
    // then: only the two-kind set reports the high-stakes requirement
    const root = makeProject();
    const failing: string[] = [];
    checkEvidence(
      {
        highStakes: true,
        evidence: [evidenceItem(), evidenceItem({ kind: 'qualitative' })]
      },
      root,
      failing
    );
    expect(failing).toEqual([
      'highStakes evidence requires quantitative, qualitative and expert kinds'
    ]);
    const passing: string[] = [];
    const kinds = checkEvidence(
      {
        highStakes: true,
        evidence: [
          evidenceItem(),
          evidenceItem({ kind: 'qualitative' }),
          evidenceItem({ kind: 'expert' })
        ]
      },
      root,
      passing
    );
    expect(passing).toEqual([]);
    expect(kinds).toEqual(['expert', 'qualitative', 'quantitative']);
  });
});

describe('(behavior) maps and findings', () => {
  it('when a map field is not an object, should report and count zero', () => {
    // given: a record whose principles field is an array
    // when: checkMap is called for principles
    // then: the object error is reported and the count is zero
    const errors: string[] = [];
    const count = checkMap({
      record: { principles: [] },
      field: 'principles',
      keys: ['alignment'],
      allowed: ['ok', 'finding', 'not-applicable'],
      countedValue: 'finding',
      errors
    });
    expect(errors).toEqual(['principles must be an object']);
    expect(count).toBe(0);
  });

  it('when map values are mixed, should count matched values and report invalid ones', () => {
    // given: a map with a counted value, an allowed non-counted value and an invalid value
    // when: checkMap is called for principles
    // then: only the counted value increments the count and the invalid key is named
    const errors: string[] = [];
    const count = checkMap({
      record: {
        principles: { alignment: 'ok', balance: 'finding', hierarchy: 'bogus' }
      },
      field: 'principles',
      keys: ['alignment', 'balance', 'hierarchy', 'contrast'],
      allowed: ['ok', 'finding', 'not-applicable'],
      countedValue: 'finding',
      errors
    });
    expect(count).toBe(1);
    expect(errors).toEqual([
      'principles.hierarchy must be one of: ok, finding, not-applicable',
      'principles.contrast must be one of: ok, finding, not-applicable'
    ]);
  });

  it('when findings are not an array, should report and return no severities', () => {
    // given: a record with findings as an object
    // when: checkFindings is called
    // then: the array error is reported and the severity list is empty
    const errors: string[] = [];
    expect(checkFindings({ findings: {} }, errors)).toEqual([]);
    expect(errors).toEqual(['findings must be an array']);
  });

  it('when finding items are malformed or valid, should collect valid severities and report errors', () => {
    // given: non-object, out-of-range, fractional, non-numeric and empty-field findings
    // when: checkFindings is called
    // then: every malformed item is reported and only valid severities are returned
    const errors: string[] = [];
    const severities = checkFindings(
      {
        findings: [
          'not-object',
          { severity: -1, summary: 'ok', evidence: 'e' },
          { severity: 5, summary: 'ok', evidence: 'e' },
          { severity: 1.5, summary: 'ok', evidence: 'e' },
          { severity: '2', summary: '', evidence: '' },
          { severity: 0, summary: 'low', evidence: 'ev' },
          { severity: 4, summary: 'critical', evidence: 'ev' }
        ]
      },
      errors
    );
    expect(errors).toEqual([
      'findings[0] must be an object',
      'findings[1].severity must be an integer 0-4',
      'findings[2].severity must be an integer 0-4',
      'findings[3].severity must be an integer 0-4',
      'findings[4].severity must be an integer 0-4',
      'findings[4].summary must be non-empty',
      'findings[4].evidence must be non-empty'
    ]);
    expect(severities).toEqual([0, 4]);
  });
});
