// tests/unit/cli/commands/quality-check-envelope.test.ts
//
// The `quality check` envelope mapper: exit-code status mapping, per-kind
// stable codes (style / testcases / measurement / route), failure messages,
// and the plain next action each kind carries.
//
// Dimensions covered: behavior, render, a11y. Integration is omitted because
// the mapper is pure (no fs / subprocess / network / env boundary).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkEnvelope,
  exitForStatus
} from '../../../../src/cli/commands/quality-check-envelope.js';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/cli/commands/quality-check-envelope.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure envelope mapper: no fs, subprocess, network or env' }]
);

const BASE_REPORT: QualityCheckReport = {
  checkId: 'c1',
  version: 1,
  kind: 'routes',
  stage: 'build',
  status: 'pass',
  releaseId: 'rel-1',
  scopeHash: null,
  allowlistHash: null,
  findings: null,
  warnings: [],
  previewUrl: null,
  previewRoutes: null,
  httpStatus: null,
  domPath: null,
  style: null,
  testCases: null,
  measurements: null,
  design: null,
  evidencePath: null,
  evidenceHash: null,
  resultHash: null,
  reasonCode: null,
  scorecard: null,
  controlLoop: {
    feedbackSource: 'f',
    stability: 's',
    observability: 'o',
    controllability: 'c'
  },
  toolVersion: 'peaks-quality/1.0.0',
  startedAt: '2026-12-22T00:00:00.000Z',
  finishedAt: '2026-12-22T00:00:01.000Z'
};

function report(overrides: Partial<QualityCheckReport>): QualityCheckReport {
  return { ...BASE_REPORT, ...overrides };
}

function findings(count: number): QualityCheckReport['findings'] {
  return Array.from({ length: count }, (_, i) => ({ message: `f${i}` })) as never;
}

describe('(behavior) exit code mapping', () => {
  it('when status is pass, should map to 0 and fail to 1', () => {
    // given: the pass and fail quality statuses
    // when: exitForStatus maps each one
    // then: pass is 0 and fail is 1
    expect(exitForStatus('pass')).toBe(0);
    expect(exitForStatus('fail')).toBe(1);
  });

  it('when status is not-run or error, should map to 2', () => {
    // given: the two non-verdict quality statuses
    // when: exitForStatus maps each one
    // then: both map to 2 so a missing check is never a pass
    expect(exitForStatus('not-run')).toBe(2);
    expect(exitForStatus('error')).toBe(2);
  });
});

describe('(render) pass codes across check kinds', () => {
  it('when style or testcases pass, should return their stable pass codes', () => {
    // given: passing style and testcases reports
    // when: the envelope is built for each
    // then: each is ok with its own distinct pass code
    const style = checkEnvelope(report({ kind: 'style', status: 'pass' }));
    const testcases = checkEnvelope(report({ kind: 'testcases', status: 'pass' }));
    expect(style).toMatchObject({ ok: true, command: 'quality.check', code: 'QUALITY_STYLE_PASS' });
    expect(testcases).toMatchObject({
      ok: true,
      command: 'quality.check',
      code: 'QUALITY_TESTCASES_PASS'
    });
  });

  it('when route passes at build or pre-release stage, should pick the stage-specific code', () => {
    // given: a passing route report at both stages
    // when: the envelope is built for each stage
    // then: build uses QUALITY_ROUTE_PASS and pre-release uses the preview code
    const build = checkEnvelope(report({ kind: 'routes', stage: 'build', status: 'pass' }));
    const preRelease = checkEnvelope(
      report({ kind: 'routes', stage: 'pre-release', status: 'pass' })
    );
    expect(build.code).toBe('QUALITY_ROUTE_PASS');
    expect(preRelease.code).toBe('QUALITY_ROUTE_PREVIEW_PASS');
    expect(build.ok).toBe(true);
    expect(preRelease.ok).toBe(true);
  });

  it('when every measurement kind passes, should return the matching prefixed pass code', () => {
    // given: the nine measurement kinds and their prefixes
    // when: the envelope is built for each passing report
    // then: every kind maps to `<PREFIX>_PASS`
    const table: ReadonlyArray<readonly [QualityCheckReport['kind'], string]> = [
      ['api-latency', 'QUALITY_API_LATENCY_PASS'],
      ['web-perf', 'QUALITY_WEB_PERF_PASS'],
      ['contract', 'QUALITY_CONTRACT_PASS'],
      ['design', 'QUALITY_DESIGN_PASS'],
      ['load', 'QUALITY_LOAD_PASS'],
      ['e2e', 'QUALITY_E2E_PASS'],
      ['ai-eval', 'QUALITY_AI_EVAL_PASS'],
      ['side-effects', 'QUALITY_SIDE_EFFECT_PASS'],
      ['cli', 'QUALITY_CLI_PASS']
    ];
    for (const [kind, code] of table) {
      const envelope = checkEnvelope(report({ kind, status: 'pass' }));
      expect(envelope.ok).toBe(true);
      expect(envelope.code).toBe(code);
    }
  });
});

