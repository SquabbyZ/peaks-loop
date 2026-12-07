// tests/unit/services/web/web-login-profile.test.ts
//
// S4: the persistent login profile — the headed login RUN (tech-doc §9 file 9;
// design §2/§5/§10.2, decision C1).
//
// No headed window is opened and no real Playwright is touched: the module
// boundary that resolves Playwright is replaced with a fake chromium, so the
// ASSERTED subject is the runner's own behaviour — the guard, the disconnect
// signal, the capture, and every observable failure.
//
// The fake chromium, the redirected HOME and the CLI helpers live in
// `_login-harness.ts`, split out when the S4 repair round pushed this file past
// the 800-line scan limit. The name guard has its own file
// (`web-login-profile-guard.test.ts`), on the same precedent.
//
// Dimensions covered:
//   - render:      the JSON envelope, the human-mode failure line
//   - behavior:    the guard's verdicts, the disconnect signal, each failure code
//   - integration: the fake chromium boundary and the real login path
//   - a11y:        exit code, the stderr instruction, and that no cookie VALUE is printed

import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions('tests/unit/services/web/web-login-profile.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

import { runHeadedLogin } from '../../../../src/services/web/web-login-profile.js';
import { SECRET_COOKIE_VALUE } from './_login-fake.js';
import { asEnvelope, pw, runWeb, statePathFor } from './_login-harness.js';

/**
 * `vi.mock` is file-scoped, so the calls stay here; their BODIES come from
 * `_login-fake.js`, which imports nothing mocked (see its header — the factories
 * `await import()` it, and a factory that awaited a module needing this same
 * mock would deadlock). The per-test hooks and the CLI helpers are in
 * `_login-harness.js`, imported statically above.
 */
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const { fsMock } = await import('./_login-fake.js');
  return fsMock(actual);
});

vi.mock('../../../../src/services/web/playwright-loader.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/web/playwright-loader.js')>();
  const { loaderMock } = await import('./_login-fake.js');
  return loaderMock(actual);
});

describe('render — the login envelope', () => {
  it('when the user closes the window, should emit one ok envelope carrying the profile and counts', async () => {
    // given: a user who logs in and closes the headed window
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    // then:  the envelope names the verb, the profile and the artifact
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'work', '--json']));
    expect(parsed.ok).toBe(true);
    expect(parsed.data['profile']).toBe('work');
    expect(parsed.data['storageStatePath']).toBe(statePathFor('work'));
    expect(parsed.data['cookies']).toBe(1);
    expect(parsed.data['origins']).toBe(2);
    expect(typeof parsed.data['bytes']).toBe('number');
    expect(process.exitCode).toBeFalsy();
  });

  it('when --profile differs only in case, should report the canonical name and the fold', async () => {
    // given: a user who types their profile name with a capital letter
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'Work', '--json']));
    // then:  the run succeeds under the canonical name, and the fold is said out
    //        loud rather than silently aliasing the profile
    expect(parsed.ok).toBe(true);
    expect(parsed.data['profile']).toBe('work');
    expect(parsed.data['storageStatePath']).toBe(statePathFor('work'));
    expect(parsed.warnings.join('\n')).toContain('"Work" resolved to the profile "work"');
    expect(process.exitCode).toBeFalsy();
  });

  it('when --profile is already canonical, should warn about nothing', async () => {
    // given: a name the fold leaves exactly as it was
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'work', '--json']));
    // then:  nothing is reported — the notice is for a real difference only
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings).toEqual([]);
  });

  it('when the gate is on, should emit the tier-3 envelope and open no browser', async () => {
    // given: PEAKS_WEB_DISABLED=1 — the degradation gate
    process.env['PEAKS_WEB_DISABLED'] = '1';
    // when:  login runs with a perfectly valid profile
    // then:  it degrades, and chromium.launch was never reached
    try {
      const parsed = asEnvelope(await runWeb(['login', '--profile', 'work', '--json']));
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('WEB_DISABLED');
      expect(parsed.data['tier']).toBe(3);
      // EMPTY, not a tool: no `mcp__playwright__*` tool persists a storage state,
      // so the machine-readable field must agree with `nextActions` below and not
      // send the caller to `browser_navigate` (S4 R3).
      expect(parsed.data['mcpTool']).toBe('');
      expect(parsed.nextActions.length).toBeGreaterThan(0);
      expect(pw.launches).toBe(0);
    } finally {
      delete process.env['PEAKS_WEB_DISABLED'];
    }
  });

  it('when the gate refuses login, should offer the gate itself as the recovery', async () => {
    // given: PEAKS_WEB_DISABLED=1 — no MCP tool can persist a storage state
    process.env['PEAKS_WEB_DISABLED'] = '1';
    // when:  login degrades
    try {
      const parsed = asEnvelope(await runWeb(['login', '--profile', 'work', '--json']));
      // then:  the way forward is unsetting the gate, not a tool that cannot
      //        save a login profile at all
      const actions = parsed.nextActions.join('\n');
      expect(actions).not.toContain('browser_navigate');
      expect(actions).toContain('PEAKS_WEB_DISABLED');
    } finally {
      delete process.env['PEAKS_WEB_DISABLED'];
    }
  });
});

