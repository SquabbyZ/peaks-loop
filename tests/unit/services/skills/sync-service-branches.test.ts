// tests/unit/services/skills/sync-service-branches.test.ts
//
// Branch coverage for the skill sync service: platform defaulting, the
// three-tier installer probe, dry-run and reconcile forwarding, error
// conversion and cached-installer reuse. The installer seam is replaced so no
// user home directory is touched.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render — the service returns structured records and prints only
// the one installation warning asserted under a11y.

import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  __testing,
  assertValidPlatform,
  runSkillSync,
  SYNC_PLATFORMS
} from '../../../../src/services/skills/sync-service.js';
import type {
  InstallBundledSkillsOptions,
  InstallerFn,
  InstallResult,
  StoreEntryReport
} from '../../../../src/services/skills/sync-service-support.js';
import type { IdeId } from '../../../../src/services/ide/ide-types.js';

declareDimensions(
  'tests/unit/services/skills/sync-service-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the service returns structured records and prints no report' }]
);

const ENTRIES: readonly StoreEntryReport[] = [
  { name: 'peaks-code', state: 'current', action: 'unchanged', version: '5.1.33', reason: null }
];

function captureInstaller(result: InstallResult): {
  installer: InstallerFn;
  calls: InstallBundledSkillsOptions[];
} {
  const calls: InstallBundledSkillsOptions[] = [];
  return {
    calls,
    installer: (options: InstallBundledSkillsOptions): InstallResult => {
      calls.push(options);
      return result;
    }
  };
}

beforeEach(() => {
  __testing.resetInstallerCache();
});

afterEach(() => {
  __testing.resetInstallerCache();
  vi.restoreAllMocks();
});

describe('behavior — platform fan-out and flag forwarding', () => {
  it('when platforms are omitted, should fan out over every sync platform and reuse the cached installer', async () => {
    // given: a stub installer that returns one installed skill per run
    // when: the sync runs twice without a platform list
    // then: all eight platforms run both times while the loader runs once
    const stub = captureInstaller({ installed: ['peaks-code'], skipped: [] });
    const loader = vi
      .spyOn(__testing.services, 'loadInstallerForTest')
      .mockResolvedValue(stub.installer);
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(null);

    const first = await runSkillSync({ projectRoot: '/tmp/proj' });
    const second = await runSkillSync({ projectRoot: '/tmp/proj' });

    expect(first.perPlatform.map((row) => row.platform)).toEqual(SYNC_PLATFORMS);
    expect(first).toMatchObject({
      applied: true,
      dryRun: false,
      projectRoot: '/tmp/proj',
      syncedCount: 8,
      failedCount: 0,
      totalInstalled: 8
    });
    expect(second.totalInstalled).toBe(8);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledWith(join(process.cwd(), 'scripts', 'install-skills.mjs'));
    expect(stub.calls).toHaveLength(16);
    expect(stub.calls[0]).toMatchObject({ ideId: 'claude-code', projectRoot: '/tmp/proj' });
    expect(stub.calls[0]).not.toHaveProperty('dryRun');
    expect(stub.calls[0]).not.toHaveProperty('reconcileJunctions');
    expect(first.perPlatform[0]).not.toHaveProperty('entries');
  });

  it('when dryRun and reconcileJunctions are true, should forward both and carry installer entries', async () => {
    // given: an installer that reports store entries
    // when: the sync runs as a dry run with junction reconciliation
    // then: both flags reach the installer and entries survive into the result
    const stub = captureInstaller({ installed: ['a'], skipped: [], entries: ENTRIES });
    vi.spyOn(__testing.services, 'loadInstallerForTest').mockResolvedValue(stub.installer);
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(null);

    const result = await runSkillSync({
      projectRoot: '/tmp/proj',
      platforms: ['claude-code'],
      dryRun: true,
      reconcileJunctions: true
    });

    expect(stub.calls[0]).toMatchObject({
      ideId: 'claude-code',
      dryRun: true,
      reconcileJunctions: true
    });
    expect(result).toMatchObject({ applied: false, dryRun: true, syncedCount: 1 });
    expect(result.perPlatform[0]?.entries).toEqual(ENTRIES);
  });
});

