// tests/unit/services/impact/impact-scan-service.test.ts
//
// G13 impact scan: glob matching, affected business flows, sibling-file
// prediction, must-check items and overall risk escalation. Pure functions —
// no filesystem, network or clock.
//
// Dimensions covered: render (report shape), behavior (glob matching, flow and
// risk rules, must-check construction).
// integration omitted: pure in-memory functions with no fs/network/clock I/O.
// a11y omitted: no CLI exit code or rendered text; warning strings are data
// asserted under behavior.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_BUSINESS_FLOWS,
  matchGlob,
  mustCheckFromReport,
  runImpactScan,
  type ImpactScanReport,
  type MustCheckItem
} from '../../../../src/services/impact/impact-scan-service.js';

declareDimensions(
  'tests/unit/services/impact/impact-scan-service.test.ts',
  ['render', 'behavior'],
  [
    { dim: 'integration', reason: 'pure in-memory functions with no fs/network/clock I/O' },
    { dim: 'a11y', reason: 'no CLI exit code or rendered text; warnings are data strings' }
  ]
);

const NO_FLOWS: ReadonlyMap<string, readonly string[]> = new Map();

function scan(
  changedFiles: readonly string[],
  businessFlows?: ReadonlyMap<string, readonly string[]>
): ImpactScanReport {
  return businessFlows === undefined
    ? runImpactScan({ changedFiles })
    : runImpactScan({ changedFiles, businessFlows });
}

describe('(render) runImpactScan report shape', () => {
  it('when no changed files are provided, should return an empty report with a warning', () => {
    // given: an empty changed-file list
    // when: the impact scan runs
    // then: every collection is empty and the warning explains the input
    const report = scan([]);

    expect(report).toEqual({
      changedFiles: [],
      impactedFiles: [],
      affectedFlows: [],
      mustCheck: [],
      overallRisk: 'low',
      warnings: ['No changed files provided. Pass --files a.ts,b.ts to scan.']
    });
    expect(mustCheckFromReport(report)).toEqual([]);
  });

  it('when a single low-risk file changes, should report its sibling index candidate', () => {
    // given: one changed file deep in a low-risk directory
    // when: the impact scan runs
    // then: one impacted sibling entry is reported with low risk
    const report = scan(['src/utils/helper.ts'], NO_FLOWS);

    expect(report.changedFiles).toEqual(['src/utils/helper.ts']);
    expect(report.impactedFiles).toEqual([
      {
        path: 'src/utils/index.{ts,tsx,js,jsx}',
        reason: 'sibling of changed file src/utils/helper.ts',
        risk: 'low'
      }
    ]);
    expect(report.affectedFlows).toEqual([]);
    expect(report.mustCheck).toEqual([]);
    expect(report.overallRisk).toBe('low');
    expect(report.warnings).toEqual([]);
  });

  it('when changed files share a parent directory, should dedupe the impacted sibling', () => {
    // given: two changed files in the same directory
    // when: the impact scan runs
    // then: the sibling candidate appears once
    const report = scan(['src/utils/a.ts', 'src/utils/b.ts'], NO_FLOWS);

    expect(report.impactedFiles).toHaveLength(1);
    expect(report.impactedFiles[0]?.path).toBe('src/utils/index.{ts,tsx,js,jsx}');
  });

  it('when the changed file is at the project root, should predict no sibling', () => {
    // given: a root-level file with no parent directory segment
    // when: the impact scan runs
    // then: no impacted files are predicted
    const report = scan(['README.md'], NO_FLOWS);

    expect(report.impactedFiles).toEqual([]);
    expect(report.overallRisk).toBe('low');
  });

  it('when mustCheckFromReport is called, should return the report must-check list', () => {
    // given: a report carrying one must-check item
    // when: mustCheckFromReport projects it
    // then: the same list is returned
    const report = scan(['src/user/profile.ts']);
    const items: readonly MustCheckItem[] = mustCheckFromReport(report);

    expect(items).toBe(report.mustCheck);
    expect(items).toHaveLength(1);
  });
});

