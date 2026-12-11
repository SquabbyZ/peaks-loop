// tests/unit/services/quality/gate.test.ts
//
// Core release-gate arms: pass, fail, missing, stale, wrong commit/build,
// not-run, and ledger/evidence tamper.

import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runRouteCheck } from '../../../../src/services/quality/quality-route-check.js';
import { runGate } from '../../../../src/services/quality/quality-gate.js';
import { appendLedger, ledgerPath } from '../../../../src/services/quality/quality-ledger.js';
import { QUALITY_TOOL_VERSION } from '../../../../src/services/quality/quality-types.js';
import { NOW, decision, fetchRoutes, prepare, runPreRelease } from './gate-fixtures.js';

describe('release gate', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-gate-');

  it('when the only required check passed at this commit, should pass and write the artifact', async () => {
    // given: a pass pre-release record for the frozen scope head
    // when: the gate runs
    // then: it passes, exits 0, and writes gate-rel-1.json
    const root = ws().path;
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
    expect(outcome.report.status).toBe('pass');
    expect(outcome.report.gatePath).toContain('gate-rel-1.json');
    expect(outcome.report.scorecard.total).toBe(100);
    expect(outcome.report.scorecard.dimensions).toHaveLength(3);
    expect(outcome.report.controlLoop.feedbackSource).toContain('ledger');
  });

  it('when a required check failed, should fail with exit 1', async () => {
    // given: a fail pre-release record (extra route)
    // when: the gate runs
    // then: it fails, exits 1, and lists the failed check
    const root = ws().path;
    const config = prepare(root, [
      decision('/home', 'production'),
      decision('/beta/invite', 'blocked')
    ]);
    await runPreRelease(root, config, ['/home', '/beta/invite']);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.report.status).toBe('fail');
    expect(outcome.report.checks[0]?.status).toBe('fail');
    expect(outcome.report.scorecard.total).toBeLessThan(100);
    expect(outcome.report.findings[0]?.plainLanguage.how.length).toBeGreaterThan(0);
  });

  it('when no record exists, should block with exit 2', async () => {
    // given: a frozen scope and no check record
    // when: the gate runs
    // then: the missing check is blocked, never skipped
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.checks[0]?.message).toContain('没有账本记录');
  });

  it('when the record is stale, should block with exit 2', async () => {
    // given: a record finished more than 24h before the gate
    // when: the gate runs
    // then: the stale record is treated as not-run
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home'], new Date('2026-12-10T00:00:00.000Z'));
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.message).toContain('older than');
  });

  it('when a record belongs to another commit, should block with exit 2', async () => {
    // given: a pass record whose commit is not the frozen head
    // when: the gate runs
    // then: the record is refused
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    appendLedger(root, {
      releaseId: 'rel-1',
      checkId: 'routes',
      version: 1,
      requirementId: 'rel-1',
      commit: 'other-commit',
      buildId: 'build-1',
      stage: 'pre-release',
      status: 'pass',
      evidencePath: null,
      evidenceHash: null,
      toolVersion: QUALITY_TOOL_VERSION,
      scopeHash: null,
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      owner: 'fixture'
    });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.message).toContain('commit');
  });

  it('when a record belongs to another build, should block with exit 2', async () => {
    // given: a pass record whose buildId is not the current manifest's build
    // when: the gate runs
    // then: the record is refused
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    appendLedger(root, {
      releaseId: 'rel-1',
      checkId: 'routes',
      version: 1,
      requirementId: 'rel-1',
      commit: 'head1',
      buildId: 'other-build',
      stage: 'pre-release',
      status: 'pass',
      evidencePath: null,
      evidenceHash: null,
      toolVersion: QUALITY_TOOL_VERSION,
      scopeHash: null,
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      owner: 'fixture'
    });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.message).toContain('build');
  });

  it('when a not-run record exists, should say the check did not run', async () => {
    // given: a pre-release check with no preview URL, so it is not-run
    // when: the gate runs
    // then: the message names the not-run status, not a wrong commit
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runRouteCheck({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.message).toContain('did not run');
  });

  it('when the build manifest is missing at gate time, should block with exit 2', async () => {
    // given: a pass record and a deleted build manifest
    // when: the gate runs
    // then: it cannot resolve the expected build id and blocks
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    unlinkSync(join(root, '.peaks/quality/build-manifest.json'));
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.status).toBe('blocked');
    expect(outcome.report.checks[0]?.message).toContain('manifest');
  });

  it('when the ledger is edited, should block with exit 2', async () => {
    // given: a pass record whose ledger line was changed by hand
    // when: the gate runs
    // then: the chain check refuses it
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    const file = ledgerPath(root);
    const line = readFileSync(file, 'utf8').replace('"status":"pass"', '"status":"not-run"');
    writeFileSync(file, line, 'utf8');
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('QUALITY_LEDGER_TAMPERED');
  });

  it('when an evidence file is edited, should block with exit 2', async () => {
    // given: a pass record whose evidence JSON was changed by hand
    // when: the gate runs
    // then: the evidence hash refuses it
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    const report = await runRouteCheck({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      previewUrl: 'https://preview.example.test',
      now: NOW,
      fetchImpl: fetchRoutes(['/home'])
    });
    const evidence = join(root, report.evidencePath ?? '');
    writeFileSync(evidence, `${readFileSync(evidence, 'utf8')}\n`, 'utf8');
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('evidence file changed');
  });
});
