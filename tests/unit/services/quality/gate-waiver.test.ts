// tests/unit/services/quality/gate-waiver.test.ts
//
// Waiver arms: a valid waiver is listed; an expired or over-7-day waiver blocks
// even when the check passed.

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { runGate } from '../../../../src/services/quality/quality-gate.js';
import { loadQualityConfig } from '../../../../src/services/quality/quality-config.js';
import { NOW, decision, prepare, runPreRelease, writeJson } from './gate-fixtures.js';

function writeConfigWithWaiver(
  root: string,
  approvedAt: string,
  expiresAt: string
): ReturnType<typeof loadQualityConfig> {
  writeJson(join(root, '.peaks/quality/config.json'), {
    buildManifestPath: '.peaks/quality/build-manifest.json',
    requiredChecks: ['routes'],
    freshnessHours: 24,
    waivers: [
      {
        checkId: 'routes',
        owner: 'alice',
        reason: 'preview lag',
        approvedBy: 'bob',
        approvedAt,
        expiresAt
      }
    ]
  });
  return loadQualityConfig(root);
}

describe('release gate waivers', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-waiver-gate-');

  it('when a pass record has an expired waiver, should block instead of ignoring it', async () => {
    // given: a pass record and a configured waiver that has expired
    // when: the gate runs
    // then: the invalid waiver blocks even though the check passed
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    const expired = writeConfigWithWaiver(
      root,
      '2026-12-09T00:00:00.000Z',
      '2026-12-10T00:00:00.000Z'
    );
    const outcome = runGate({
      projectRoot: root,
      config: expired,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.status).toBe('blocked');
    expect(outcome.report.checks[0]?.message).toContain('expired');
  });

  it('when a pass record has a valid waiver, should pass and list it', async () => {
    // given: a pass record and an unexpired waiver on the same check
    // when: the gate runs
    // then: the check passes and the waiver is named in the message
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    const waived = writeConfigWithWaiver(
      root,
      '2026-12-11T00:00:00.000Z',
      '2026-12-13T00:00:00.000Z'
    );
    const outcome = runGate({
      projectRoot: root,
      config: waived,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.checks[0]?.status).toBe('pass');
    expect(outcome.report.checks[0]?.message).toContain('waiver on file');
  });

  it('when a valid waiver covers a failed check, should pass and list it', async () => {
    // given: a failing check with an unexpired, fully specified waiver
    // when: the gate runs
    // then: the check is waived, the gate passes, and the waiver is listed
    const root = ws().path;
    const config = prepare(root, [
      decision('/home', 'production'),
      decision('/beta/invite', 'blocked')
    ]);
    await runPreRelease(root, config, ['/home', '/beta/invite']);
    const waivedConfig = writeConfigWithWaiver(
      root,
      '2026-12-11T00:00:00.000Z',
      '2026-12-13T00:00:00.000Z'
    );
    const outcome = runGate({
      projectRoot: root,
      config: waivedConfig,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.report.checks[0]?.status).toBe('waived');
    expect(outcome.report.checks[0]?.waivedBy).toBe('bob');
  });

  it('when a waiver is expired, should block instead of waiving', async () => {
    // given: a waiver whose expiresAt is in the past
    // when: the gate runs
    // then: the check is blocked
    const root = ws().path;
    const config = prepare(root, [
      decision('/home', 'production'),
      decision('/beta/invite', 'blocked')
    ]);
    await runPreRelease(root, config, ['/home', '/beta/invite']);
    const expiredConfig = writeConfigWithWaiver(
      root,
      '2026-12-09T00:00:00.000Z',
      '2026-12-10T00:00:00.000Z'
    );
    const outcome = runGate({
      projectRoot: root,
      config: expiredConfig,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.status).toBe('blocked');
    expect(outcome.report.checks[0]?.message).toContain('expired');
  });

  it('when a non-required check has an expired waiver, should block and list it', async () => {
    // given: a pass routes record and an expired waiver for a non-required check
    // when: the gate runs
    // then: the stray waiver blocks rather than being ignored
    const root = ws().path;
    const config = prepare(root, [decision('/home', 'production')]);
    await runPreRelease(root, config, ['/home']);
    writeJson(join(root, '.peaks/quality/config.json'), {
      buildManifestPath: '.peaks/quality/build-manifest.json',
      baseManifestPath: '.peaks/quality/base-manifest.json',
      requiredChecks: ['routes'],
      waivers: [
        {
          checkId: 'style',
          owner: 'alice',
          reason: 'legacy exception',
          approvedBy: 'bob',
          approvedAt: '2026-12-09T00:00:00.000Z',
          expiresAt: '2026-12-10T00:00:00.000Z'
        }
      ]
    });
    const stray = loadQualityConfig(root);
    const outcome = runGate({
      projectRoot: root,
      config: stray,
      releaseId: 'rel-1',
      stage: 'pre-release',
      now: NOW
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.report.checks[0]?.checkId).toBe('style');
    expect(outcome.report.checks[0]?.message).toContain('expired');
  });
});