describe('integration — three-tier installer resolution', () => {
  it('when the peaks-cli path resolves, should load the installer from that path', async () => {
    // given: a resolver that reports a packaged installer path
    // when: the sync runs
    // then: the loader receives the resolved path and the cached installer is reused
    const stub = captureInstaller({ installed: ['s'], skipped: [] });
    const resolver = vi
      .spyOn(__testing.services, 'resolvePeaksCliInstallerPath')
      .mockReturnValue('/peaks/scripts/install-skills.mjs');
    const loader = vi
      .spyOn(__testing.services, 'loadInstallerForTest')
      .mockResolvedValue(stub.installer);

    await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['claude-code'] });
    await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['claude-code'] });

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledWith('/peaks/scripts/install-skills.mjs');
  });

  it('when the peaks-cli path fails to load, should fall back to the CWD script', async () => {
    // given: a resolver path whose loader returns null, then a CWD installer
    // when: the sync runs
    // then: the loader sees both script paths in order and the run succeeds
    const stub = captureInstaller({ installed: ['s'], skipped: [] });
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(
      '/peaks/install.js'
    );
    const loader = vi
      .spyOn(__testing.services, 'loadInstallerForTest')
      .mockImplementation(async (scriptPath: string) =>
        scriptPath === '/peaks/install.js' ? null : stub.installer
      );

    const result = await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['claude-code'] });

    expect(loader.mock.calls.map((call) => call[0])).toEqual([
      '/peaks/install.js',
      join(process.cwd(), 'scripts', 'install-skills.mjs')
    ]);
    expect(result.syncedCount).toBe(1);
    expect(result.totalInstalled).toBe(1);
  });

  it('when no installer resolves, should warn once and report a no-op skip result', async () => {
    // given: no resolver path and a loader that always returns null
    // when: the sync runs twice
    // then: one warning is logged and both runs report ok with the skip reason
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(null);
    const loader = vi.spyOn(__testing.services, 'loadInstallerForTest').mockResolvedValue(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const first = await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['claude-code'] });
    const second = await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['claude-code'] });

    expect(loader).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('peaks skill sync: install-skills.mjs not found');
    expect(first.perPlatform[0]).toMatchObject({
      platform: 'claude-code',
      ok: true,
      installed: []
    });
    expect(first.perPlatform[0]?.skipped[0]).toContain('install-skills.mjs not found');
    expect(first.syncedCount).toBe(1);
    expect(second.perPlatform[0]?.ok).toBe(true);
  });
});

describe('a11y — platform failures and invalid input', () => {
  it('when an installer throws an Error, should count the failure and keep the message', async () => {
    // given: an installer that throws for claude-code and succeeds for trae
    // when: the sync runs on both platforms
    // then: the failure is recorded with the message while the other succeeds
    const installer: InstallerFn = (options) => {
      if (options.ideId === 'claude-code') throw new Error('boom');
      return { installed: ['trae-skill'], skipped: [] };
    };
    vi.spyOn(__testing.services, 'loadInstallerForTest').mockResolvedValue(installer);
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(null);

    const result = await runSkillSync({
      projectRoot: '/tmp/proj',
      platforms: ['claude-code', 'trae']
    });

    expect(result.failedCount).toBe(1);
    expect(result.syncedCount).toBe(1);
    expect(result.totalInstalled).toBe(1);
    expect(result.perPlatform[0]).toMatchObject({
      platform: 'claude-code',
      ok: false,
      installed: [],
      skipped: [],
      error: 'boom'
    });
    expect(result.perPlatform[1]).toMatchObject({ platform: 'trae', ok: true });
    expect(typeof result.perPlatform[0]?.durationMs).toBe('number');
  });

  it('when an installer throws a non-Error value, should stringify it into the error field', async () => {
    // given: an installer that throws a plain string
    // when: the sync runs
    // then: the error field carries that string
    const installer: InstallerFn = () => {
      throw 'plain-text';
    };
    vi.spyOn(__testing.services, 'loadInstallerForTest').mockResolvedValue(installer);
    vi.spyOn(__testing.services, 'resolvePeaksCliInstallerPath').mockReturnValue(null);

    const result = await runSkillSync({ projectRoot: '/tmp/proj', platforms: ['trae'] });

    expect(result.perPlatform[0]).toMatchObject({ ok: false, error: 'plain-text' });
  });

  it('when an unknown platform is requested, should throw a message that lists the valid platforms', async () => {
    // given: a bogus platform id
    // when: the sync is called with it
    // then: it rejects before loading any installer
    const loader = vi.spyOn(__testing.services, 'loadInstallerForTest');
    await expect(
      runSkillSync({ projectRoot: '/tmp/proj', platforms: ['bogus' as IdeId] })
    ).rejects.toThrow(/unknown platform "bogus"/);
    expect(loader).not.toHaveBeenCalled();

    expect(() => assertValidPlatform('claude-code')).not.toThrow();
    expect(() => assertValidPlatform('bogus')).toThrow(/Valid platforms: claude-code, trae/);
  });
});
