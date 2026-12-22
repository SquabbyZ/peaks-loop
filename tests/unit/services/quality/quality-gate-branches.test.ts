// tests/unit/services/quality/quality-gate-branches.test.ts
//
// Branch coverage for the release gate's remaining arms: stale build manifest,
// non-QualityInputError rethrows, malformed promotion artifacts, promotion
// refusal paths (scope, ledger, evidence), and report fallbacks for missing or
// absent clock/scorecard fields.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runGate } from '~/src/services/quality/quality-gate.js';
import { QUALITY_SCOPE_REL } from '~/src/services/quality/quality-config.js';
import { qualityDir } from '~/src/services/quality/quality-evidence.js';
import { appendLedger, ledgerPath } from '~/src/services/quality/quality-ledger.js';
import { writeScope } from '~/src/services/quality/quality-scope-io.js';
import {
  QUALITY_TOOL_VERSION,
  type QualityConfig,
  type QualityLedgerRecord
} from '~/src/services/quality/quality-types.js';
import { NOW, decision, frozenScope, prepare, runPreRelease, writeJson } from './gate-fixtures.js';

declareDimensions('tests/unit/services/quality/quality-gate-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ws = withTmpWorkspacePerTest('peaks-quality-gate-branches-');

function gateFile(root: string): string {
  return join(qualityDir(root), 'gate-rel-1.json');
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function recordAt(
  now: string,
  evidencePath: string | null = null,
  evidenceHash: string | null = null
): QualityLedgerRecord {
  return {
    releaseId: 'rel-1',
    checkId: 'routes',
    version: 1,
    requirementId: 'rel-1',
    commit: 'head1',
    buildId: 'build-1',
    stage: 'pre-release',
    status: 'pass',
    evidencePath,
    evidenceHash,
    toolVersion: QUALITY_TOOL_VERSION,
    scopeHash: null,
    startedAt: now,
    finishedAt: now,
    owner: 'fixture'
  };
}

async function seedPass(root: string): Promise<QualityConfig> {
  const config = prepare(root, [decision('/home', 'production')]);
  await runPreRelease(root, config, ['/home']);
  const outcome = runGate({
    projectRoot: root,
    config,
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW
  });
  expect(outcome.exitCode).toBe(0);
  return config;
}

function promote(root: string, config: QualityConfig) {
  return runGate({
    projectRoot: root,
    config,
    releaseId: 'rel-1',
    stage: 'promote',
    now: NOW
  });
}

describe('(behavior) pre-release and promotion decision branches', () => {
  it('when the build manifest commit is stale, should block with QUALITY_BUILD_STALE', async () => {
    // given: a frozen scope at head1 and a build manifest for another commit
    // when: the pre-release gate runs
    // then: the gate blocks and names the stale build code
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    writeJson(join(root, '.peaks/quality/build-manifest.json'), {
      buildId: 'build-1',
      commit: 'different-head',
      routes: [{ route: '/home', sourceFile: 'src/pages/home.tsx', line: 1 }]
    });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.findings[0]?.message).toContain('QUALITY_BUILD_STALE');
    expect(outcome.report.checks[0]?.checkId).toBe('routes');
    expect(outcome.report.checks[0]?.message).toContain('does not match the frozen scope head');
  });

  it('when now is omitted on a passing pre-release run, should fall back to the wall clock', () => {
    // given: a fresh passing ledger record and a gate call with no now option
    // when: the pre-release gate runs
    // then: it passes with wall-clock startedAt and finishedAt timestamps
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    appendLedger(root, recordAt(new Date().toISOString()));
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release'
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.status).toBe('pass');
    expect(new Date(outcome.report.startedAt).toISOString()).toBe(outcome.report.startedAt);
    expect(Date.parse(outcome.report.finishedAt)).toBeGreaterThanOrEqual(
      Date.parse(outcome.report.startedAt)
    );
  });

  it('when a non-QualityInputError escapes the ledger read, should rethrow it', () => {
    // given: a directory where the ledger file should be
    // when: the pre-release gate runs
    // then: the raw filesystem error propagates instead of being marked blocked
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    mkdirSync(ledgerPath(root), { recursive: true });
    expect(() =>
      runGate({ projectRoot: root, config, releaseId: 'rel-1', stage: 'pre-release', now: NOW })
    ).toThrow(/EISDIR|illegal operation/);
  });

  it('when the frozen scope cannot load during promotion, should refuse as blocked', async () => {
    // given: a pass gate artifact followed by a deleted scope file
    // when: the promote stage runs
    // then: it refuses with the frozen-scope-unavailable finding
    const root = ws().path;
    const config = await seedPass(root);
    rmSync(join(root, QUALITY_SCOPE_REL));
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
    expect(outcome.report.findings[0]?.message).toContain('冻结的发布范围不可用');
    expect(outcome.report.findings[0]?.message).toContain('QUALITY_SCOPE_MISSING');
  });

  it('when scope hashing throws a non-input error during promotion, should rethrow it', async () => {
    // given: a pass artifact followed by a scope whose requirementTickets is not iterable
    // when: the promote stage runs
    // then: the TypeError propagates rather than turning into a refusal
    const root = ws().path;
    const config = await seedPass(root);
    const scopePath = join(root, QUALITY_SCOPE_REL);
    const scope = readJson<Record<string, unknown>>(scopePath);
    scope['requirementTickets'] = 5;
    writeJson(scopePath, scope);
    expect(() => promote(root, config)).toThrow(TypeError);
  });

  it('when the current scope hash differs from the artifact, should refuse promotion', async () => {
    // given: a pass artifact for one route set and a re-frozen scope with another route
    // when: the promote stage runs
    // then: the gate refuses because the artifact belongs to another scope
    const root = ws().path;
    const config = await seedPass(root);
    writeScope(
      root,
      QUALITY_SCOPE_REL,
      frozenScope([decision('/home', 'production'), decision('/other', 'production')])
    );
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('属于另一个发布范围');
  });

  it('when the ledger is missing during promotion, should refuse promotion', async () => {
    // given: a pass artifact and a removed ledger file
    // when: the promote stage runs
    // then: promotion is refused with the missing-ledger finding
    const root = ws().path;
    const config = await seedPass(root);
    rmSync(ledgerPath(root));
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('ledger is missing');
  });

  it('when ledger evidence fails verification, should refuse promotion', async () => {
    // given: a pass artifact whose ledger record points at a deleted evidence file
    // when: the promote stage runs
    // then: the tampered-evidence error is caught and reported
    const root = ws().path;
    const config = await seedPass(root);
    const lines = readFileSync(ledgerPath(root), 'utf8').trim().split(/\r?\n/);
    const entry = JSON.parse(lines[0] ?? '{}') as { record: { evidencePath: string | null } };
    const evidencePath = entry.record.evidencePath;
    expect(evidencePath).not.toBeNull();
    rmSync(join(root, String(evidencePath)));
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('QUALITY_LEDGER_TAMPERED');
    expect(outcome.report.findings[0]?.message).toContain('evidence file is missing');
  });

  it('when evidence hashing throws a non-input error, should rethrow during promotion', async () => {
    // given: a ledger whose evidence path is a directory
    // when: the promote stage runs
    // then: the raw EISDIR from hashing propagates
    const root = ws().path;
    const config = await seedPass(root);
    rmSync(ledgerPath(root));
    mkdirSync(join(root, 'evidence-dir'), { recursive: true });
    appendLedger(root, recordAt(new Date().toISOString(), 'evidence-dir', 'deadbeef'));
    expect(() => promote(root, config)).toThrow(/EISDIR|illegal operation/);
  });
});

