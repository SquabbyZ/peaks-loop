// tests/unit/services/quality/quality-report-branches.test.ts
//
// Branch coverage for the aggregate release report: fail/waived/blocked/missing
// required checks, unreadable evidence, extra checks from the ledger, findings
// roll-up and the no-now path. Missing or unreadable checks never turn green.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { sha256Hex } from '../../../../src/services/quality/quality-canonical.js';
import {
  loadQualityConfig,
  QUALITY_SCOPE_REL
} from '../../../../src/services/quality/quality-config.js';
import { writeEvidence } from '../../../../src/services/quality/quality-evidence.js';
import { appendLedger } from '../../../../src/services/quality/quality-ledger.js';
import { runAggregateReport } from '../../../../src/services/quality/quality-report.js';
import { freezeScope, writeScope } from '../../../../src/services/quality/quality-scope-io.js';
import {
  QUALITY_SCHEMA_VERSION,
  QUALITY_TOOL_VERSION,
  type QualityFinding,
  type QualityLedgerRecord
} from '../../../../src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-report-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const NOW = new Date('2026-12-12T01:00:00.000Z');
const RELEASE = 'rel-1';
const HEAD = 'head1';
const BUILD = 'head-build';
const STARTED = '2026-12-12T00:29:00.000Z';
const FINISHED = '2026-12-12T00:30:00.000Z';

const FINDING: QualityFinding = {
  checkId: 'style',
  ruleId: 'STYLE_COLOR',
  severity: 'warning',
  route: '/home',
  sourceFile: 'src/app.tsx',
  line: 1,
  column: 1,
  ticketId: null,
  ticketStatus: null,
  hitValue: '#fff',
  suggestion: 'Use a token.',
  message: 'hardcoded color',
  plainLanguage: { what: 'w', why: 'y', how: 'h' }
};

type AppendOptions = {
  readonly evidencePath?: string | null;
  readonly evidenceHash?: string | null;
  readonly releaseId?: string;
};