describe('(behavior) matchGlob supports doublestar, single star and escapes', () => {
  it('when the pattern has a leading and trailing doublestar, should match paths in that directory', () => {
    // given: a `**/auth/**` pattern
    // when: nested, shallow and sibling paths are matched
    // then: only paths with an `auth` directory segment match
    expect(matchGlob('**/auth/**', 'src/auth/login.ts')).toBe(true);
    expect(matchGlob('**/auth/**', 'packages/x/src/auth/a/b.ts')).toBe(true);
    expect(matchGlob('**/auth/**', 'src/auth')).toBe(false);
    expect(matchGlob('**/auth/**', 'src/authz/login.ts')).toBe(false);
  });

  it('when the pattern ends with a bare doublestar, should match any suffix', () => {
    // given: a `src/**` pattern with no trailing slash
    // when: nested paths are matched
    // then: any path under src matches
    expect(matchGlob('src/**', 'src/a/b.ts')).toBe(true);
    expect(matchGlob('src/**', 'lib/a/b.ts')).toBe(false);
  });

  it('when the pattern has a single star, should match only one segment', () => {
    // given: a single-star segment pattern
    // when: one-level and multi-level paths are matched
    // then: only the one-segment path matches
    expect(matchGlob('src/*/index.ts', 'src/a/index.ts')).toBe(true);
    expect(matchGlob('src/*/index.ts', 'src/a/b/index.ts')).toBe(false);
  });

  it('when the pattern contains regex-special characters, should treat them literally', () => {
    // given: a pattern with characters that are regex operators
    // when: matching against an equal literal and a regex-like near miss
    // then: the pattern is escaped
    expect(matchGlob('src/a+b(1).ts', 'src/a+b(1).ts')).toBe(true);
    expect(matchGlob('src/a.ts', 'src/aXts')).toBe(false);
    expect(matchGlob('src/[x]^$', 'src/[x]^$')).toBe(true);
  });

  it('when the candidate path uses backslashes, should normalize separators first', () => {
    // given: a Windows-style backslash path
    // when: matched against a forward-slash glob
    // then: the separators are normalized and the path matches
    expect(matchGlob('src/auth/**', 'src\\auth\\login.ts')).toBe(true);
    expect(matchGlob('**/user/**', 'a\\b\\user\\c.ts')).toBe(true);
  });
});

describe('(behavior) business flow detection and must-check construction', () => {
  const FLOW_CASES: ReadonlyArray<{ segment: string; flows: readonly string[] }> = [
    { segment: 'user', flows: ['用户管理'] },
    { segment: 'users', flows: ['用户管理'] },
    { segment: 'account', flows: ['用户管理'] },
    { segment: 'auth', flows: ['权限校验', '登录流程'] },
    { segment: 'permission', flows: ['权限校验'] },
    { segment: 'rbac', flows: ['权限校验'] },
    { segment: 'role', flows: ['权限校验'] },
    { segment: 'login', flows: ['登录流程'] },
    { segment: 'signin', flows: ['登录流程'] },
    { segment: 'order', flows: ['订单/交易'] },
    { segment: 'payment', flows: ['订单/交易'] },
    { segment: 'transaction', flows: ['订单/交易'] },
    { segment: 'checkout', flows: ['订单/交易'] },
    { segment: 'skill', flows: ['Skill 权限'] },
    { segment: 'plugin', flows: ['Skill 权限'] },
    { segment: 'list', flows: ['数据列表'] },
    { segment: 'table', flows: ['数据列表'] },
    { segment: 'grid', flows: ['数据列表'] },
    { segment: 'api', flows: ['API 网关'] },
    { segment: 'gateway', flows: ['API 网关'] },
    { segment: 'routes', flows: ['API 网关'] },
    { segment: 'schema', flows: ['数据库 schema'] },
    { segment: 'migrations', flows: ['数据库 schema'] },
    { segment: 'prisma', flows: ['数据库 schema'] },
    { segment: 'drizzle', flows: ['数据库 schema'] },
    { segment: 'components', flows: ['前端 UI 组件'] },
    { segment: 'pages', flows: ['前端 UI 组件'] },
    { segment: 'views', flows: ['前端 UI 组件'] },
    { segment: 'services', flows: ['后端服务'] },
    { segment: 'server', flows: ['后端服务'] },
    { segment: 'controllers', flows: ['后端服务'] }
  ];

  it('when a changed path matches each default flow pattern, should report exactly that flow', () => {
    // given: one changed path per default flow pattern segment
    // when: the impact scan runs with default flows
    // then: each path maps to the expected affected flow names
    for (const testCase of FLOW_CASES) {
      const report = scan([`src/${testCase.segment}/file.ts`]);
      expect(report.affectedFlows.map((flow) => flow.name)).toEqual(testCase.flows);
    }
  });

  it('when a flow matches several changed files, should summarize at most three paths', () => {
    // given: four changed files under one default flow directory
    // when: the impact scan runs
    // then: the flow reason reports the count and the first three paths
    const report = scan(['src/user/a.ts', 'src/user/b.ts', 'src/user/c.ts', 'src/user/d.ts']);

    expect(report.affectedFlows).toHaveLength(1);
    expect(report.affectedFlows[0]).toEqual({
      name: '用户管理',
      reason: 'changes touch 4 file(s) in this flow: src/user/a.ts, src/user/b.ts, src/user/c.ts'
    });
  });

  it('when a default flow has a must-check rule, should emit the expected category and priority', () => {
    // given: paths that hit each must-check-bearing flow
    // when: the impact scan runs
    // then: each flow emits the documented must-check category and priority
    const expectations: ReadonlyArray<{
      testCase: string;
      category: MustCheckItem['category'];
      priority: MustCheckItem['priority'];
    }> = [
      { testCase: 'src/user/a.ts', category: 'business', priority: 'P0' },
      { testCase: 'src/permission/a.ts', category: 'business', priority: 'P0' },
      { testCase: 'src/schema/a.ts', category: 'business', priority: 'P0' },
      { testCase: 'src/login/a.ts', category: 'integration', priority: 'P0' },
      { testCase: 'src/components/a.ts', category: 'ui', priority: 'P1' },
      { testCase: 'src/table/a.ts', category: 'ui', priority: 'P1' },
      { testCase: 'src/api/a.ts', category: 'integration', priority: 'P0' },
      { testCase: 'src/services/a.ts', category: 'integration', priority: 'P0' }
    ];
    for (const entry of expectations) {
      const report = scan([entry.testCase]);
      expect(report.mustCheck).toHaveLength(1);
      expect(report.mustCheck[0]?.category).toBe(entry.category);
      expect(report.mustCheck[0]?.priority).toBe(entry.priority);
    }
  });

  it('when a flow has no must-check rule, should emit no must-check items', () => {
    // given: paths matching flows without a must-check rule
    // when: the impact scan runs
    // then: the must-check list stays empty
    for (const file of ['src/order/a.ts', 'src/skill/a.ts']) {
      const report = scan([file]);
      expect(report.affectedFlows.length).toBeGreaterThan(0);
      expect(report.mustCheck).toEqual([]);
    }
  });

  it('when custom business flows are supplied, should use them instead of the defaults', () => {
    // given: a custom flow map and a path that matches no default flow
    // when: the impact scan runs
    // then: only the custom flow is reported
    const customFlows: ReadonlyMap<string, readonly string[]> = new Map([
      ['自定义流程', ['**/widgets/**']]
    ]);
    const report = scan(['src/widgets/panel.ts'], customFlows);

    expect(report.affectedFlows.map((flow) => flow.name)).toEqual(['自定义流程']);
    expect(report.mustCheck).toEqual([]);
    expect(DEFAULT_BUSINESS_FLOWS.size).toBeGreaterThan(0);
  });
});