describe('(behavior) fail envelopes and finding counts', () => {
  it('when style fails, should report the finding count, style code and replacement guidance', () => {
    // given: a failing style report with two findings
    // when: the envelope is built
    // then: the message counts style findings and next action names the remedies
    const envelope = checkEnvelope(
      report({ kind: 'style', status: 'fail', findings: findings(2) })
    );
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_STYLE_VIOLATIONS');
    expect(envelope.message).toBe('2 style finding(s) block this stage');
    expect(envelope.nextActions[0]).toContain('Replace the literal with a token');
    expect(envelope.data).toMatchObject({ kind: 'style' });
  });

  it('when testcases fail with no findings array, should count zero and guide by case id', () => {
    // given: a failing testcases report whose findings are absent
    // when: the envelope is built
    // then: the message says zero test-case findings and next action names case ids
    const envelope = checkEnvelope(report({ kind: 'testcases', status: 'fail', findings: null }));
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_TESTCASES_FAIL');
    expect(envelope.message).toBe('0 test-case finding(s) block this stage');
    expect(envelope.nextActions[0]).toContain('Fix the deductions by case id');
  });

  it('when a measurement kind fails, should count measurement findings and carry its prefix', () => {
    // given: a failing load measurement report with no findings array
    // when: the envelope is built
    // then: the message calls them measurement findings and next action is the budget rule
    const envelope = checkEnvelope(report({ kind: 'load', status: 'fail', findings: null }));
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('QUALITY_LOAD_FAIL');
    expect(envelope.message).toBe('0 measurement finding(s) block this stage');
    expect(envelope.nextActions[0]).toContain('Fix the budget breach');
  });

  it('when route fails, should choose the stage code and route guidance', () => {
    // given: failing route reports at build and pre-release stage
    // when: the envelope is built for each
    // then: the code reflects the stage and the message calls them route findings
    const build = checkEnvelope(report({ kind: 'routes', stage: 'build', status: 'fail' }));
    const preview = checkEnvelope(report({ kind: 'routes', stage: 'pre-release', status: 'fail' }));
    expect(build.code).toBe('QUALITY_ROUTE_FAIL');
    expect(preview.code).toBe('QUALITY_ROUTE_PREVIEW_EXTRA');
    expect(build.message).toBe('0 route finding(s) block this stage');
    expect(preview.message).toBe('0 route finding(s) block this stage');
    expect(build.nextActions[0]).toContain('Fix the ticket status or the route');
  });
});

