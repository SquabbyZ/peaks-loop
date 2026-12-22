// tests/unit/services/quality/quality-report-contract-branches.test.ts
//
// Branch coverage for the shared report contract: every rule violation branch,
// scorecard edge, plain-language gap and control-loop gap.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkReportProblems,
  contractHolds,
  gateReportProblems,
  REPORT_CONTRACT_VERSION
} from '../../../../src/services/quality/quality-report-contract.js';
import type {
  ControlLoop,
  GateReport,
  QualityCheckReport,
  QualityFinding,
  Scorecard
} from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-report-contract-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure object validation over in-memory report shapes; no fs, env or clock boundary'
    },
    {
      dim: 'a11y',
      reason: 'no user-facing surface; messages are returned as structured fields'
    }
  ]
);

function finding(overrides: Partial<QualityFinding> = {}): QualityFinding {
  return {
    checkId: 'style',
    ruleId: 'STYLE001',
    severity: 'warning',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: null,
    hitValue: null,
    suggestion: null,
    message: 'a problem occurred',
    plainLanguage: { what: 'what', why: 'why', how: 'how' },
    ...overrides
  };
}

function scorecard(overrides: Partial<Scorecard> = {}): Scorecard {
  return {
    total: 80,
    dimensions: [{ dimension: 'style', score: 80, weight: 1, evidence: 'measured 5 files' }],
    ...overrides
  };
}

function controlLoop(overrides: Partial<ControlLoop> = {}): ControlLoop {
  return {
    feedbackSource: 'style report',
    stability: 'deterministic rules',
    observability: 'findings list',
    controllability: 'allowlist',
    ...overrides
  };
}

function checkReport(overrides: Partial<QualityCheckReport> = {}): QualityCheckReport {
  return {
    checkId: 'style',
    version: 1,
    kind: 'style',
    stage: 'build',
    status: 'pass',
    releaseId: 'rel-1',
    scopeHash: null,
    allowlistHash: null,
    findings: [],
    warnings: [],
    previewUrl: null,
    previewRoutes: null,
    httpStatus: null,
    domPath: null,
    style: null,
    testCases: null,
    measurements: null,
    design: null,
    evidencePath: 'evidence/style.json',
    evidenceHash: null,
    resultHash: null,
    reasonCode: null,
    scorecard: scorecard(),
    controlLoop: controlLoop(),
    toolVersion: 'peaks-quality/1.0.0',
    startedAt: '2026-12-22T00:00:00.000Z',
    finishedAt: '2026-12-22T00:00:01.000Z',
    ...overrides
  };
}

function gateReport(overrides: Partial<GateReport> = {}): GateReport {
  return {
    releaseId: 'rel-1',
    stage: 'pre-release',
    status: 'pass',
    scopeHash: null,
    checks: [],
    findings: [],
    gatePath: null,
    scorecard: scorecard(),
    controlLoop: controlLoop(),
    toolVersion: 'peaks-quality/1.0.0',
    startedAt: '2026-12-22T00:00:00.000Z',
    finishedAt: '2026-12-22T00:00:01.000Z',
    ...overrides
  };
}

