// tests/unit/services/quality/chrome-probe.test.ts
//
// The Chrome probe's macOS arm: the packaged app bundles are checked after
// CHROME_PATH and before the PATH commands, the Windows/POSIX arms stay, and a
// missing app is the same named failure. The doctor's Lighthouse row separates a
// missing lighthouse package from a missing Chrome.
//
// Dimensions covered:
//   - behavior:    version resolution, precedence and the not-found failure
//   - render:      the doctor remediation line for each missing surface

import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { macosChromeCandidates, systemChromeExecutable } from '~/src/shared/chrome-bundles.js';
import { runToolDoctor } from '~/src/services/quality/quality-tool-doctor.js';
import { QUALITY_TOOL_DEFINITIONS } from '~/src/services/quality/quality-tool-registry.js';
import { probeChromeVersion } from '~/src/services/quality/quality-tool-probe.js';
import type {
  ToolProbeDependencies,
  ToolProbeResult
} from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/chrome-probe.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the probe boundary is mocked; the real spawn path is covered by the load suite'
    },
    { dim: 'a11y', reason: 'no UI surface is rendered by a probe or a doctor row' }
  ]
);

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  spawnSync: vi.fn(),
  homedir: vi.fn()
}));

vi.mock('node:fs', () => ({ existsSync: mocks.existsSync, readFileSync: mocks.readFileSync }));
vi.mock('node:child_process', () => ({ spawnSync: mocks.spawnSync }));
vi.mock('node:os', () => ({ homedir: mocks.homedir }));

const HOME = '/Users/tester';
const SYSTEM_CHROME = join(
  '/Applications',
  'Google Chrome.app',
  'Contents',
  'MacOS',
  'Google Chrome'
);
const USER_CHROMIUM = join(HOME, 'Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');

function versionOutput(version: string): {
  status: number;
  stdout: string;
  stderr: string;
} {
  return { status: 0, stdout: `Google Chrome ${version}`, stderr: '' };
}

const SPAWN_FAILED = { error: new Error('spawn ENOENT'), status: null, stdout: '', stderr: '' };

function ok(version: string): ToolProbeResult {
  return { ok: true, version };
}

function blocked(reason: string): ToolProbeResult {
  return { ok: false, reason };
}

const PINNED: Readonly<Record<string, string>> = Object.fromEntries(
  QUALITY_TOOL_DEFINITIONS.filter(
    (tool) => tool.packageName !== undefined && tool.installVersion !== undefined
  ).map((tool) => [tool.packageName ?? '', tool.installVersion ?? ''])
);

function probes(overrides: Partial<ToolProbeDependencies> = {}): ToolProbeDependencies {
  return {
    packageVersion: (name) => ok(PINNED[name] ?? '1.0.0'),
    commandVersion: () => ok('1.0.0'),
    chromeVersion: () => ok('120.0.0'),
    now: () => '2026-12-14T00:00:00.000Z',
    ...overrides
  };
}

beforeEach(() => {
  mocks.existsSync.mockReset();
  mocks.readFileSync.mockReset();
  mocks.spawnSync.mockReset();
  mocks.homedir.mockReset();
  mocks.homedir.mockReturnValue(HOME);
  delete process.env['CHROME_PATH'];
});

afterEach(() => {
  delete process.env['CHROME_PATH'];
  vi.clearAllMocks();
});

