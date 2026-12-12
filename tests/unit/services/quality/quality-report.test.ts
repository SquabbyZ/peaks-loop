// tests/unit/services/quality/quality-report.test.ts
//
// The aggregate release report rolls up the ledger and the gate verdict, keeps
// missing/not-run checks visible, and never turns them green.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  loadQualityConfig,
  QUALITY_SCOPE_REL
} from '../../../../src/services/quality/quality-config.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import { runStyleCheck } from '../../../../src/services/quality/quality-style-report.js';
import { runTestCaseCheck } from '../../../../src/services/quality/quality-testcases-report.js';
import { runAggregateReport } from '../../../../src/services/quality/quality-report.js';
import { QUALITY_SCHEMA_VERSION } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');

function writeFile(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

const CASE_HEADER =
  'id | title | function point | preconditions | steps | test data | expected result | assertions | tags | priority | owner | cleanup | type | http status | business code | key fields';

function caseRow(id: string, tags: string, code: string): string {
  return `| ${[id, `Case ${id}`, 'login', 'user exists', 'submit -> 200', 'user=alice', 'ok', `HTTP 200; business code = ${code}; data.token = present`, tags, 'P1', 'alice', 'none', 'api', '200', code, 'data.token'].join(' | ')} |`;
}

function prepare(root: string, requiredChecks: string[]): void {
  writeJson(root, 'build-manifest.json', {
    buildId: 'head-build',
    commit: 'head1',
    routes: [{ route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 }]
  });
  writeJson(root, '.peaks/quality/config.json', {
    buildManifestPath: 'build-manifest.json',
    requiredChecks,
    style: {
      componentDirs: ['src/components'],
      styleDirs: ['src/styles'],
      tokenFiles: ['src/styles/tokens.css']
    },
    testCases: { threshold: 85 }
  });
  writeScope(
    root,
    QUALITY_SCOPE_REL,
    freezeScope(
      {
        schemaVersion: QUALITY_SCHEMA_VERSION,
        releaseId: 'rel-1',
        baseCommit: 'base1',
        headCommit: 'head1',
        requirementTickets: [],
        bugTickets: [],
        diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
        routeDecisions: [
          {
            route: '/home',
            decision: 'production',
            basis: 'fixture',
            ticketIds: [],
            sourceFile: 'src/pages/home.tsx',
            line: 1
          }
        ],
        sourceProvenance: [],
        confirmedBy: null,
        confirmedAt: null,
        frozenBy: null,
        frozenAt: null,
        scopeHash: null
      },
      'QA',
      '2026-12-12T00:00:00.000Z'
    )
  );
  writeFile(root, 'src/styles/tokens.css', ':root { --color: #ffffff; }\n');
  writeFile(root, 'src/components/Button.css', '.button { color: var(--color); }\n');
  writeFile(
    root,
    'cases.md',
    [
      `| ${CASE_HEADER} |`,
      `| ${Array.from({ length: 16 }, () => '---').join(' | ')} |`,
      caseRow('TC-C-P1', 'C01', '0'),
      caseRow('TC-C-E1', 'C02', '1'),
      caseRow('TC-C-E2', 'C03', '2'),
      caseRow('TC-C-E3', 'C12', '3')
    ].join('\n')
  );
}

async function recordChecks(root: string): Promise<void> {
  await runStyleCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW
  });
  runTestCaseCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'pre-release',
    inputPath: 'cases.md',
    now: NOW
  });
}

function report(root: string) {
  return runAggregateReport({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    now: NOW
  });
}

describe('aggregate quality report', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-report-');

  it('when the required checks pass, should roll them up with totals and dimensions', async () => {
    // given: pre-release pass records for the two required checks
    // when: the aggregate report runs
    // then: gate pass, exit 0, totals/dimensions/evidence and four roles
    const root = ws().path;
    prepare(root, ['style', 'testcases']);
    await recordChecks(root);
    const outcome = report(root);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.code).toBe('QUALITY_REPORT_PASS');
    expect(outcome.report.status).toBe('pass');
    expect(outcome.report.checks.map((check) => check.checkId)).toEqual(['style', 'testcases']);
    for (const check of outcome.report.checks) {
      expect(check.status).toBe('pass');
      expect(check.total).not.toBeNull();
      expect(check.dimensions.length).toBeGreaterThan(0);
      expect(check.evidencePath).not.toBeNull();
    }
    expect(outcome.report.scorecard.total).toBeGreaterThanOrEqual(0);
    expect(Object.keys(outcome.report.roles)).toEqual([
      'developer',
      'tester',
      'product',
      'designer'
    ]);
    expect(outcome.report.evidencePath).not.toBeNull();
    expect(outcome.report.summary).toContain('质量门通过');
  });

  it('when a required check is missing, should show it as blocked and never green', () => {
    // given: a required design check with no record
    // when: the aggregate report runs
    // then: exit 2, blocked status and the missing check visible
    const root = ws().path;
    prepare(root, ['style', 'design']);
    const outcome = report(root);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_REPORT_BLOCKED');
    expect(outcome.report.status).toBe('blocked');
    const design = outcome.report.checks.find((check) => check.checkId === 'design');
    expect(design?.status).toBe('missing');
    expect(design?.required).toBe(true);
    expect(outcome.report.summary).toContain('未运行/缺失');
  });

  it('when a non-required check has a record, should include it without changing the gate exit', async () => {
    // given: a required style pass and an extra testcases record
    // when: the aggregate report runs
    // then: both appear; the gate exit stays 0
    const root = ws().path;
    prepare(root, ['style']);
    await recordChecks(root);
    const outcome = report(root);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.checks.find((check) => check.checkId === 'testcases')?.required).toBe(
      false
    );
  });

  it('when the same records are reported twice, should produce the same result hash', async () => {
    // given: the same records
    // when: the report runs twice
    // then: the rule-computed roll-up is deterministic
    const root = ws().path;
    prepare(root, ['style']);
    await recordChecks(root);
    const first = report(root);
    const second = report(root);
    expect(second.report.resultHash).toBe(first.report.resultHash);
    expect(second.report.checks).toEqual(first.report.checks);
    expect(second.report.roles).toEqual(first.report.roles);
  });
});
