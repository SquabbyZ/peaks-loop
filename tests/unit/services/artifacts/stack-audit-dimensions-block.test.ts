// tests/unit/services/artifacts/stack-audit-dimensions-block.test.ts
//
// The RD dispatch prompt must name the stack-added audit dimensions the handoff
// gate matches as case-insensitive substrings of the audit artifact body. Before
// this renderer the plan lived only in the dispatch record, so a producer
// following the prerequisite table was refused on `AUDIT_PLAN_DIMENSION_UNCOVERED`
// (measured 2026-12-02..2026-12-21: 16 of the 20 blocked evaluation keys failed
// `rd:qa-handoff` first on it).
//
// Dimensions covered:
//   - render:      the section names the ids and the resolved artifact paths
//   - behavior:    a null / empty / generic plan renders nothing
//   - integration: real `buildAuditPlan` profiles feed the renderer unchanged
//   - a11y:        omitted — document text has no human-facing surface of its own

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { renderStackAddedDimensions } from '../../../../src/services/artifacts/stack-audit-dimensions-block.js';
import { buildAuditPlan } from '../../../../src/services/rd/stack-dimensions.js';

declareDimensions(
  'tests/unit/services/artifacts/stack-audit-dimensions-block.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the renderer produces prompt text; there is no other surface' }]
);

const RID = 'rid-dim-probe';

describe('Scenario: render — the section names each added id on its artifact path', () => {
  it('when a cli feature plan is rendered, should list the three security ids on the security artifact', () => {
    // given: the real cli audit plan for a feature request
    // when: the section is rendered
    // then: the security artifact path and all three added ids are named
    const section = renderStackAddedDimensions(buildAuditPlan('cli', 'feature'), 'feature', RID);
    expect(section).toContain('Stack-added audit dimensions');
    expect(section).toContain('`audit/security-rid-dim-probe.md`');
    expect(section).toContain('`path-traversal`');
    expect(section).toContain('`command-injection`');
    expect(section).toContain('`fs-trust`');
    expect(section).not.toContain('audit/perf-');
  });

  it('when a frontend feature plan is rendered, should split security and perf ids across their artifacts', () => {
    // given: the real frontend audit plan for a feature request
    // when: the section is rendered
    // then: xss/csp sit on the security row and bundle/cold-start on the perf row
    const section = renderStackAddedDimensions(
      buildAuditPlan('frontend', 'feature'),
      'feature',
      RID
    );
    const lines = section.split('\n');
    const security = lines.find((line) => line.startsWith('- `audit/security-'));
    const perf = lines.find((line) => line.startsWith('- `audit/perf-'));
    expect(security).toContain('`xss`');
    expect(security).toContain('`csp`');
    expect(perf).toContain('`bundle`');
    expect(perf).toContain('`cold-start`');
  });
});

describe('Scenario: behavior — no plan or no added dimensions renders nothing', () => {
  it('when the plan is null or the generic profile adds nothing, should return an empty string', () => {
    // given: a null plan, a plan with no added ids, and the generic profile
    // when: each is rendered
    // then: none adds bytes to the contract block
    expect(renderStackAddedDimensions(null, 'feature', RID)).toBe('');
    expect(renderStackAddedDimensions(undefined, 'feature', RID)).toBe('');
    const generic = buildAuditPlan('generic', 'feature');
    expect(generic.added).toEqual([]);
    expect(renderStackAddedDimensions(generic, 'feature', RID)).toBe('');
  });

  it('when the request type has no qa-handoff row, should return an empty string', () => {
    // given: a docs request (no audit rows) paired with a plan that adds ids
    // when: the section is rendered
    // then: no artifact path is invented
    const plan = { ...buildAuditPlan('cli', 'feature') };
    expect(renderStackAddedDimensions(plan, 'docs', RID)).toBe('');
  });
});
