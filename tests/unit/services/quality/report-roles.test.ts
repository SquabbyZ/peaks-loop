// tests/unit/services/quality/report-roles.test.ts
//
// The same rule-computed report is rendered for a developer, tester, product
// and designer. The renderer only explains; it never changes a score.

import { describe, expect, it } from 'vitest';

import {
  renderRoleSummaries,
  renderRoleSummary,
  REPORT_ROLES
} from '../../../../src/services/quality/quality-report-roles.js';
import type { AggregateCheck } from '../../../../src/services/quality/quality-report-types.js';
import type { QualityFinding } from '../../../../src/services/quality/quality-types.js';

function finding(ruleId: string, message: string): QualityFinding {
  return {
    checkId: ruleId.startsWith('STYLE') ? 'style' : 'api-latency',
    ruleId,
    severity: 'error',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: null,
    hitValue: null,
    suggestion: null,
    message,
    plainLanguage: {
      what: '这项检查没有通过。',
      why: '发布后用户会遇到问题。',
      how: '修完问题后重新运行检查。'
    }
  };
}

const CHECKS: AggregateCheck[] = [
  {
    checkId: 'routes',
    required: true,
    status: 'fail',
    total: 50,
    dimensions: [{ dimension: 'route_allowlist', score: 50, weight: 1, evidence: '1 finding' }],
    evidencePath: '.peaks/_runtime/ci/quality/routes.json',
    message: '1 route finding'
  },
  {
    checkId: 'testcases',
    required: true,
    status: 'pass',
    total: 90,
    dimensions: [
      { dimension: 'assertion_quality', score: 80, weight: 0.25, evidence: '1 weak assertion' },
      { dimension: 'coverage_completeness', score: 100, weight: 0.25, evidence: 'covered' },
      { dimension: 'exception_flow_coverage', score: 100, weight: 0.2, evidence: 'covered' },
      { dimension: 'executability', score: 100, weight: 0.15, evidence: 'ok' },
      { dimension: 'maintainability', score: 90, weight: 0.15, evidence: 'ok' }
    ],
    evidencePath: '.peaks/_runtime/ci/quality/testcases.json',
    message: 'pass'
  },
  {
    checkId: 'design',
    required: true,
    status: 'fail',
    total: 40,
    dimensions: [{ dimension: 'pixel_diff', score: 40, weight: 0.5, evidence: '8% diff' }],
    evidencePath: '.peaks/_runtime/ci/quality/design.json',
    message: 'diff 8% over threshold 2%'
  }
];

const FINDINGS = [
  finding('QUALITY_API_P95_OVER_BUDGET', 'p95 900ms exceeds budget 500ms'),
  finding('QUALITY_DESIGN_DIFF_OVER_THRESHOLD', '差异 8% 超出阈值 2%')
];

describe('role-aware report rendering', () => {
  it('when the report is rendered, should give all four audiences a summary', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const roles = renderRoleSummaries({
      status: 'fail',
      total: 70,
      checks: CHECKS,
      findings: FINDINGS
    });
    expect(REPORT_ROLES).toEqual(['developer', 'tester', 'product', 'designer']);
    expect(Object.keys(roles).sort()).toEqual([...REPORT_ROLES].sort());
    for (const text of Object.values(roles)) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).toContain('70/100');
    }
  });

  it('when the audience is a developer, should name the failing checks and fix lanes', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const text = renderRoleSummary(
      { status: 'fail', total: 70, checks: CHECKS, findings: FINDINGS },
      'developer'
    );
    expect(text).toContain('routes');
    expect(text).toContain('design');
    expect(text).toContain('peaks-code');
    expect(text).toContain('peaks-race-code');
    expect(text).toContain('p95 是 100 个请求里 95 个都比它快的那个时间。');
  });

  it('when the audience is a tester, should give the test-case score and assertion term', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const text = renderRoleSummary(
      { status: 'fail', total: 70, checks: CHECKS, findings: FINDINGS },
      'tester'
    );
    expect(text).toContain('用例评分');
    expect(text).toContain('断言质量');
    expect(text).toContain('规则计算');
  });

  it('when the audience is product, should give a go/no-go answer without jargon', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const text = renderRoleSummary(
      { status: 'fail', total: 70, checks: CHECKS, findings: FINDINGS },
      'product'
    );
    expect(text).toContain('现在还不能上线');
    expect(text).toContain('页面和设计稿');
  });

  it('when the audience is a designer, should give the diff and registration step', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const text = renderRoleSummary(
      { status: 'fail', total: 70, checks: CHECKS, findings: FINDINGS },
      'designer'
    );
    expect(text).toContain('热点网格');
    expect(text).toContain('样式问题');
    expect(text).toContain('研发');
  });

  it('when the report is rendered, should not change the score', () => {
    // given: one rule-computed report for four audiences
    // when: the role renderer explains it
    // then: the audience text is deterministic and the score is untouched
    const input = { status: 'fail' as const, total: 70, checks: CHECKS, findings: FINDINGS };
    const before = JSON.stringify(input);
    renderRoleSummaries(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(input.total).toBe(70);
  });
});