describe('(behavior) risk classification and escalation', () => {
  const HIGH_RISK_SEGMENTS = ['auth', 'permission', 'rbac', 'schema', 'migrations', 'prisma'];
  const MEDIUM_RISK_SEGMENTS = ['services', 'api', 'components'];

  it('when a file sits in a high-risk directory, should rate the impact high', () => {
    // given: one changed file in each high-risk directory
    // when: the impact scan runs
    // then: each impacted sibling and the overall risk are high
    for (const segment of HIGH_RISK_SEGMENTS) {
      const report = scan([`src/${segment}/file.ts`], NO_FLOWS);
      expect(report.impactedFiles[0]?.risk).toBe('high');
      expect(report.overallRisk).toBe('high');
    }
  });

  it('when a file sits in a medium-risk directory, should rate the impact medium', () => {
    // given: one changed file in each medium-risk directory
    // when: the impact scan runs
    // then: each impacted sibling and the overall risk are medium
    for (const segment of MEDIUM_RISK_SEGMENTS) {
      const report = scan([`src/${segment}/file.ts`], NO_FLOWS);
      expect(report.impactedFiles[0]?.risk).toBe('medium');
      expect(report.overallRisk).toBe('medium');
    }
  });

  it('when both medium and high risk siblings exist, should keep the highest risk', () => {
    // given: a medium-risk file followed by a high-risk file
    // when: the impact scan runs
    // then: the overall risk is high regardless of order
    const mediumFirst = scan(['src/services/a.ts', 'src/auth/b.ts'], NO_FLOWS);
    const highFirst = scan(['src/auth/b.ts', 'src/services/a.ts'], NO_FLOWS);

    expect(mediumFirst.impactedFiles.map((f) => f.risk)).toEqual(['medium', 'high']);
    expect(mediumFirst.overallRisk).toBe('high');
    expect(highFirst.overallRisk).toBe('high');
  });

  it('when more than three flows are affected, should escalate overall risk to high', () => {
    // given: a low-risk path and four custom flows all matching it
    // when: the impact scan runs
    // then: the flow count escalates the overall risk to high
    const flows: ReadonlyMap<string, readonly string[]> = new Map([
      ['F1', ['**/utils/**']],
      ['F2', ['**/utils/**']],
      ['F3', ['**/utils/**']],
      ['F4', ['**/utils/**']]
    ]);
    const report = scan(['src/utils/a.ts'], flows);

    expect(report.impactedFiles[0]?.risk).toBe('low');
    expect(report.affectedFlows).toHaveLength(4);
    expect(report.mustCheck).toEqual([]);
    expect(report.overallRisk).toBe('high');
  });

  it('when more than twenty files change, should escalate overall risk to high', () => {
    // given: twenty-one low-risk changed files and no flows
    // when: the impact scan runs
    // then: the change volume escalates the overall risk to high
    const changed = Array.from({ length: 21 }, (_, index) => `src/utils/f${index}.ts`);
    const report = scan(changed, NO_FLOWS);

    expect(report.impactedFiles).toHaveLength(1);
    expect(report.impactedFiles[0]?.risk).toBe('low');
    expect(report.affectedFlows).toEqual([]);
    expect(report.overallRisk).toBe('high');
  });
});
