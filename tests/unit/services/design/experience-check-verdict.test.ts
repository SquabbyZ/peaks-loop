// tests/unit/services/design/experience-check-verdict.test.ts
//
// Branch coverage for the experience evaluation verdict rules: overall verdict
// consistency (pass, pass-with-findings, iterate, blocked), warning collection
// and the summary data shape returned beside the errors.
//
// Dimensions:
//   - behavior:    every verdict rule arm and the data summary shape
//   - a11y:        verdict conflicts and the proxy warning are readable sentences
//   - render:      omitted — the evaluator returns errors/warnings/data, not a view
//   - integration: omitted — records are in-memory; evidence path checks live in
//                  experience-check-fields.test.ts

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { evaluateExperienceDocument } from '../../../../src/services/design/experience-check-verdict.js';
import {
  EXPERIENCE_PRINCIPLES,
  EXPERIENCE_STATES
} from '../../../../src/services/design/experience-check-schema.js';

declareDimensions(
  'tests/unit/services/design/experience-check-verdict.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the evaluator returns errors/warnings/data, not a rendered view' },
    {
      dim: 'integration',
      reason: 'records are in-memory; evidence path checks live in another suite'
    }
  ]
);

const ROOT = 'project-root';

function okPrinciples(findings: readonly string[] = []): Record<string, string> {
  return Object.fromEntries(
    EXPERIENCE_PRINCIPLES.map((key) => [key, findings.includes(key) ? 'finding' : 'ok'])
  );
}

function coveredStates(missing: readonly string[] = []): Record<string, string> {
  return Object.fromEntries(
    EXPERIENCE_STATES.map((key) => [key, missing.includes(key) ? 'missing' : 'covered'])
  );
}

function metric(dimension: string): Record<string, unknown> {
  return {
    dimension,
    metric: 'csat',
    baseline: '80',
    target: '90',
    source: 'survey',
    current: 82
  };
}

function evidence(kind: string): Record<string, unknown> {
  return { kind, summary: 'measured' };
}

function finding(severity: number): Record<string, unknown> {
  return { severity, summary: 'issue seen', evidence: 'screenshot' };
}

function baseRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    surface: 'home',
    stage: 'prototype-usability',
    task: 'find settings',
    proxyEvidence: false,
    highStakes: false,
    verdict: 'pass',
    limitations: [],
    conflicts: [],
    metrics: [metric('happiness'), metric('engagement')],
    evidence: [evidence('quantitative'), evidence('qualitative')],
    principles: okPrinciples(),
    states: coveredStates(),
    findings: [],
    ...overrides
  };
}

describe('Scenario: behavior — the overall verdict rules are enforced', () => {
  it('when the record is not an object, should return the JSON-object error and empty data', () => {
    // given: null, an array, a string and a number
    // when: each value is evaluated
    // then: each returns the same error and the empty summary
    for (const value of [null, [], 'text', 42]) {
      const result = evaluateExperienceDocument(value, ROOT);
      expect(result.errors).toEqual(['experience evaluation must be a JSON object']);
      expect(result.warnings).toEqual([]);
      expect(result.data).toEqual({
        advisory: true,
        verdict: null,
        stage: null,
        surface: null,
        metricCount: 0,
        evidenceKinds: [],
        findingCount: 0,
        proxyEvidence: false,
        highStakes: false
      });
    }
  });

  it('when a valid pass record is evaluated, should return no errors and the summary', () => {
    // given: a complete record with verdict pass and no findings
    // when: it is evaluated
    // then: errors and warnings are empty and the measured summary is reported
    const result = evaluateExperienceDocument(baseRecord(), ROOT);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.data).toEqual({
      advisory: true,
      verdict: 'pass',
      stage: 'prototype-usability',
      surface: 'home',
      metricCount: 2,
      evidenceKinds: ['qualitative', 'quantitative'],
      findingCount: 0,
      proxyEvidence: false,
      highStakes: false
    });
  });

  it('when proxy evidence is declared, should warn and report the boolean flags', () => {
    // given: a valid pass record with proxy evidence and high stakes plus three kinds
    // when: it is evaluated
    // then: the proxy warning is returned and both flags read true
    const record = baseRecord({
      proxyEvidence: true,
      highStakes: true,
      evidence: [evidence('quantitative'), evidence('qualitative'), evidence('expert')]
    });
    const result = evaluateExperienceDocument(record, ROOT);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual(['proxy evidence: no real-user measurement claimed']);
    expect(result.data.proxyEvidence).toBe(true);
    expect(result.data.highStakes).toBe(true);
    expect(result.data.evidenceKinds).toEqual(['expert', 'qualitative', 'quantitative']);
  });

  it('when optional record fields are malformed, should fall back in the summary data', () => {
    // given: a record whose stage, surface, metrics, verdict and conflicts have wrong types
    // when: it is evaluated
    // then: the summary reads null or zero for each and the field errors are kept
    const record = baseRecord({
      stage: 7,
      surface: null,
      metrics: 'none',
      verdict: 7,
      conflicts: 'none'
    });
    delete record['findings'];
    const result = evaluateExperienceDocument(record, ROOT);
    expect(result.data).toEqual({
      advisory: true,
      verdict: null,
      stage: null,
      surface: null,
      metricCount: 0,
      evidenceKinds: ['qualitative', 'quantitative'],
      findingCount: 0,
      proxyEvidence: false,
      highStakes: false
    });
    expect(result.errors).toContain(
      'stage must be one of: pre-concept, prototype-usability, post-launch'
    );
    expect(result.errors).toContain('surface must be a non-empty string');
    expect(result.errors).toContain(
      'verdict must be one of: pass, pass-with-findings, iterate, blocked'
    );
    expect(result.errors).toContain('findings must be an array');
  });

  it('when pass carries any kind of problem, should refuse the pass verdict', () => {
    // given: pass records with a finding, a principle finding, a missing state and a conflict
    // when: each is evaluated
    // then: each reports the pass-requires-clean error
    const message = 'pass requires no findings, no missing states and no conflicts';
    const cases: Array<Record<string, unknown>> = [
      baseRecord({ findings: [finding(0)] }),
      baseRecord({ principles: okPrinciples(['alignment']) }),
      baseRecord({ states: coveredStates(['empty']) }),
      baseRecord({ conflicts: ['two views disagree'] })
    ];
    for (const record of cases) {
      const result = evaluateExperienceDocument(record, ROOT);
      expect(result.errors).toEqual([message]);
    }
    expect(
      evaluateExperienceDocument(cases[0] as Record<string, unknown>, ROOT).data.findingCount
    ).toBe(1);
  });

  it('when pass-with-findings has only low findings, should accept it', () => {
    // given: a pass-with-findings record holding one severity-1 finding
    // when: it is evaluated
    // then: no error is reported and the finding count is one
    const result = evaluateExperienceDocument(
      baseRecord({ verdict: 'pass-with-findings', findings: [finding(1)] }),
      ROOT
    );
    expect(result.errors).toEqual([]);
    expect(result.data.verdict).toBe('pass-with-findings');
    expect(result.data.findingCount).toBe(1);
  });

  it('when pass-with-findings has a high finding, missing state or conflict, should refuse it', () => {
    // given: pass-with-findings records with a severity-3 finding, missing state, conflict and no problem
    // when: each is evaluated
    // then: each reports the pass-with-findings requirements error
    const message = 'pass-with-findings requires low findings, no missing state and no conflict';
    const cases: Array<Record<string, unknown>> = [
      baseRecord({ verdict: 'pass-with-findings', findings: [finding(3)] }),
      baseRecord({
        verdict: 'pass-with-findings',
        findings: [finding(1)],
        states: coveredStates(['loading'])
      }),
      baseRecord({
        verdict: 'pass-with-findings',
        findings: [finding(1)],
        conflicts: ['two views disagree']
      }),
      baseRecord({ verdict: 'pass-with-findings' })
    ];
    for (const record of cases) {
      expect(evaluateExperienceDocument(record, ROOT).errors).toEqual([message]);
    }
  });
});