describe('(integration) malformed gate artifacts are refused before verification', () => {
  it('when the gate artifact is not valid JSON, should refuse with a parse finding', async () => {
    // given: a pass artifact overwritten with invalid JSON
    // when: the promote stage reads it
    // then: it refuses with the not-valid-JSON message
    const root = ws().path;
    const config = await seedPass(root);
    writeFileSync(gateFile(root), '{not json', 'utf8');
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
    expect(outcome.report.findings[0]?.message).toContain('not valid JSON');
  });

  it('when the artifact checks field is not an array, should refuse the artifact', async () => {
    // given: an artifact whose checks field is an object
    // when: the promote stage reads it
    // then: it refuses because checks/findings arrays are missing
    const root = ws().path;
    const config = await seedPass(root);
    const raw = readJson<Record<string, unknown>>(gateFile(root));
    raw['checks'] = {};
    writeJson(gateFile(root), raw);
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
    expect(outcome.report.findings[0]?.message).toContain('no checks/findings arrays');
  });

  it('when the artifact findings field is not an array, should refuse the artifact', async () => {
    // given: an artifact whose findings field is a string
    // when: the promote stage reads it
    // then: it refuses because the findings array is missing
    const root = ws().path;
    const config = await seedPass(root);
    const raw = readJson<Record<string, unknown>>(gateFile(root));
    raw['findings'] = 'not-an-array';
    writeJson(gateFile(root), raw);
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
    expect(outcome.report.findings[0]?.message).toContain('checks/findings arrays');
  });
});

describe('(render) promotion report fills in scorecard and control loop fallbacks', () => {
  it('when the artifact lacks scorecard and controlLoop, should compute both on promotion', async () => {
    // given: a pass artifact with scorecard and controlLoop removed
    // when: the promote stage runs
    // then: the returned report fills in both fallbacks and passes
    const root = ws().path;
    const config = await seedPass(root);
    const raw = readJson<Record<string, unknown>>(gateFile(root));
    delete raw['scorecard'];
    delete raw['controlLoop'];
    writeJson(gateFile(root), raw);
    const outcome = promote(root, config);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.stage).toBe('promote');
    expect(outcome.report.scorecard.total).toBeGreaterThanOrEqual(0);
    expect(outcome.report.controlLoop.feedbackSource.length).toBeGreaterThan(0);
    expect(outcome.report.gatePath).toContain('gate-rel-1.json');
  });

  it('when now is omitted on promotion, should stamp wall-clock startedAt and finishedAt', async () => {
    // given: a pass artifact and a promote call with no now option
    // when: the promote stage runs
    // then: it passes with valid wall-clock timestamps
    const root = ws().path;
    const config = await seedPass(root);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'promote'
    });
    expect(outcome.exitCode).toBe(0);
    expect(new Date(outcome.report.startedAt).toISOString()).toBe(outcome.report.startedAt);
    expect(Date.parse(outcome.report.finishedAt)).toBeGreaterThanOrEqual(
      Date.parse(outcome.report.startedAt)
    );
  });
});

describe('(a11y) refusals explain what went wrong', () => {
  it('when the scope is unavailable during promotion, should name the scope code', async () => {
    // given: a pass artifact and a missing scope file
    // when: the promote stage refuses
    // then: the finding carries the unavailable-scope sentence and code
    const root = ws().path;
    const config = await seedPass(root);
    rmSync(join(root, QUALITY_SCOPE_REL));
    const outcome = promote(root, config);
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.findings[0]?.plainLanguage.how.length).toBeGreaterThan(0);
    expect(outcome.code).toBe('QUALITY_GATE_BLOCKED');
  });
});
