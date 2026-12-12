// tests/unit/services/quality/testcases.test.ts
//
// Slice C: the five-dimension QA test-case score. Every arm drives the real
// check over a throwaway project and a real Markdown table.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { runTestCaseCheck } from '../../../../src/services/quality/quality-testcases-report.js';
import type { QualityCheckReport } from '../../../../src/services/quality/quality-types.js';

const NOW = new Date('2026-12-12T01:00:00.000Z');

const HEADER = [
  'id',
  'title',
  'function point',
  'preconditions',
  'steps',
  'test data',
  'expected result',
  'assertions',
  'tags',
  'priority',
  'owner',
  'cleanup',
  'type',
  'http status',
  'business code',
  'key fields'
];

type CaseCells = Partial<Record<(typeof HEADER)[number], string>>;

function caseRow(overrides: CaseCells = {}): string {
  const base: Record<string, string> = {
    id: 'TC-C-P1',
    title: 'Passing login case',
    'function point': 'login',
    preconditions: 'user exists',
    steps: 'submit credentials -> 200 received',
    'test data': 'user=alice',
    'expected result': 'login succeeds',
    assertions: 'HTTP 200; business code = 0; data.token = present',
    tags: 'C01',
    priority: 'P1',
    owner: 'alice',
    cleanup: 'delete session',
    type: 'api',
    'http status': '200',
    'business code': '0',
    'key fields': 'data.token'
  };
  const merged = { ...base, ...overrides };
  return `| ${HEADER.map((header) => merged[header] ?? '').join(' | ')} |`;
}

function perfectCases(): string[] {
  return [
    caseRow(),
    caseRow({
      id: 'TC-C-E1',
      title: 'Rejected password flow',
      steps: 'submit wrong password -> 401 received',
      assertions: 'HTTP 401; business code = 1001; data.error = invalid',
      tags: 'C02',
      'http status': '401',
      'business code': '1001',
      'key fields': 'data.error'
    }),
    caseRow({
      id: 'TC-C-E2',
      title: 'Empty username boundary',
      steps: 'submit empty username -> 400 received',
      assertions: 'HTTP 400; business code = 1002; data.field = username',
      tags: 'C03',
      priority: 'P2',
      'http status': '400',
      'business code': '1002',
      'key fields': 'data.field'
    }),
    caseRow({
      id: 'TC-C-E3',
      title: 'Long password validation',
      steps: 'submit a 129-character password -> 400 received',
      'test data': 'password=[MASKED]',
      assertions: 'HTTP 400; business code = 1002; data.field = password',
      tags: 'C12',
      priority: 'P2',
      'http status': '400',
      'business code': '1002',
      'key fields': 'data.field'
    })
  ];
}

