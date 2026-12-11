// tests/unit/services/quality/gate-promotion.test.ts
//
// Promotion refuses without a valid gate artifact and never accepts one whose
// ledger records no longer verify.

import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runGate } from '../../../../src/services/quality/quality-gate.js';
import { ledgerPath } from '../../../../src/services/quality/quality-ledger.js';
import { NOW, decision, prepare, runPreRelease } from './gate-fixtures.js';

describe('promotion gate', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-promote-');

  it('when no gate artifact exists, should refuse promotion with exit 2', () => {
    // given: a frozen scope and no gate artifact
    // when: the promote stage runs
    // then: it refuses, because there is no valid gate product
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'promote',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.code).toBe('QUALITY_GATE_ARTIFACT_MISSING');
  });

  it('when a pass artifact exists, should allow promotion', async () => {
    // given: a pass pre-release gate artifact
    // when: the promote stage runs
    // then: it passes
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    runGate({ projectRoot: root, config, releaseId: 'rel-1', stage: 'pre-release', now: NOW });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'promote',
      now: NOW
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.status).toBe('pass');
  });

  it('when the artifact is not pass, should refuse promotion', async () => {
    // given: a fail pre-release gate artifact
    // when: the promote stage runs
    // then: it refuses
    const root = ws().path;
    const config = prepare(root, [
      decision('/home', 'production'),
      decision('/beta/invite', 'blocked')
    ]);
    await runPreRelease(root, config, ['/home', '/beta/invite']);
    runGate({ projectRoot: root, config, releaseId: 'rel-1', stage: 'pre-release', now: NOW });
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'promote',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
  });

  it('when the artifact names a record that is no longer in the ledger, should refuse promotion', async () => {
    // given: a pass artifact and a ledger that no longer carries its record
    // when: the promote stage runs
    // then: the missing record hash refuses it
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    runGate({ projectRoot: root, config, releaseId: 'rel-1', stage: 'pre-release', now: NOW });
    writeFileSync(ledgerPath(root), '', 'utf8');
    const outcome = runGate({
      projectRoot: root,
      config,
      releaseId: 'rel-1',
      stage: 'promote',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.findings[0]?.message).toContain('no longer exists');
  });
});