describe('Scenario: behavior — check report contract branches', () => {
  it('when a pass report is complete, should return no problems and hold', () => {
    // given: a complete passing check report with valid scorecard and control loop
    // when: the contract validator checks it
    // then: no problems are reported and the contract holds
    const report = checkReport();
    const problems = checkReportProblems(report);
    expect(problems).toEqual([]);
    expect(contractHolds(problems)).toBe(true);
    expect(REPORT_CONTRACT_VERSION).toBe('report-contract/1');
  });

  it('when a fail report is completed, should still require a scorecard and findings', () => {
    // given: a failing report with a null scorecard and null findings
    // when: the contract validator checks it
    // then: both scorecard and findings are reported as missing
    const problems = checkReportProblems(
      checkReport({ status: 'fail', scorecard: null, findings: null })
    );
    expect(problems).toEqual([
      { field: 'scorecard', message: 'a completed report needs a scorecard' },
      { field: 'findings', message: 'a completed report needs a findings array' }
    ]);
  });

  it('when a report is not-run with a null reason and evidence path, should flag both', () => {
    // given: a not-run report with no scorecard, no reason code and no evidence path
    // when: the contract validator checks it
    // then: only the reason and evidence problems are reported
    const problems = checkReportProblems(
      checkReport({ status: 'not-run', scorecard: null, reasonCode: null, evidencePath: null })
    );
    expect(problems.map((problem) => problem.field)).toEqual(['reasonCode', 'evidencePath']);
  });

  it('when a not-run report has a reason and evidence, should skip completed requirements', () => {
    // given: a not-run report with a reason code and evidence path and null scorecard
    // when: the contract validator checks it
    // then: it holds even though scorecard and findings are null
    expect(
      checkReportProblems(
        checkReport({
          status: 'not-run',
          scorecard: null,
          findings: null,
          reasonCode: 'NO_PREVIEW',
          evidencePath: 'evidence/not-run.json'
        })
      )
    ).toEqual([]);
  });

  it('when finding plain-language lines and message are blank, should name each field', () => {
    // given: a finding with empty/whitespace plain-language lines and message
    // when: the contract validator checks it
    // then: each gap is reported with its indexed field name
    const problems = checkReportProblems(
      checkReport({
        findings: [
          finding({
            message: '   ',
            plainLanguage: { what: '', why: '  ', how: '' }
          })
        ]
      })
    );
    expect(problems).toEqual([
      {
        field: 'findings[0].plainLanguage.what',
        message: 'every finding needs a plain-language what/why/how line'
      },
      {
        field: 'findings[0].plainLanguage.why',
        message: 'every finding needs a plain-language what/why/how line'
      },
      {
        field: 'findings[0].plainLanguage.how',
        message: 'every finding needs a plain-language what/why/how line'
      },
      { field: 'findings[0].message', message: 'a finding needs a message' }
    ]);
  });

  it('when a dimension breaks every rule, should report each problem in order', () => {
    // given: one dimension with blank name, bad score, bad weight and blank evidence
    // when: the contract validator checks it
    // then: all four dimension problems are reported
    const problems = checkReportProblems(
      checkReport({
        scorecard: {
          total: 5,
          dimensions: [{ dimension: ' ', score: 101, weight: 0, evidence: '' }]
        }
      })
    );
    expect(problems.map((problem) => problem.field)).toEqual([
      'scorecard.dimensions[0].dimension',
      'scorecard.dimensions[0].score',
      'scorecard.dimensions[0].weight',
      'scorecard.dimensions[0].evidence',
      'scorecard.weights',
      'scorecard.total'
    ]);
  });

  it('when a score or weight is non-finite, should reject both as invalid numbers', () => {
    // given: a scorecard with NaN score and infinite weight
    // when: the contract validator checks it
    // then: the score and weight problems are reported
    const problems = checkReportProblems(
      checkReport({
        scorecard: {
          total: 0,
          dimensions: [{ dimension: 'style', score: Number.NaN, weight: Infinity, evidence: 'e' }]
        }
      })
    );
    expect(problems.map((problem) => problem.field)).toEqual([
      'scorecard.dimensions[0].score',
      'scorecard.dimensions[0].weight',
      'scorecard.weights'
    ]);
  });

  it('when a scorecard has no dimensions, should report the dimensions problem', () => {
    // given: an empty dimensions list with a zero total
    // when: the contract validator checks it
    // then: the missing-dimensions problem and weight sum problem are reported
    const problems = checkReportProblems(checkReport({ scorecard: { total: 0, dimensions: [] } }));
    expect(problems).toEqual([
      { field: 'scorecard.dimensions', message: 'the scorecard needs dimensions' },
      { field: 'scorecard.weights', message: 'weights must sum to 1 (got 0)' }
    ]);
  });

  it('when weights sum above one, should report the actual sum', () => {
    // given: two dimensions whose weights total 1.5 and a matching total
    // when: the contract validator checks it
    // then: the weight problem names the sum and the total matches
    const problems = checkReportProblems(
      checkReport({
        scorecard: {
          total: 120,
          dimensions: [
            { dimension: 'a', score: 80, weight: 0.75, evidence: 'a' },
            { dimension: 'b', score: 80, weight: 0.75, evidence: 'b' }
          ]
        }
      })
    );
    expect(problems).toEqual([
      { field: 'scorecard.weights', message: 'weights must sum to 1 (got 1.5)' }
    ]);
  });

  it('when the total differs from the weighted sum, should report the rounded sum', () => {
    // given: one dimension weighting 80 but a declared total of 70
    // when: the contract validator checks it
    // then: the total problem names both values
    const problems = checkReportProblems(
      checkReport({
        scorecard: {
          total: 70,
          dimensions: [{ dimension: 'a', score: 80, weight: 1, evidence: 'e' }]
        }
      })
    );
    expect(problems).toEqual([
      { field: 'scorecard.total', message: 'total 70 does not match the weighted sum 80' }
    ]);
  });

  it('when the total is within one point of the weighted sum, should accept it', () => {
    // given: a total 0.9 away from the weighted sum
    // when: the contract validator checks it
    // then: no total problem is emitted
    expect(
      checkReportProblems(
        checkReport({
          scorecard: {
            total: 80.9,
            dimensions: [{ dimension: 'a', score: 80, weight: 1, evidence: 'e' }]
          }
        })
      )
    ).toEqual([]);
  });

  it('when each control-loop answer is blank, should report all four fields', () => {
    // given: a control loop with every answer whitespace
    // when: the contract validator checks it
    // then: four control-loop problems are named
    const problems = checkReportProblems(
      checkReport({
        controlLoop: { feedbackSource: '', stability: ' ', observability: '', controllability: '' }
      })
    );
    expect(problems.map((problem) => problem.field)).toEqual([
      'controlLoop.feedbackSource',
      'controlLoop.stability',
      'controlLoop.observability',
      'controlLoop.controllability'
    ]);
  });
});