describe('(a11y) not-run codes, messages and next actions per kind', () => {
  it('when style and testcases are not-run, should honour reasonCode and default codes', () => {
    // given: not-run style and testcases reports with and without a reasonCode
    // when: each envelope is built
    // then: reasonCode wins when present and the noun-specific default applies otherwise
    const styleDefault = checkEnvelope(
      report({ kind: 'style', status: 'not-run', reasonCode: null })
    );
    const styleReason = checkEnvelope(
      report({ kind: 'style', status: 'error', reasonCode: 'STYLE_WAIVED' })
    );
    const casesDefault = checkEnvelope(
      report({ kind: 'testcases', status: 'not-run', reasonCode: null })
    );
    const casesReason = checkEnvelope(
      report({ kind: 'testcases', status: 'error', reasonCode: 'TESTCASES_PENDING' })
    );
    expect(styleDefault.code).toBe('QUALITY_NOT_RUN');
    expect(styleDefault.message).toBe('the style check did not run; not-run is treated as failure');
    expect(styleDefault.nextActions[0]).toContain('Replace the literal with a token');
    expect(styleReason.code).toBe('STYLE_WAIVED');
    expect(casesDefault.code).toBe('QUALITY_TESTCASES_NOT_RUN');
    expect(casesDefault.message).toBe(
      'the test-case check did not run; not-run is treated as failure'
    );
    expect(casesDefault.nextActions[0]).toContain('Fix the deductions by case id');
    expect(casesReason.code).toBe('TESTCASES_PENDING');
  });

  it('when measurements are not-run, should use reasonCode, prefixed default and warning text', () => {
    // given: not-run measurement reports with a warning and with a reasonCode
    // when: each envelope is built
    // then: the warning becomes the message, or the reasonCode/default code is used
    const warned = checkEnvelope(
      report({
        kind: 'cli',
        status: 'not-run',
        warnings: ['no cli cases configured'],
        reasonCode: null
      })
    );
    const reason = checkEnvelope(
      report({ kind: 'api-latency', status: 'error', reasonCode: 'LATENCY_SKIPPED' })
    );
    const fallback = checkEnvelope(report({ kind: 'design', status: 'not-run', reasonCode: null }));
    expect(warned.code).toBe('QUALITY_CLI_NOT_RUN');
    expect(warned.message).toBe('no cli cases configured');
    expect(warned.nextActions[0]).toContain('Compare the failing case exit code');
    expect(reason.code).toBe('LATENCY_SKIPPED');
    expect(reason.message).toBe('the measurement check did not run; not-run is treated as failure');
    expect(fallback.code).toBe('QUALITY_DESIGN_NOT_RUN');
    expect(fallback.message).toBe('the design check did not run; not-run is treated as failure');
  });

  it('when a route check is not-run, should honour reasonCode and default to QUALITY_NOT_RUN', () => {
    // given: not-run route reports with a warning, a reasonCode and neither
    // when: each envelope is built
    // then: the warning or reasonCode wins and the route fallback code applies last
    const defaulted = checkEnvelope(
      report({ kind: 'routes', status: 'not-run', reasonCode: null })
    );
    const reasoned = checkEnvelope(
      report({ kind: 'routes', status: 'error', reasonCode: 'ROUTE_UNKNOWN' })
    );
    const warned = checkEnvelope(
      report({ kind: 'routes', status: 'not-run', warnings: ['route input missing'] })
    );
    expect(defaulted.code).toBe('QUALITY_NOT_RUN');
    expect(defaulted.message).toBe('the route check did not run; not-run is treated as failure');
    expect(defaulted.nextActions[0]).toContain('Fix the ticket status or the route');
    expect(reasoned.code).toBe('ROUTE_UNKNOWN');
    expect(warned.message).toBe('route input missing');
  });

  it('when each specialized kind fails, should emit its own plain-language next action', () => {
    // given: failing reports for design, e2e, ai-eval, side-effects, cli and web-perf
    // when: each envelope is built
    // then: every kind carries its documented next-action sentence
    const table: ReadonlyArray<readonly [QualityCheckReport['kind'], string]> = [
      ['design', 'Fix the layout or styling difference'],
      ['e2e', 'Fix the failing step or refresh the recording'],
      ['ai-eval', 'Review the failing samples and their reasons'],
      ['side-effects', 'Compare the observed value with the expected one'],
      ['cli', 'Compare the failing case exit code, stdout and stderr'],
      ['web-perf', 'Fix the budget breach']
    ];
    for (const [kind, prefix] of table) {
      const envelope = checkEnvelope(report({ kind, status: 'fail' }));
      expect(envelope.ok).toBe(false);
      expect(envelope.nextActions[0]).toContain(prefix);
    }
  });
});
