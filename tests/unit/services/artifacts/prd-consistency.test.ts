// tests/unit/services/artifacts/prd-consistency.test.ts
//
// F13: a PRD can have every placeholder filled and still contradict itself —
// "local single-machine, no login" next to "a salesperson cannot delete another
// salesperson's endpoint" (the peaks-modelbank A2 blocker). The consistency
// pass names each contradiction with a stable code and reports it as a
// WARNING, so RD sees it without the handoff being hard-refused.
//
// Dimensions covered:
//   - behavior:    two contradiction pairs + one consistent pair
//   - integration: the finding reaches `request lint --role prd`
//   - a11y:        the reason names both sides of the contradiction
//   - render:      OMITTED (the finding shape is asserted in behavior)

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { lintRequestArtifact } from '../../../../src/services/artifacts/artifact-lint-service.js';
import { checkPrdConsistency } from '../../../../src/services/prd/prd-consistency-check.js';

declareDimensions(
  'tests/unit/services/artifacts/prd-consistency.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the finding shape is asserted inside behavior' }]
);

const SESSION_ID = '2026-12-06-session-f13';
const RID = '2026-12-06-prd-consistency';

const ws = withTmpWorkspacePerTest('peaks-prd-consistency-');

function prdWith(sections: readonly string[]): string {
  return [
    `- session: ${SESSION_ID}`,
    '- type: feature',
    '- state: draft',
    '',
    '# PRD',
    '',
    ...sections,
    ''
  ].join('\n');
}

function codes(content: string): readonly string[] {
  return checkPrdConsistency(content).map((finding) => finding.code);
}

function writeArtifact(body: string): void {
  const path = join(ws().path, '.peaks', '_runtime', SESSION_ID, 'prd', 'requests', `${RID}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

describe('Scenario: behavior — two named contradictions and one consistent pair', () => {
  it('when local single-machine and multi-tenant SaaS are both declared, should name the conflict', () => {
    // given: a PRD that declares both deployment forms affirmatively
    // when: the consistency pass reads it
    // then: the deployment-vs-tenancy code is reported
    const content = prdWith([
      '## Deployment',
      '- 部署形态：本地单机，单机部署',
      '',
      '## Goals',
      '- 同时提供多租户 SaaS 版本'
    ]);

    expect(codes(content)).toContain('PRD_CONSISTENCY_LOCAL_VS_SAAS');
  });

  it('when a local no-login deployment requires role behavior, should name the gap', () => {
    // given: the exact A2 shape — local, no login, then a role/permission criterion
    // when: the consistency pass reads it
    // then: the identity-source gap code is reported
    const content = prdWith([
      '## UI 装配意图',
      '- 本地单机、无登录态、无多租户',
      '',
      '## Acceptance criteria',
      '- 销售不可删除他人登记的端点，需要无权限态与申请路径'
    ]);

    expect(codes(content)).toContain('PRD_CONSISTENCY_LOCAL_OR_NO_LOGIN_VS_ROLE');
  });

  it('when a local single-operator deployment has no role requirement, should report nothing', () => {
    // given: a self-consistent local, single-user, single-tenant PRD
    // when: the consistency pass reads it
    // then: no consistency warning is produced
    const content = prdWith([
      '## Deployment',
      '- 部署形态：本地单机、单用户、无多租户',
      '',
      '## Acceptance criteria',
      '- 首屏列表渲染并可滚动'
    ]);

    expect(codes(content)).toEqual([]);
  });

  it('when both deployment forms are explicitly out of scope, should treat the negation as a denial', () => {
    // given: a PRD that mentions SaaS only to deny it
    // when: the consistency pass reads it
    // then: the negated token does not create a contradiction
    const content = prdWith([
      '## Non-goals',
      '- 不做多租户 SaaS；仅本地单机',
      '',
      '## Acceptance criteria',
      '- 首屏列表渲染'
    ]);

    expect(codes(content)).toEqual([]);
  });
});

describe('Scenario: integration — the finding reaches request lint --role prd', () => {
  it('when a contradicting PRD is linted, should carry the code as a warning and not fail the lint', async () => {
    // given: a PRD artifact with the contradiction on disk
    // when: `request lint --role prd` runs
    // then: the named warning is present and the report is not an error
    writeArtifact(
      prdWith([
        '## Deployment',
        '- 本地单机、无登录态',
        '',
        '## Acceptance criteria',
        '- 销售不可删除他人登记的端点，需要无权限态与申请路径'
      ])
    );

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'prd',
      requestId: RID,
      sessionId: SESSION_ID
    });

    const finding = report?.findings.find(
      (item) => item.code === 'PRD_CONSISTENCY_LOCAL_OR_NO_LOGIN_VS_ROLE'
    );
    expect(finding?.severity).toBe('warning');
    expect(report?.ok).toBe(true);
  });

  it('when a consistent PRD is linted, should carry no consistency code', async () => {
    // given: a consistent PRD artifact on disk
    // when: `request lint --role prd` runs
    // then: no finding carries a consistency code
    writeArtifact(
      prdWith([
        '## Deployment',
        '- 本地单机、单用户、无多租户',
        '',
        '## Acceptance criteria',
        '- 首屏列表渲染'
      ])
    );

    const report = await lintRequestArtifact({
      projectRoot: ws().path,
      role: 'prd',
      requestId: RID,
      sessionId: SESSION_ID
    });

    expect(report?.findings.filter((item) => item.code?.startsWith('PRD_CONSISTENCY'))).toEqual([]);
  });
});

describe('Scenario: a11y — the reason names both sides', () => {
  it('when the role gap fires, should quote the acceptance line and name the deployment side', () => {
    // given: the local/no-login contradiction
    // when: the finding is read
    // then: a human can see which two statements disagree
    const content = prdWith([
      '## UI 装配意图',
      '- 本地单机、无登录态',
      '',
      '## Acceptance criteria',
      '- 销售不可删除他人登记的端点'
    ]);

    const finding = checkPrdConsistency(content).find(
      (item) => item.code === 'PRD_CONSISTENCY_LOCAL_OR_NO_LOGIN_VS_ROLE'
    );
    expect(finding?.reason).toContain('local single-machine deployment');
    expect(finding?.reason).toContain('销售不可删除他人登记的端点');
  });
});