describe('Scenario: behavior — gate report contract branches', () => {
  it('when a gate report is complete, should return no problems', () => {
    // given: a complete passing gate report
    // when: the gate contract validator checks it
    // then: the contract holds and no problems are returned
    const problems = gateReportProblems(gateReport());
    expect(problems).toEqual([]);
    expect(contractHolds(problems)).toBe(true);
  });

  it('when a gate report has an empty finding and a bad dimension, should report both', () => {
    // given: a gate report with an empty-message finding and a blank dimension evidence
    // when: the gate contract validator checks it
    // then: finding and scorecard problems are both reported
    const problems = gateReportProblems(
      gateReport({
        findings: [finding({ message: '', plainLanguage: { what: 'w', why: '', how: 'h' } })],
        scorecard: {
          total: 0,
          dimensions: [{ dimension: 'a', score: 0, weight: 1, evidence: ' ' }]
        }
      })
    );
    expect(problems.map((problem) => problem.field)).toEqual([
      'scorecard.dimensions[0].evidence',
      'findings[0].plainLanguage.why',
      'findings[0].message'
    ]);
  });

  it('when a gate report omits a control-loop answer, should report it', () => {
    // given: a gate report whose stability answer is empty
    // when: the gate contract validator checks it
    // then: only the stability control-loop problem is reported
    const problems = gateReportProblems(
      gateReport({ controlLoop: controlLoop({ stability: '' }) })
    );
    expect(problems).toEqual([
      {
        field: 'controlLoop.stability',
        message: 'the four control-loop answers are required'
      }
    ]);
  });

  it('when problems exist, should report that the contract does not hold', () => {
    // given: a non-empty problem list
    // when: contractHolds is called
    // then: it returns false
    expect(contractHolds([{ field: 'x', message: 'y' }])).toBe(false);
  });
});