function writeJson(root: string, rel: string, value: unknown): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function prepare(root: string, requiredChecks: string[], waivers?: unknown[]): void {
  writeJson(root, 'build-manifest.json', {
    buildId: BUILD,
    commit: HEAD,
    routes: [{ route: '/home', sourceFile: 'src/app.tsx', line: 1 }]
  });
  writeJson(root, '.peaks/quality/config.json', {
    buildManifestPath: 'build-manifest.json',
    requiredChecks,
    ...(waivers === undefined ? {} : { waivers })
  });
  writeScope(
    root,
    QUALITY_SCOPE_REL,
    freezeScope(
      {
        schemaVersion: QUALITY_SCHEMA_VERSION,
        releaseId: RELEASE,
        baseCommit: 'base1',
        headCommit: HEAD,
        requirementTickets: [],
        bugTickets: [],
        diff: { newRoutes: [], changedRoutes: [], newApis: [], changedApis: [] },
        routeDecisions: [
          {
            route: '/home',
            decision: 'production',
            basis: 'fixture',
            ticketIds: [],
            sourceFile: 'src/app.tsx',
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
}

function evidence(
  root: string,
  stem: string,
  checkId: string,
  findings: readonly QualityFinding[] | null = [FINDING],
  withScorecard = true
): { jsonPath: string; jsonHash: string } {
  const report = {
    checkId,
    status: 'pass',
    findings,
    ...(withScorecard
      ? {
          scorecard: {
            total: 88,
            dimensions: [{ dimension: 'style', score: 88, weight: 1, evidence: 'measured' }]
          }
        }
      : {})
  };
  return writeEvidence(root, stem, report, '# evidence\n');
}

function appendCheck(
  root: string,
  checkId: string,
  status: QualityLedgerRecord['status'],
  options: AppendOptions = {}
): void {
  appendLedger(root, {
    releaseId: options.releaseId ?? RELEASE,
    checkId,
    version: 1,
    requirementId: options.releaseId ?? RELEASE,
    commit: HEAD,
    buildId: BUILD,
    stage: 'pre-release',
    status,
    evidencePath: options.evidencePath ?? null,
    evidenceHash: options.evidenceHash ?? null,
    toolVersion: QUALITY_TOOL_VERSION,
    scopeHash: null,
    startedAt: STARTED,
    finishedAt: FINISHED,
    owner: 'qa'
  });
}

function aggregate(root: string, now: Date | undefined = NOW) {
  return runAggregateReport({
    projectRoot: root,
    config: loadQualityConfig(root),
    releaseId: RELEASE,
    ...(now === undefined ? {} : { now })
  });
}

describe('behavior — required check verdicts and evidence states', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-report-branches-');

  it('when the ledger is absent and no now is passed, should report missing and blocked', () => {
    // given: a configured release with no ledger and no injected clock
    // when: the aggregate report builds without a now option
    // then: the required check is missing, exit is 2 and timestamps are ISO
    const root = ws().path;
    prepare(root, ['style']);
    const outcome = runAggregateReport({
      projectRoot: root,
      config: loadQualityConfig(root),
      releaseId: RELEASE
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_REPORT_BLOCKED');
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(outcome.report.finishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const style = outcome.report.checks[0];
    expect(style).toMatchObject({
      checkId: 'style',
      required: true,
      status: 'missing',
      total: null,
      dimensions: [],
      evidencePath: null,
      message: 'the evidence file is missing'
    });
  });

  it('when the latest pass record exists, should ignore other releases and older records', () => {
    // given: another release record and an older fail record before a valid pass
    // when: the aggregate report runs
    // then: only the latest current-release pass is used and its findings roll up
    const root = ws().path;
    prepare(root, ['style']);
    const ev = evidence(root, 'style-pass', 'style');
    appendCheck(root, 'style', 'pass', {
      releaseId: 'other-release',
      evidencePath: 'evidence/other.json'
    });
    appendCheck(root, 'style', 'fail');
    appendCheck(root, 'style', 'pass', {
      evidencePath: ev.jsonPath,
      evidenceHash: ev.jsonHash
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.code).toBe('QUALITY_REPORT_PASS');
    expect(outcome.report.status).toBe('pass');
    const style = outcome.report.checks[0];
    expect(style?.status).toBe('pass');
    expect(style?.total).toBe(88);
    expect(style?.dimensions).toHaveLength(1);
    expect(style?.evidencePath).toBe(ev.jsonPath);
    expect(style?.message).toBe('pass');
    expect(outcome.report.findings).toEqual([FINDING]);
    expect(outcome.report.evidencePaths).toEqual([ev.jsonPath]);
  });

  it('when a required check failed, should report fail with exit 1', () => {
    // given: a fail record with valid evidence carrying a finding
    // when: the aggregate report runs
    // then: the report is fail, exit 1 and the finding is visible
    const root = ws().path;
    prepare(root, ['style']);
    const ev = evidence(root, 'style-fail', 'style');
    appendCheck(root, 'style', 'fail', {
      evidencePath: ev.jsonPath,
      evidenceHash: ev.jsonHash
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.code).toBe('QUALITY_REPORT_FAIL');
    expect(outcome.report.status).toBe('fail');
    expect(outcome.report.checks[0]).toMatchObject({
      status: 'fail',
      total: 88,
      message: 'check failed and no waiver is recorded'
    });
    expect(outcome.report.summary).toContain('质量门失败');
    expect(outcome.report.findings).toEqual([FINDING]);
  });

  it('when a failed required check has a valid waiver, should report it waived', () => {
    // given: a fail record and a valid future waiver within the seven-day limit
    // when: the aggregate report runs
    // then: the check is waived, the gate passes and the summary counts it
    const root = ws().path;
    prepare(
      root,
      ['style'],
      [
        {
          checkId: 'style',
          owner: 'qa',
          reason: 'accepted risk',
          approvedBy: 'alice',
          approvedAt: '2026-12-10T00:00:00.000Z',
          expiresAt: '2026-12-15T00:00:00.000Z'
        }
      ]
    );
    const ev = evidence(root, 'style-waived', 'style');
    appendCheck(root, 'style', 'fail', {
      evidencePath: ev.jsonPath,
      evidenceHash: ev.jsonHash
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.code).toBe('QUALITY_REPORT_PASS');
    expect(outcome.report.checks[0]?.status).toBe('waived');
    expect(outcome.report.checks[0]?.message).toContain('waived until 2026-12-15');
    expect(outcome.report.summary).toContain('1 项通过或豁免');
  });

  it('when a not-run record exists with valid evidence, should report the check blocked', () => {
    // given: a not-run ledger record whose evidence file is valid
    // when: the aggregate report runs
    // then: the gate blocks and the check stays blocked with its evidence total
    const root = ws().path;
    prepare(root, ['style']);
    const ev = evidence(root, 'style-not-run', 'style');
    appendCheck(root, 'style', 'not-run', {
      evidencePath: ev.jsonPath,
      evidenceHash: ev.jsonHash
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_REPORT_BLOCKED');
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.checks[0]).toMatchObject({
      status: 'blocked',
      total: 88,
      evidencePath: ev.jsonPath
    });
    expect(outcome.report.checks[0]?.message).toContain('check did not run (not-run)');
  });

  it('when evidence JSON is unreadable but its hash matches, should show the check blocked', () => {
    // given: a pass record whose evidence file is malformed JSON with the recorded hash
    // when: the aggregate report runs
    // then: the check is blocked and names the unreadable evidence
    const root = ws().path;
    prepare(root, ['style']);
    const rel = 'evidence/bad.json';
    const text = '{not-json';
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, 'utf8');
    appendCheck(root, 'style', 'pass', {
      evidencePath: rel,
      evidenceHash: sha256Hex(text)
    });
    const outcome = aggregate(root);
    const style = outcome.report.checks[0];
    expect(style?.status).toBe('blocked');
    expect(style?.total).toBeNull();
    expect(style?.dimensions).toEqual([]);
    expect(style?.message.startsWith('the evidence file is unreadable: ')).toBe(true);
  });

  it('when a recorded evidence file is missing, should fall back to the ledger path and block', () => {
    // given: a pass record whose evidencePath points to a file that does not exist
    // when: the aggregate report runs
    // then: gate verification blocks and the check names the ledger evidence path
    const root = ws().path;
    prepare(root, ['style']);
    const rel = 'evidence/gone.json';
    appendCheck(root, 'style', 'pass', {
      evidencePath: rel,
      evidenceHash: 'a'.repeat(64)
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_REPORT_BLOCKED');
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.checks[0]).toMatchObject({
      status: 'blocked',
      total: null,
      dimensions: [],
      evidencePath: rel,
      message: 'the evidence file is missing'
    });
  });
});

describe('behavior — extra checks from the ledger', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-report-extras-');

  it('when extra records exist, should list them sorted with their own status outcome', () => {
    // given: a passing required check plus four extra records in mixed states
    // when: the aggregate report runs
    // then: extras sort after the required check and each reports its own status/message
    const root = ws().path;
    prepare(root, ['style']);
    const styleEv = evidence(root, 'style-ok', 'style');
    const alphaEv = evidence(root, 'alpha-ok', 'alpha', null);
    const betaEv = evidence(root, 'beta-ok', 'beta', [FINDING], false);
    appendCheck(root, 'style', 'pass', {
      evidencePath: styleEv.jsonPath,
      evidenceHash: styleEv.jsonHash
    });
    appendCheck(root, 'gamma', 'fail', { evidencePath: 'evidence/missing.json' });
    appendCheck(root, 'alpha', 'pass', {
      evidencePath: alphaEv.jsonPath,
      evidenceHash: alphaEv.jsonHash
    });
    appendCheck(root, 'delta', 'pass');
    appendCheck(root, 'beta', 'not-run', {
      evidencePath: betaEv.jsonPath,
      evidenceHash: betaEv.jsonHash
    });
    const outcome = aggregate(root);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.checks.map((check) => check.checkId)).toEqual([
      'style',
      'alpha',
      'beta',
      'delta',
      'gamma'
    ]);
    const alpha = outcome.report.checks[1];
    expect(alpha).toMatchObject({
      required: false,
      status: 'pass',
      total: 88,
      message: `pass at ${FINISHED}`
    });
    const beta = outcome.report.checks[2];
    expect(beta).toMatchObject({
      required: false,
      status: 'not-run',
      total: null,
      dimensions: [],
      message: `not-run at ${FINISHED}`
    });
    const delta = outcome.report.checks[3];
    expect(delta).toMatchObject({
      status: 'not-run',
      evidencePath: null,
      message: 'the evidence file is missing'
    });
    const gamma = outcome.report.checks[4];
    expect(gamma).toMatchObject({
      status: 'not-run',
      evidencePath: 'evidence/missing.json',
      message: 'the evidence file is missing'
    });
    expect(outcome.report.evidencePaths).toEqual([
      styleEv.jsonPath,
      alphaEv.jsonPath,
      betaEv.jsonPath,
      'evidence/missing.json'
    ]);
    expect(outcome.report.findings).toEqual([FINDING, FINDING]);
  });
});

describe('render and a11y — roles and plain-language summary', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-report-text-');

  it('when a required check is blocked, should render the four roles and a plain summary', () => {
    // given: a blocked required check with missing evidence
    // when: the aggregate report renders
    // then: every role exists, names the check, and no question is asked
    const root = ws().path;
    prepare(root, ['style']);
    const outcome = aggregate(root);
    expect(Object.keys(outcome.report.roles)).toEqual([
      'developer',
      'tester',
      'product',
      'designer'
    ]);
    expect(outcome.report.roles.developer).toContain('style');
    expect(outcome.report.summary).toContain('质量门被拦住');
    expect(JSON.stringify(outcome.report)).not.toContain('?');
  });
});