describe('(behavior) the Chrome probe finds the macOS app bundles', () => {
  it('when macOS Chrome is installed in /Applications, should read its version', () => {
    // given: darwin and the system Chrome app present
    // when: the Chrome probe runs
    // then: it executes the app binary and returns the parsed version
    mocks.existsSync.mockImplementation((path: string) => path === SYSTEM_CHROME);
    mocks.spawnSync.mockReturnValue(versionOutput('120.0.6099'));
    const result = probeChromeVersion('darwin');
    expect(result).toEqual({ ok: true, version: '120.0.6099' });
    expect(mocks.spawnSync.mock.calls[0]?.[0]).toBe(SYSTEM_CHROME);
  });

  it('when Chrome lives in the user Applications folder, should find that bundle too', () => {
    // given: darwin and only the per-user Chromium bundle present
    // when: the Chrome probe runs
    // then: the user app path is executed
    mocks.existsSync.mockImplementation((path: string) => path === USER_CHROMIUM);
    mocks.spawnSync.mockReturnValue(versionOutput('121.0.0'));
    const result = probeChromeVersion('darwin');
    expect(result).toEqual({ ok: true, version: '121.0.0' });
    expect(mocks.spawnSync.mock.calls[0]?.[0]).toBe(USER_CHROMIUM);
    expect(macosChromeCandidates(HOME)).toContain(USER_CHROMIUM);
  });

  it('when CHROME_PATH is set, should prefer it over every app bundle', () => {
    // given: CHROME_PATH and the system app both present
    // when: the Chrome probe runs
    // then: the explicit path is executed first
    process.env['CHROME_PATH'] = '/opt/chrome';
    mocks.existsSync.mockImplementation(
      (path: string) => path === '/opt/chrome' || path === SYSTEM_CHROME
    );
    mocks.spawnSync.mockReturnValue(versionOutput('119.0.0'));
    const result = probeChromeVersion('darwin');
    expect(result).toEqual({ ok: true, version: '119.0.0' });
    expect(mocks.spawnSync.mock.calls[0]?.[0]).toBe('/opt/chrome');
  });

  it('when no app bundle exists, should fall back to the PATH commands', () => {
    // given: no app bundle and a google-chrome on PATH
    // when: the Chrome probe runs
    // then: the PATH command answers instead of a false failure
    mocks.existsSync.mockReturnValue(false);
    mocks.spawnSync.mockImplementation((binary: string) =>
      binary === 'google-chrome' ? versionOutput('122.0.0') : SPAWN_FAILED
    );
    expect(probeChromeVersion('darwin')).toEqual({ ok: true, version: '122.0.0' });
  });

  it('when the first existing app fails to report a version, should try the next bundle', () => {
    // given: the system Chrome and Chromium bundles both exist
    // when: the first fails to report a version and the second answers
    // then: the second bundle's version is returned instead of a failure
    const systemChromium = join('/Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
    mocks.existsSync.mockImplementation(
      (path: string) => path === SYSTEM_CHROME || path === systemChromium
    );
    mocks.spawnSync.mockImplementation((binary: string) =>
      binary === SYSTEM_CHROME ? SPAWN_FAILED : versionOutput('123.0.0')
    );
    expect(probeChromeVersion('darwin')).toEqual({ ok: true, version: '123.0.0' });
  });

  it('when no Chrome exists at all, should return the named not-found failure', () => {
    // given: no CHROME_PATH, no app bundle and no PATH command
    // when: the Chrome probe runs
    // then: it is a failure naming Chrome and CHROME_PATH, never a false success
    mocks.existsSync.mockReturnValue(false);
    mocks.spawnSync.mockReturnValue(SPAWN_FAILED);
    const result = probeChromeVersion('darwin');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('Chrome/Chromium not found');
    expect(result.ok ? '' : result.reason).toContain('CHROME_PATH');
  });

  it('when systemChromeExecutable probes, should prefer CHROME_PATH, then platform Chrome, else null', () => {
    // given: CHROME_PATH, macOS app bundle, and absent-Chrome states
    // when: systemChromeExecutable runs
    // then: CHROME_PATH wins when present, else the platform candidate, else null
    process.env['CHROME_PATH'] = '/custom/chrome';
    mocks.existsSync.mockImplementation(
      (path: string) => path === '/custom/chrome' || path === SYSTEM_CHROME
    );
    expect(systemChromeExecutable('darwin')).toBe('/custom/chrome');
    delete process.env['CHROME_PATH'];
    expect(systemChromeExecutable('darwin')).toBe(SYSTEM_CHROME);
    mocks.existsSync.mockReturnValue(false);
    expect(systemChromeExecutable('darwin')).toBeNull();
  });
});

describe('(render) the Lighthouse row separates the package from the browser', () => {
  it('when only Chrome is missing, should print the Chrome remediation', () => {
    // given: the lighthouse package at its pin and no Chrome
    // when: the doctor runs
    // then: the row says Chrome was not found and names CHROME_PATH
    const report = runToolDoctor({
      dependencies: probes({ chromeVersion: () => blocked('Chrome/Chromium not found') })
    });
    const row = report.rows.find((candidate) => candidate.id === 'lighthouse');
    expect(row?.status).toBe('blocked');
    expect(row?.remediation).toContain('Chrome/Chromium was not found');
    expect(row?.remediation).toContain('CHROME_PATH');
  });

  it('when Chrome is missing on macOS, should name the app folders in the remediation', () => {
    // given: a darwin host with the lighthouse package present and no Chrome
    // when: the doctor runs with that platform
    // then: the remediation names the app folders and CHROME_PATH
    const report = runToolDoctor({
      dependencies: probes({ chromeVersion: () => blocked('Chrome/Chromium not found') }),
      currentPlatform: 'darwin'
    });
    const row = report.rows.find((candidate) => candidate.id === 'lighthouse');
    expect(row?.remediation).toContain('/Applications');
    expect(row?.remediation).toContain('CHROME_PATH');
  });

  it('when the lighthouse package differs from the pin, should say so instead of missing', () => {
    // given: lighthouse 13.9.0 installed against the pinned 13.8.0
    // when: the doctor runs
    // then: the remediation names the pin mismatch, never a missing package
    const report = runToolDoctor({
      dependencies: probes({
        packageVersion: (name) =>
          name === 'lighthouse' ? ok('13.9.0') : ok(PINNED[name] ?? '1.0.0')
      })
    });
    const row = report.rows.find((candidate) => candidate.id === 'lighthouse');
    expect(row?.remediation).toContain('not at the pinned version');
    expect(row?.remediation).toContain('13.9.0');
    expect(row?.remediation).toContain('13.8.0');
    expect(row?.remediation).not.toContain('Lighthouse is missing');
  });

  it('when the lighthouse package is missing, should print the install remediation', () => {
    // given: no lighthouse package and no Chrome
    // when: the doctor runs
    // then: the row asks for the package install, not for Chrome
    const report = runToolDoctor({
      dependencies: probes({
        packageVersion: (name) =>
          name === 'lighthouse' ? blocked('not installed') : ok(PINNED[name] ?? '1.0.0'),
        chromeVersion: () => blocked('Chrome/Chromium not found')
      })
    });
    const row = report.rows.find((candidate) => candidate.id === 'lighthouse');
    expect(row?.remediation).toContain('Lighthouse is missing');
    expect(row?.remediation).toContain('pnpm add');
    expect(row?.remediation).not.toContain('was not found');
  });
});