describe('Scenario: behavior — iterate and blocked verdicts are consistent', () => {
  it('when iterate has a low finding, should accept it', () => {
    // given: an iterate record with one severity-1 finding
    // when: it is evaluated
    // then: errors are empty
    const result = evaluateExperienceDocument(
      baseRecord({ verdict: 'iterate', findings: [finding(1)] }),
      ROOT
    );
    expect(result.errors).toEqual([]);
    expect(result.data.verdict).toBe('iterate');
  });

  it('when iterate has a critical finding or no problem, should report the iterate rule', () => {
    // given: an iterate record with a severity-4 finding and one with no findings
    // when: each is evaluated
    // then: each reports the iterate requirements error
    const message = 'iterate requires no severity-4 finding and at least one problem';
    const critical = evaluateExperienceDocument(
      baseRecord({ verdict: 'iterate', findings: [finding(4)] }),
      ROOT
    );
    expect(critical.errors).toEqual([message, 'a severity-4 finding requires verdict blocked']);
    const empty = evaluateExperienceDocument(baseRecord({ verdict: 'iterate' }), ROOT);
    expect(empty.errors).toEqual([message]);
  });

  it('when blocked has a critical finding, should accept it', () => {
    // given: a blocked record with one severity-4 finding
    // when: it is evaluated
    // then: no errors are reported
    const result = evaluateExperienceDocument(
      baseRecord({ verdict: 'blocked', findings: [finding(4)] }),
      ROOT
    );
    expect(result.errors).toEqual([]);
    expect(result.data.verdict).toBe('blocked');
  });

  it('when blocked has no critical finding, should report the blocked rule', () => {
    // given: a blocked record with no findings and one with only a severity-1 finding
    // when: each is evaluated
    // then: each reports that blocked requires a severity-4 finding
    const message = 'blocked requires at least one severity-4 finding';
    expect(evaluateExperienceDocument(baseRecord({ verdict: 'blocked' }), ROOT).errors).toEqual([
      message
    ]);
    expect(
      evaluateExperienceDocument(baseRecord({ verdict: 'blocked', findings: [finding(1)] }), ROOT)
        .errors
    ).toEqual([message]);
  });

  it('when a non-blocked verdict carries a critical finding, should require blocked', () => {
    // given: a non-blocked record with a missing verdict and a present verdict, both severity-4
    // when: each is evaluated
    // then: only the present non-blocked verdict reports the critical rule
    const withoutVerdict = baseRecord({ verdict: undefined, findings: [finding(4)] });
    const missing = evaluateExperienceDocument(withoutVerdict, ROOT);
    expect(missing.errors).toContain(
      'verdict must be one of: pass, pass-with-findings, iterate, blocked'
    );
    expect(missing.errors).not.toContain('a severity-4 finding requires verdict blocked');
    const pass = evaluateExperienceDocument(baseRecord({ findings: [finding(4)] }), ROOT);
    expect(pass.errors).toContain('a severity-4 finding requires verdict blocked');
  });
});