describe('integration — the launch boundary', () => {
  it('when the headed login launches, should launch a non-persistent headed browser', async () => {
    // given: a login the user ends by closing the window (decision C1 forbids
    //        launchPersistentContext)
    pw.closeAfterMs = 10;
    // when:  the runner launches
    await runHeadedLogin({ profile: 'headed', announce: () => undefined });
    // then:  exactly one plain launch, headed, and no persistent context
    expect(pw.launches).toBe(1);
    expect(pw.launchOptions[0]?.['headless']).toBe(false);
  });
});

describe('a11y — what the human sees', () => {
  it('when the browser is open, should tell the human that closing it saves the session', async () => {
    // given: a login the user will close the window on
    pw.closeAfterMs = 10;
    // when:  login runs
    const captured = await runWeb(['login', '--profile', 'hinted', '--json']);
    // then:  the instruction the human needs is on stderr, not buried in JSON,
    //        and it does not ask for a file the protocol no longer uses
    expect(captured.stderrText()).toContain('log in there yourself');
    expect(captured.stderrText()).toContain('Close the browser window');
    expect(captured.stderrText()).toContain(statePathFor('hinted'));
  });

  it('when the profile name was folded, should instruct with the canonical name', async () => {
    // given: an upper-case --profile the guard folds to `work`
    pw.closeAfterMs = 10;
    // when:  login runs in human mode
    const captured = await runWeb(['login', '--profile', 'Work']);
    // then:  the name the human is shown, and the path they are told to look at,
    //        are the canonical ones — what they typed never diverges on screen
    expect(captured.stderrText()).toContain('profile "work"');
    expect(captured.stderrText()).toContain(statePathFor('work'));
  });

  it('when the capture is empty, should exit non-zero rather than report a saved login', async () => {
    // given: a window closed before a real login
    pw.cookies = 0;
    pw.origins = 0;
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'nologin', '--json']));
    // then:  exit 0 here WAS the success report for a login that did not happen
    //        (S4 R3) — the user-visible half of the empty-capture contract
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('WEB_LOGIN_EMPTY_SNAPSHOT');
    expect(process.exitCode).toBe(1);
    expect(existsSync(statePathFor('nologin'))).toBe(false);
  });

  it('when login is refused, should exit non-zero and offer a next action', async () => {
    // given: a profile-less invocation
    // when:  login runs in human mode
    const captured = await runWeb(['login']);
    // then:  the failure and the way forward are on stderr, and the exit code is non-zero
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('WEB_PROFILE_REQUIRED');
    expect(captured.stderrText()).toContain('Re-run');
  });

  it('when the login succeeds, should never print a stored cookie value', async () => {
    // given: a captured session whose values are secret
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    const captured = await runWeb(['login', '--profile', 'private', '--json']);
    // then:  counts are reported and the values are not
    expect(captured.text()).toContain('"cookies": 1');
    expect(captured.text()).not.toContain(SECRET_COOKIE_VALUE);
    expect(captured.stderrText()).not.toContain(SECRET_COOKIE_VALUE);
  });

  it('when a failed login also left a browser open, should print the teardown warning', async () => {
    // given: the only shape that fails AND warns — the context never opens, and
    //        the browser then refuses to close (a browser `stop` cannot reach,
    //        because `stop` is daemon-scoped)
    pw.contextFails = true;
    pw.closeFails = true;
    // when:  login runs in human mode
    const captured = await runWeb(['login', '--profile', 'leaky']);
    // then:  the warning is not discarded by the failure branch
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('did not close cleanly');
  });

  it('when a failed login carries a warning, should carry it in the JSON envelope', async () => {
    // given: the same failed-and-warned shape, read by a machine
    pw.contextFails = true;
    pw.closeFails = true;
    // when:  login runs with --json
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'leaky', '--json']));
    // then:  `fail()` hard-codes `warnings: []`, so it had to be spread back over
    //        the envelope to survive
    expect(parsed.ok).toBe(false);
    expect(parsed.warnings.join('\n')).toContain('did not close cleanly');
  });

  it('when the browser will not launch, should render WEB_LOGIN_FAILED', async () => {
    // given: a launch failure — thrown before any outcome exists
    pw.launchFails = true;
    // when:  login runs
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'nolaunch', '--json']));
    // then:  the CLI renders it with the code the runner's contract names
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('WEB_LOGIN_FAILED');
    expect(process.exitCode).toBe(1);
  });

  it('when the launch fails after a folded --profile, should still report the fold', async () => {
    // given: an upper-case name that resolves and then a launch that throws —
    //        a failure AFTER the name was resolved, which is the one path the
    //        fold used to be silent on (security S5 / code F5)
    pw.launchFails = true;
    // when:  login runs
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'Work', '--json']));
    // then:  the canonical name is reported here like everywhere else
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('WEB_LOGIN_FAILED');
    expect(parsed.warnings.join('\n')).toContain('"Work" resolved to the profile "work"');
  });

  it('when the published state cannot be read back, should carry the unreadable code', async () => {
    // given: a login whose published state file cannot be parsed
    pw.stateRaw = 'not a storage state';
    pw.closeAfterMs = 10;
    // when:  login runs with --json
    const parsed = asEnvelope(await runWeb(['login', '--profile', 'unverified', '--json']));
    // then:  the envelope is not a clean success — it names the capture unreadable
    //        — and the artifact it names really is on disk, so this code cannot
    //        be produced by a publish that simply never happened (test review F2)
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('WEB_LOGIN_STATE_UNREADABLE');
    expect(existsSync(statePathFor('unverified'))).toBe(true);
    expect(Number(parsed.data['bytes'])).toBeGreaterThan(0);
  });

  it('when the profile name is invalid, should print its code exactly once', async () => {
    // given: a name the guard refuses, read in human mode
    // when:  login runs
    const captured = await runWeb(['login', '--profile', '..']);
    // then:  the helper's own prefix is not doubled by `fail()`
    expect(captured.stderrText().split('WEB_PROFILE_NAME_INVALID').length - 1).toBe(1);
  });

  it('when the gate refuses an oversized --profile, should cap what it echoes', async () => {
    // given: the gate on and a 500-character name that never reached validation
    process.env['PEAKS_WEB_DISABLED'] = '1';
    // when:  login runs
    try {
      const parsed = asEnvelope(await runWeb(['login', '--profile', 'x'.repeat(500), '--json']));
      // then:  the refusal echoes a bounded value, not the raw flag
      const args = parsed.data['args'] as Record<string, string>;
      expect((args['profile'] ?? '').length).toBeLessThanOrEqual(65);
    } finally {
      delete process.env['PEAKS_WEB_DISABLED'];
    }
  });
});
