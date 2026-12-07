// tests/unit/cli/commands/web-lifecycle-commands-install.test.ts
//
// AC5's lifecycle half — `peaks web login` and `peaks web install` under the
// gate (slice S3, file 13) — split out of
// `web-lifecycle-commands.test.ts` (5.0.8 file-size campaign) so each half
// fits the 500 raw-line test cap. Every case is moved verbatim; the shared
// drivers live in `_web-lifecycle-helpers.ts`.
//
// Dimensions covered:
//   - behavior:    the install matrix, and the gated login refusal
//   - a11y:        the exit code and the actionable next action per outcome
//   - render:      the JSON envelope each outcome emits
//   - integration: the install seam, replaced at the module boundary
//
// The matrix gives `install` its own branch (C2): it does not degrade to MCP,
// it REFUSES — and the gate is step 1 of the ordered gate, so the refusal
// happens before the session lookup, before the cache probe and before any
// lock. The install seam is spied on rather than reached, because reaching it
// downloads ~700 MB (R2).

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/web-lifecycle-commands-install.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

import { webInstallLockPath } from '../../../../src/services/web/web-artifact-paths.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import { bindSession, envelope, runWebArgv } from './_web-lifecycle-helpers.js';

/**
 * The install seam, replaced at the module boundary: the real `installChromium`
 * spawns `npx … playwright install chromium`, which is a ~700 MB download and
 * has no business running inside a test. What is under test is whether the verb
 * reaches that seam at all under the gate, and what it does with each outcome.
 */
const installSeam = vi.hoisted(() => ({
  /** What the cache probe answers before any install ran, and after one did. */
  installedBefore: false,
  installedAfter: true,
  probes: 0,
  calls: [] as Array<Record<string, unknown>>,
  outcome: { ok: true, code: '', message: '', warnings: ['INSTALL_SIZE_WARNING_PLACEHOLDER'] }
}));

vi.mock('../../../../src/services/web/web-install-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/web/web-install-service.js')>();
  return {
    ...actual,
    // `isWebDisabled` and the constants stay REAL: the gate under test is the
    // production one, not a stub that would pass by construction.
    probeBrowserInstalled: () => {
      installSeam.probes += 1;
      return Promise.resolve({
        installed:
          installSeam.calls.length > 0 ? installSeam.installedAfter : installSeam.installedBefore,
        version: '1.63.0',
        executablePath: join(process.cwd(), 'fake-chrome')
      });
    },
    installChromium: (options: Record<string, unknown>) => {
      installSeam.calls.push(options);
      return Promise.resolve(installSeam.outcome);
    }
  };
});

import { INSTALL_SIZE_WARNING } from '../../../../src/services/web/web-install-service.js';

const ws = withTmpWorkspacePerTest('peaks-web-lifecycle-');

const closers: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
  process.exitCode = 0;
});

interface InstallEnvelope {
  readonly ok: boolean;
  readonly code?: string;
  readonly data: Record<string, unknown>;
  readonly warnings: string[];
  readonly nextActions: string[];
}

function installEnvelope(captured: { text: () => string }): InstallEnvelope {
  return JSON.parse(captured.text()) as InstallEnvelope;
}

describe('behavior — `peaks web login` under the gate', () => {
  it('when the gate refuses an upper-case --profile, should say the name was not folded', async () => {
    // given: PEAKS_WEB_DISABLED=1 and a name a live run would fold
    // when:  login degrades
    // then:  the refusal says no fold happened here instead of echoing "Work"
    //        as if it were the canonical name (S4 repair, code F5 / security S5)
    process.env['PEAKS_WEB_DISABLED'] = '1';
    // The gate is statement #1, so this needs no session binding and opens no
    // browser.
    try {
      const parsed = envelope((await runWebArgv(['login', '--profile', 'Work'])).captured);
      expect(parsed.code).toBe('WEB_DISABLED');
      expect(parsed.warnings.join('\n')).toContain('NOT folded');
      expect(parsed.warnings.join('\n')).toContain('"Work"');
    } finally {
      delete process.env['PEAKS_WEB_DISABLED'];
    }
  });
});

