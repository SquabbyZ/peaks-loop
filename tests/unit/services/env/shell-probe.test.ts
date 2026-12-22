// tests/unit/services/env/shell-probe.test.ts
//
// Coverage for probeShell: non-Windows passthrough, pinned Git Bash env,
// default Windows install candidates, `where bash` PATH fallback, explicit
// unavailable report and the fs/path/runner test seams.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  probeShell,
  type ShellProbeOptions,
  type ShellProbeReport,
  type ShellProbeRunner
} from '../../../../src/services/env/shell-probe.js';

declareDimensions('tests/unit/services/env/shell-probe.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const PINNED = 'D:\\custom\\bash.exe';
const DEFAULT_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  'C:\\nvm4w\\nodejs\\git-bash.exe',
  'C:\\Program Files\\Git\\usr\\bin\\bash.exe'
];
const DIRS: string[] = [];

afterEach(() => {
  for (const dir of DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface RunCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
}

function captureRunner(result: { stdout: string } | null): {
  runner: ShellProbeRunner;
  calls: RunCall[];
} {
  const calls: RunCall[] = [];
  return {
    calls,
    runner: {
      run: (command, args, opts) => {
        calls.push({ command, args, timeoutMs: opts.timeoutMs });
        return Promise.resolve(result);
      }
    }
  };
}

const failingRunner: ShellProbeRunner = {
  run: () => Promise.reject(new Error('runner should not be called'))
};

function probe(overrides: Partial<ShellProbeOptions>): Promise<ShellProbeReport> {
  return probeShell({
    platform: 'win32',
    env: {},
    probeFile: () => false,
    runner: captureRunner(null).runner,
    ...overrides
  });
}

describe('(behavior) platform passthrough and Git Bash lookup', () => {
  it('when the platform is not Windows, should pass through without probing', async () => {
    // given: a POSIX platform and a clock that advances 42ms
    // when: probeShell runs with a platform override and throwing seams
    // then: the passthrough report is returned and no seam was touched
    const times = [1000, 1042];
    const now = (): number => times.shift() ?? 0;
    let probed = false;
    const result = await probeShell({
      platform: 'linux',
      now,
      probeFile: () => {
        probed = true;
        return false;
      },
      runner: failingRunner
    });
    expect(result).toEqual({
      available: true,
      shell: 'bash',
      path: '/bin/bash',
      reason: 'non-windows passthrough',
      elapsedMs: 42,
      platform: 'linux'
    });
    expect(probed).toBe(false);

    const darwin = await probeShell({ platform: 'darwin' });
    expect(darwin).toMatchObject({
      available: true,
      shell: 'bash',
      path: '/bin/bash',
      reason: 'non-windows passthrough',
      platform: 'darwin'
    });
    expect(darwin.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('when the platform option is omitted, should default to the host platform', async () => {
    // given: no platform override and a pinned path present through the seam
    // when: the report is inspected
    // then: it reflects this host's platform and resolves bash
    const report = await probeShell({
      env: { PEAKS_GIT_BASH: PINNED },
      probeFile: (path) => path === PINNED,
      runner: failingRunner
    });
    expect(report.platform).toBe(process.platform);
    expect(report.available).toBe(true);
    expect(report.shell).toBe('bash');
    if (process.platform === 'win32') {
      expect(report.path).toBe(PINNED);
    } else {
      expect(report.path).toBe('/bin/bash');
    }
  });

  it('when PEAKS_GIT_BASH points at an existing path, should use that pinned path', async () => {
    // given: a pinned env path accepted by the file seam and a 7ms clock
    // when: probeShell runs on Windows
    // then: the pinned path is returned and the PATH lookup is skipped
    const times = [10, 17];
    const probed: string[] = [];
    let runnerCalled = false;
    const report = await probeShell({
      platform: 'win32',
      env: { PEAKS_GIT_BASH: PINNED },
      probeFile: (path) => {
        probed.push(path);
        return true;
      },
      runner: {
        run: () => {
          runnerCalled = true;
          return Promise.resolve(null);
        }
      },
      now: () => times.shift() ?? 0
    });
    expect(report).toEqual({
      available: true,
      shell: 'bash',
      path: PINNED,
      reason: 'Git Bash located at pinned or default path',
      elapsedMs: 7,
      platform: 'win32'
    });
    expect(probed).toEqual([PINNED]);
    expect(runnerCalled).toBe(false);
  });

  it('when no path is pinned, should probe the default Git for Windows candidates in order', async () => {
    // given: only the third default candidate exists
    // when: probeShell runs on Windows with an empty env
    // then: candidates are probed in order until the existing one is found
    const probed: string[] = [];
    const target = DEFAULT_CANDIDATES[2] ?? '';
    const report = await probe({
      probeFile: (path) => {
        probed.push(path);
        return path === target;
      }
    });
    expect(report.available).toBe(true);
    expect(report.shell).toBe('bash');
    expect(report.path).toBe(target);
    expect(report.reason).toBe('Git Bash located at pinned or default path');
    expect(probed).toEqual(DEFAULT_CANDIDATES.slice(0, 3));
  });

  it('when the pinned path is absent, should fall back to where bash and keep the first line', async () => {
    // given: a pinned path that does not exist and where output with blank lines
    // when: probeShell runs on Windows
    // then: only the pinned path was probed and where's path is returned
    const capture = captureRunner({ stdout: '\r\n  \r\nD:\\Git\\bin\\bash.exe  \r\n' });
    const probed: string[] = [];
    const report = await probeShell({
      platform: 'win32',
      env: { PEAKS_GIT_BASH: PINNED },
      probeFile: (path) => {
        probed.push(path);
        return false;
      },
      runner: capture.runner
    });
    expect(probed).toEqual([PINNED]);
    expect(capture.calls).toEqual([{ command: 'where', args: ['bash'], timeoutMs: 3000 }]);
    expect(report).toMatchObject({
      available: true,
      shell: 'bash',
      path: 'D:\\Git\\bin\\bash.exe',
      reason: 'bash located via `where bash` (PATH lookup)',
      platform: 'win32'
    });
  });

  it('when where returns null, whitespace, or throws, should report bash unavailable', async () => {
    // given: three failing runner behaviors and no Git Bash candidate
    // when: probeShell runs on Windows
    // then: every failure yields the explicit unavailable report
    const runners: ShellProbeRunner[] = [
      captureRunner(null).runner,
      captureRunner({ stdout: '  \n\t ' }).runner,
      {
        run: async () => {
          throw new Error('spawn failed');
        }
      }
    ];
    for (const runner of runners) {
      const report = await probe({
        runner,
        probeFile: () => false
      });
      expect(report.available).toBe(false);
      expect(report.shell).toBe('unknown');
      expect(report.path).toBeNull();
      expect(report.platform).toBe('win32');
      expect(report.reason).toContain('No bash found on this Windows host');
      expect(report.elapsedMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('when env and timeout are omitted, should use process.env and the 3000ms default', async () => {
    // given: a capturing runner returning null and no env or timeout override
    // when: probeShell runs on simulated Windows
    // then: the runner received the default timeout and the report is unavailable
    const capture = captureRunner(null);
    const report = await probeShell({
      platform: 'win32',
      probeFile: () => false,
      runner: capture.runner
    });
    expect(capture.calls[0]?.timeoutMs).toBe(3000);
    expect(report.available).toBe(false);
    expect(report.shell).toBe('unknown');
  });
});

describe('(integration) default fs probe and default runner', () => {
  it('when no probeFile seam is injected, should check the real filesystem for the pinned path', async () => {
    // given: a real temporary file acting as the pinned bash binary
    // when: probeShell runs with only the pinned env and no probeFile seam
    // then: the real existsSync probe rejects the missing path and falls to where
    const dir = mkdtempSync(join(tmpdir(), 'peaks-shell-probe-'));
    DIRS.push(dir);
    const realFile = join(dir, 'bash.exe');
    writeFileSync(realFile, '', 'utf8');
    const found = await probeShell({
      platform: 'win32',
      env: { PEAKS_GIT_BASH: realFile },
      runner: failingRunner
    });
    expect(found).toMatchObject({
      available: true,
      shell: 'bash',
      path: realFile,
      reason: 'Git Bash located at pinned or default path'
    });

    const missingCapture = captureRunner(null);
    const missing = await probeShell({
      platform: 'win32',
      env: { PEAKS_GIT_BASH: join(dir, 'absent.exe') },
      runner: missingCapture.runner
    });
    expect(missing.available).toBe(false);
    expect(missingCapture.calls).toHaveLength(1);
  });

  it('when no runner seam is injected, should run the default runner and still return a report', async () => {
    // given: a simulated Windows host with no candidate files and the real runner
    // when: probeShell runs the default spawn-based runner
    // then: the report is well-formed whatever the host's `where` yields
    const report = await probeShell({
      platform: 'win32',
      env: {},
      probeFile: () => false
    });
    expect(report.platform).toBe('win32');
    expect(typeof report.reason).toBe('string');
    expect(report.reason.length).toBeGreaterThan(0);
    expect(report.elapsedMs).toBeGreaterThanOrEqual(0);
    if (report.available) {
      expect(report.shell).toBe('bash');
      expect(typeof report.path).toBe('string');
      expect(String(report.path).length).toBeGreaterThan(0);
    } else {
      expect(report.shell).toBe('unknown');
      expect(report.path).toBeNull();
    }
  });

  it('when probeShell is called with no options at all, should return a report for this host', async () => {
    // given: no options object at all
    // when: probeShell runs
    // then: it carries the real platform and a consistent outcome
    const report = await probeShell();
    expect(report.platform).toBe(process.platform);
    expect(report.reason.length).toBeGreaterThan(0);
    expect(typeof report.available).toBe('boolean');
    expect(report.shell).toMatch(/^(bash|unknown)$/);
  });
});

describe('(render) report shape', () => {
  it('when a report is serialized, should round-trip every documented field', async () => {
    // given: a passthrough report
    // when: serialized and parsed back
    // then: all six fields survive with their expected types
    const report = await probeShell({ platform: 'linux' });
    const parsed = JSON.parse(JSON.stringify(report)) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      'available',
      'elapsedMs',
      'path',
      'platform',
      'reason',
      'shell'
    ]);
    expect(parsed).toEqual(report);
  });
});

describe('(a11y) unavailable guidance', () => {
  it('when bash is unavailable, should tell the operator how to install or pin it', async () => {
    // given: a Windows host with no pinned file, no default candidate and no PATH hit
    // when: the unavailable report is constructed
    // then: the reason names Git for Windows, the env var and the no-PowerShell rule
    const report = await probe({
      probeFile: () => false,
      runner: captureRunner(null).runner
    });
    expect(report.available).toBe(false);
    expect(report.reason).toContain('Git for Windows');
    expect(report.reason).toContain('https://git-scm.com/download/win');
    expect(report.reason).toContain('PEAKS_GIT_BASH');
    expect(report.reason).toContain('PowerShell is NOT a silent fallback');
  });
});