function writeFile(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeJson(root: string, rel: string, value: unknown): void {
  writeFile(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

function table(rows: readonly string[]): string {
  return [HEADER.join(' | '), HEADER.map(() => '---').join(' | '), ...rows]
    .map((line) => (line.startsWith('|') ? line : `| ${line} |`))
    .join('\n');
}

function prepare(root: string, testCases: Record<string, unknown> = {}): void {
  writeJson(root, '.peaks/quality/config.json', {
    requiredChecks: ['testcases'],
    testCases: { threshold: 85, ...testCases }
  });
}

async function run(root: string, input = 'cases.md', now = NOW): Promise<QualityCheckReport> {
  return runTestCaseCheck({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: 'rel-1',
    stage: 'build',
    inputPath: input,
    now
  });
}

describe('test-case score — AC-C-1..AC-C-8', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-testcases-');

  it('when the case set is complete, should pass with five weighted dimensions', async () => {
    // given: 1 positive + 3 exception/boundary cases with all fields
    // when: the score runs
    // then: the weighted total is 100 and the verdict is pass
    const root = ws().path;
    prepare(root);
    writeFile(root, 'cases.md', table(perfectCases()));
    const report = await run(root);
    expect(report.status).toBe('pass');
    expect(report.testCases?.verdict).toBe('pass');
    expect(report.scorecard?.total).toBe(100);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'coverage_completeness',
      'assertion_quality',
      'exception_flow_coverage',
      'executability',
      'maintainability'
    ]);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.weight)).toEqual([
      0.25, 0.25, 0.2, 0.15, 0.15
    ]);
  });

  it('when there is no exception case, should fail and name C02/C03 and the function point', async () => {
    // given: only the positive case
    // when: the score runs
    // then: coverage and exception flow collapse and the report names the gap
    const root = ws().path;
    prepare(root);
    writeFile(root, 'cases.md', table([caseRow()]));
    const report = await run(root);
    expect(report.status).toBe('fail');
    expect(report.testCases?.verdict).not.toBe('pass');
    const reasons = (report.testCases?.deductions ?? [])
      .map((deduction) => deduction.reason)
      .join('\n');
    expect(reasons).toContain('C02');
    expect(reasons).toContain('C03');
    expect(reasons).toContain('login');
  });

  it('when an API case misses assertion layers, should fail and name the case and layer', async () => {
    // given: four API cases with neither HTTP status nor business code
    // when: the score runs
    // then: the assertion dimension and the total fall, with the layers named
    const root = ws().path;
    prepare(root);
    const rows = perfectCases().map((_row, index) =>
      caseRow({
        id: `TC-C-E${index}`,
        title: `Broken assertion case ${index}`,
        tags: index === 0 ? 'C01' : index === 1 ? 'C02' : index === 2 ? 'C03' : 'C12',
        assertions: 'data.token = present',
        'http status': '',
        'business code': '',
        'key fields': 'data.token'
      })
    );
    writeFile(root, 'cases.md', table(rows));
    const report = await run(root);
    expect(report.status).toBe('fail');
    expect(report.scorecard?.total).toBeLessThan(85);
    const reasons = (report.testCases?.deductions ?? [])
      .map((deduction) => deduction.reason)
      .join('\n');
    expect(reasons).toContain('http assertion layer');
    expect(reasons).toContain('code assertion layer');
  });

  it('when the total reaches the threshold but a dimension is below the minimum, should still fail', async () => {
    // given: assertion quality at 40 while every other dimension is 100
    // when: the score runs
    // then: the total is 85 but the verdict is needs-supplement
    const root = ws().path;
    prepare(root);
    const rows = perfectCases().map((_row, index) =>
      caseRow({
        id: `TC-C-E${index}`,
        title: `Missing code layer case ${index}`,
        tags: index === 0 ? 'C01' : index === 1 ? 'C02' : index === 2 ? 'C03' : 'C12',
        'business code': '',
        assertions: 'HTTP 200; data.token = present',
        'http status': '200',
        'key fields': 'data.token'
      })
    );
    writeFile(root, 'cases.md', table(rows));
    const report = await run(root);
    expect(report.scorecard?.total).toBe(85);
    expect(report.testCases?.verdict).toBe('needs-supplement');
    expect(report.status).toBe('fail');
  });

  it('when a required column is missing, should not run and name the column', async () => {
    // given: a table without the priority column
    // when: the score runs
    // then: it is not-run with the missing column named, never a 0 or a 100
    const root = ws().path;
    prepare(root);
    const header = HEADER.filter((column) => column !== 'priority');
    const rows = perfectCases().map((line) => {
      const cells = line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim());
      return `| ${header.map((column) => cells[HEADER.indexOf(column)]).join(' | ')} |`;
    });
    writeFile(
      root,
      'cases.md',
      [header.join(' | '), header.map(() => '---').join(' | '), ...rows]
        .map((line) => (line.startsWith('|') ? line : `| ${line} |`))
        .join('\n')
    );
    const report = await run(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TESTCASES_HEADER_MISSING');
    expect(report.warnings[0]).toContain('priority');
    expect(report.findings).toBeNull();
  });

  it('when cases duplicate or contradict on idempotency, should deduct and name both ids', async () => {
    // given: a duplicated action and an idempotency conflict in one function point
    // when: the score runs
    // then: both cases are kept and the conflict is named
    const root = ws().path;
    prepare(root);
    const rows = [
      ...perfectCases(),
      caseRow({
        id: 'TC-C-D1',
        title: 'Repeated login request',
        assertions:
          'idempotent: repeated request returns the same id; HTTP 200; business code = 0; data.id = same',
        tags: 'C02',
        steps: 'submit twice -> 200 received'
      }),
      caseRow({
        id: 'TC-C-D2',
        title: 'Repeated login request',
        assertions:
          'duplicate create: repeated request creates a new id; HTTP 200; business code = 0; data.id = new',
        tags: 'C03',
        steps: 'submit twice -> 200 received'
      })
    ];
    writeFile(root, 'cases.md', table(rows));
    const report = await run(root);
    expect(report.testCases?.cases).toBe(6);
    const reasons = (report.testCases?.deductions ?? [])
      .map((deduction) => deduction.reason)
      .join('\n');
    expect(reasons).toContain('duplicates case');
    expect(reasons).toContain('disagree on idempotency');
    expect(reasons).toContain('TC-C-D1');
    expect(reasons).toContain('TC-C-D2');
  });

  it('when the data contains a real secret, should fail and never write it to evidence', async () => {
    // given: a case carrying an email, a cookie and a password
    // when: the score runs
    // then: exit is fail, the case is named, and the evidence has no raw value
    const root = ws().path;
    prepare(root);
    writeFile(
      root,
      'cases.md',
      table([
        caseRow({
          title: 'Leaky fixture case',
          'test data': 'email=user@example.com; Cookie: sessionid=abc123; password=supersecret123'
        })
      ])
    );
    const report = await run(root);
    expect(report.status).toBe('fail');
    const sensitive = report.findings?.find(
      (finding) => finding.ruleId === 'QUALITY_TESTCASE_SENSITIVE_DATA'
    );
    expect(sensitive?.ticketStatus).toBe('TC-C-P1');
    const evidence = readFileSync(join(root, report.evidencePath ?? ''), 'utf8');
    expect(evidence).not.toContain('user@example.com');
    expect(evidence).not.toContain('supersecret123');
    expect(evidence).not.toContain('abc123');
  });

  it('when the config requires peaks-mut evidence and it is missing, should not run', async () => {
    // given: requireMutEvidence with no report in the project
    // when: the score runs
    // then: it is not-run and never awards assertion quality
    const root = ws().path;
    prepare(root, { requireMutEvidence: true });
    writeFile(root, 'cases.md', table(perfectCases()));
    const report = await run(root);
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_TESTCASES_MUT_MISSING');
    expect(report.warnings[0]).toContain('变异/弱断言证据未运行');
    expect(report.scorecard).toBeNull();
  });

  it('when peaks-mut evidence exists, should attach it to assertion quality', async () => {
    // given: a mut report with a 90% kill rate and a 2% weak rate
    // when: the score runs
    // then: the assertion evidence carries both numbers and the score blends them
    const root = ws().path;
    prepare(root, { requireMutEvidence: true, mutReportPath: 'mut/mut-report.json' });
    writeJson(root, 'mut/mut-report.json', {
      mutation: { killRate: 0.9 },
      assertions: { weakRate: 0.02 }
    });
    writeFile(root, 'cases.md', table(perfectCases()));
    const report = await run(root);
    expect(report.testCases?.mutEvidence?.mutationScore).toBe(90);
    const assertion = report.scorecard?.dimensions.find(
      (dimension) => dimension.dimension === 'assertion_quality'
    );
    expect(assertion?.evidence).toContain('mutation score 90%');
    expect(assertion?.evidence).toContain('weak-assertion rate 2%');
    expect(assertion?.score).toBe(97);
  });

  it('when a lowered threshold has no confirmation, should not run; with one, it may pass', async () => {
    // given: threshold 70 without and with a confirmation record
    // when: the score runs
    // then: the unconfirmed config is not-run; the confirmed config accepts the score
    const root = ws().path;
    prepare(root, { threshold: 70 });
    writeFile(root, 'cases.md', table(perfectCases()));
    const refused = await run(root);
    expect(refused.status).toBe('not-run');
    expect(refused.reasonCode).toBe('QUALITY_TESTCASES_THRESHOLD_UNCONFIRMED');
    writeJson(root, '.peaks/quality/config.json', {
      requiredChecks: ['testcases'],
      testCases: {
        threshold: 70,
        thresholdConfirmation: { confirmedBy: 'alice', confirmedAt: '2026-12-12T00:00:00.000Z' }
      }
    });
    const accepted = await run(root);
    expect(accepted.status).toBe('pass');
    expect(accepted.testCases?.threshold).toBe(70);
  });

  it('when the same input runs twice, should produce the same score and result hash', async () => {
    // given: the complete set
    // when: the score runs twice
    // then: findings, scorecard and result hash are identical
    const root = ws().path;
    prepare(root);
    writeFile(root, 'cases.md', table(perfectCases()));
    const first = await run(root);
    const second = await run(root);
    expect(second.findings).toEqual(first.findings);
    expect(second.scorecard).toEqual(first.scorecard);
    expect(second.resultHash).toBe(first.resultHash);
  });
});