describe('behavior — `peaks web install`', () => {
  // The env is saved and cleared around each test rather than with the shared
  // `withEnv` helper: that helper registers its restore hook from inside the
  // test body, which does not take effect until the file's hooks run — a value
  // set in one test would still be readable by the next.
  const ENV_KEYS = ['PEAKS_WEB_DISABLED', 'PLAYWRIGHT_BROWSERS_PATH'] as const;
  /** The per-user roots the machine-global install lock is derived from. */
  const HOME_KEYS = ['HOME', 'USERPROFILE'] as const;
  const savedEnv = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of [...ENV_KEYS, ...HOME_KEYS]) {
      savedEnv.set(key, process.env[key]);
    }
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
    for (const key of HOME_KEYS) {
      process.env[key] = ws().path;
    }
    installSeam.probes = 0;
    installSeam.calls = [];
    installSeam.installedBefore = false;
    installSeam.installedAfter = true;
    installSeam.outcome = { ok: true, code: '', message: '', warnings: [INSTALL_SIZE_WARNING] };
  });

  afterEach(() => {
    for (const key of [...ENV_KEYS, ...HOME_KEYS]) {
      const previous = savedEnv.get(key);
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
    savedEnv.clear();
  });

  it('when the gate is on, should refuse without probing, locking or installing', async () => {
    // given: the flag set, an empty browser cache and a bound session
    // when:  install runs
    // then:  it refuses with the code the matrix names, and nothing was downloaded
    bindSession(ws().path);
    process.env['PEAKS_WEB_DISABLED'] = '1';
    process.env['PLAYWRIGHT_BROWSERS_PATH'] = join(ws().path, 'empty-pw-cache');
    const captured = await runWebArgv(['install']);
    const parsed = installEnvelope(captured.captured);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('WEB_DISABLED');
    expect(parsed.nextActions.length).toBeGreaterThan(0);
    expect(process.exitCode).toBe(1);
    expect(installSeam.calls).toEqual([]);
    expect(installSeam.probes).toBe(0);
    expect(existsSync(webInstallLockPath())).toBe(false);
    expect(existsSync(join(ws().path, 'empty-pw-cache'))).toBe(false);
  });

  it('when the gate is on and no session is bound, should still refuse with WEB_DISABLED', async () => {
    // given: no session.json at all — the case that exposes a late gate
    // when:  install runs
    // then:  the gate wins over NO_SESSION, and the installer is never reached
    process.env['PEAKS_WEB_DISABLED'] = '1';
    const parsed = installEnvelope((await runWebArgv(['install'])).captured);
    expect(parsed.code).toBe('WEB_DISABLED');
    expect(installSeam.calls).toEqual([]);
  });

  it(
    'when the browser is already present, should report it and install nothing',
    async () => {
      // given: a probe that finds the browser, and no --force
      // when:  install runs
      // then:  it is a no-op that says so
      bindSession(ws().path);
      installSeam.installedBefore = true;
      const parsed = installEnvelope((await runWebArgv(['install'])).captured);
      expect(parsed.ok).toBe(true);
      expect(parsed.data['installed']).toBe(true);
      expect(parsed.data['downloaded']).toBe(false);
      expect(installSeam.calls).toEqual([]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the download succeeds, should report it and warn about the size',
    async () => {
      // given: a successful install outcome
      // when:  install runs
      // then:  the envelope says it downloaded, and the size warning is carried
      bindSession(ws().path);
      const parsed = installEnvelope((await runWebArgv(['install'])).captured);
      expect(parsed.ok).toBe(true);
      expect(parsed.data['downloaded']).toBe(true);
      expect(parsed.warnings).toContain(INSTALL_SIZE_WARNING);
      expect(installSeam.calls.length).toBe(1);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when --force is given, should pass it to the installer',
    async () => {
      // given: R6's recovery flag
      // when:  install --force runs, despite the probe reporting it installed
      // then:  the installer was reached, and it was told to force
      bindSession(ws().path);
      installSeam.installedBefore = true;
      const captured = await runWebArgv(['install', '--force']);
      expect(installEnvelope(captured.captured).ok).toBe(true);
      expect(installSeam.calls).toEqual([{ force: true }]);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the installer exits 0 without landing the browser, should fail and name --force',
    async () => {
      // given: an installer that reports success, and a probe that still cannot
      //        find the browser launch() needs — a filtered CDN, a pinned npx
      //        resolving into another cache root, a partial install (R7)
      // when:  install runs
      // then:  it is a FAILURE with a way out, not `ok: true, downloaded: true,
      //        installed: false` and exit 0
      bindSession(ws().path);
      installSeam.installedAfter = false;
      const parsed = installEnvelope((await runWebArgv(['install'])).captured);
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('WEB_INSTALL_INCOMPLETE');
      expect(parsed.nextActions.join('\n')).toContain('--force');
      expect(process.exitCode).toBe(1);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the browser is already present, should still name --force as the escape',
    async () => {
      // given: the short-circuit path — the only one a user reaches when browser
      //        ops keep failing against a probe that says installed
      // when:  install runs
      // then:  the no-op success carries the recovery flag, so the loop has an exit
      bindSession(ws().path);
      installSeam.installedBefore = true;
      const parsed = installEnvelope((await runWebArgv(['install'])).captured);
      expect(parsed.ok).toBe(true);
      expect(parsed.nextActions.join('\n')).toContain('--force');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when the download fails, should degrade to tier 3 rather than throw',
    async () => {
      // given: an installer that reports a failure (R2: never an exception)
      // when:  install runs
      // then:  the envelope is the tier-3 degradation with a way forward
      bindSession(ws().path);
      installSeam.outcome = {
        ok: false,
        code: 'WEB_INSTALL_FAILED',
        message: 'exited with status 1',
        warnings: []
      };
      const parsed = installEnvelope((await runWebArgv(['install'])).captured);
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('WEB_INSTALL_FAILED');
      expect(parsed.data['tier']).toBe(3);
      expect(parsed.data['mcpTool']).toBe('mcp__playwright__browser_install');
      // The failed-download envelope must offer `--force` too: it is the only
      // recovery for a partial download (R7).
      expect(parsed.nextActions.join('\n')).toContain('--force');
      expect(existsSync(webInstallLockPath())).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
