// tests/unit/cli/exec-fast-path.test.ts
//
// Thin fast-path client CLI contract: byte parity between the daemon path and
// the in-process command (real runs, manifest errors, Commander fallbacks) and
// the unavailable-daemon fallback. Lifecycle integration lives in
// exec-fast-path-lifecycle.test.ts; argparse strictness in exec-fast-argv.test.ts.
// Dimensions covered: render, behavior, a11y.
// Omitted: integration (covered by exec-fast-path-lifecycle.test.ts).

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  NO_DAEMON_ENTRY,
  cleanupFastPathRoots,
  makeProject,
  normalize,
  readMeta,
  runCli,
  setSession,
  setupManifests
} from './_exec-fast-path-fixtures.js';

declareDimensions(
  'tests/unit/cli/exec-fast-path.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'lifecycle integration is covered by exec-fast-path-lifecycle.test.ts'
    }
  ]
);

afterEach(async () => {
  await cleanupFastPathRoots();
});

describe('(render) parity between the daemon path and the in-process command', () => {
  it('when real runs and manifest errors are invoked, should match stdout, stderr and exit', async () => {
    // given: one project root and two session ids (daemon vs forced in-process)
    // when: pass, fail, timeout, invalid and missing manifests run through both
    // then: exit code, stderr and normalized stdout agree byte for byte
    const project = makeProject();
    setupManifests(project.root);
    const argsList: string[][] = [
      ['exec', '--manifest', 'pass.json', '--runner', 'node', '--json'],
      ['exec', '--manifest', 'fail.json', '--runner', 'node', '--json'],
      ['exec', '--manifest', 'timeout.json', '--runner', 'node', '--json'],
      ['exec', '--manifest', 'invalid.json', '--runner', 'node', '--json'],
      ['exec', '--manifest', 'missing.json', '--runner', 'node', '--json'],
      ['exec', '--manifest', 'pass.json', '--runner', 'node']
    ];
    for (const args of argsList) {
      setSession(project.root, 'fast-parity');
      const fast = await runCli([...args, '--project', project.root], { cwd: project.root });
      setSession(project.root, 'direct-parity');
      const direct = await runCli([...args, '--project', project.root], {
        cwd: project.root,
        env: { PEAKS_EXEC_DAEMON_ENTRY: NO_DAEMON_ENTRY }
      });
      expect(fast.exitCode).toBe(direct.exitCode);
      expect(normalize(fast.stderr)).toBe(normalize(direct.stderr));
      expect(normalize(fast.stdout)).toBe(normalize(direct.stdout));
    }
  }, 120000);

  it('when argv falls back to Commander, should match for bad options, help and dry-run', async () => {
    // given: invocations the fast path never forwards
    // when: each runs with the daemon path available and with it forced off
    // then: output and exit code agree (fallback covers the contract)
    const project = makeProject();
    setupManifests(project.root);
    const argsList: string[][] = [
      ['exec', '--manifest', 'pass.json', '--bogus', '--json'],
      ['exec', '--manifest', 'pass.json', '--jobs', '0', '--json'],
      ['exec', '--manifest', 'pass.json', '--runner', 'python', '--json'],
      ['exec', '--help'],
      ['exec', '--manifest', 'pass.json', '--dry-run', '--json'],
      ['exec', '--manifest', 'pass.json', '--runner', 'node', '--dry-run']
    ];
    for (const args of argsList) {
      setSession(project.root, 'fast-fallback');
      const fast = await runCli([...args, '--project', project.root], { cwd: project.root });
      setSession(project.root, 'direct-fallback');
      const direct = await runCli([...args, '--project', project.root], {
        cwd: project.root,
        env: { PEAKS_EXEC_DAEMON_ENTRY: NO_DAEMON_ENTRY }
      });
      expect(fast.exitCode).toBe(direct.exitCode);
      expect(normalize(fast.stderr)).toBe(normalize(direct.stderr));
      expect(normalize(fast.stdout)).toBe(normalize(direct.stdout));
    }
  }, 120000);
});

describe('(behavior) envelope normalization is path-separator aware', () => {
  it('when Windows-escaped JSON outputs differ only by session id, should normalize to the same text', () => {
    // given: two Windows JSON stdout envelopes and two stderr lines differing only by session id
    // when: each pair passes through normalize
    // then: both pairs collapse to identical text with the session segment masked
    const stdout = (session: string): string =>
      JSON.stringify({
        ok: true,
        outDir: `C:\\Users\\RUNNER~1\\Temp\\.peaks\\_runtime\\${session}\\exec\\exec-20261231010101-abcdef`,
        planPath: `C:\\Users\\RUNNER~1\\Temp\\.peaks\\_runtime\\${session}\\exec\\exec-20261231010101-abcdef\\plan.json`,
        summaryPath: `C:\\Users\\RUNNER~1\\Temp\\.peaks\\_runtime\\${session}\\exec\\exec-20261231010101-abcdef\\summary.json`,
        stderrPath: `C:\\Users\\RUNNER~1\\Temp\\.peaks\\_runtime\\${session}\\exec\\exec-20261231010101-abcdef\\stderr.log`,
        startedAt: '2026-12-31T01:01:01.000Z',
        finishedAt: '2026-12-31T01:01:02.000Z',
        durationMs: 1000,
        errorId: 'err-1'
      });
    const stderr = (session: string): string =>
      `error: ENOENT C:\\Users\\RUNNER~1\\Temp\\.peaks\\_runtime\\${session}\\exec\\exec-20261231010101-abcdef\\plan.json`;

    const fastStdout = normalize(stdout('fast-parity'));
    expect(fastStdout).toBe(normalize(stdout('direct-parity')));
    expect(fastStdout).toContain('_runtime/SESSION/exec/RUNID');
    expect(fastStdout).not.toContain('parity');
    expect(normalize(stderr('fast-parity'))).toBe(normalize(stderr('direct-parity')));
  });
});

describe('(a11y) fallback when the daemon is unavailable', () => {
  it('when the daemon entry is unavailable, should fall back to the in-process command', async () => {
    // given: a daemon entry path that does not exist
    // when: the CLI runs a passing manifest
    // then: it still exits 0 with ok=true and writes no daemon metadata
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'fallback-session');
    const result = await runCli(
      ['exec', '--manifest', 'pass.json', '--runner', 'node', '--json', '--project', project.root],
      { cwd: project.root, env: { PEAKS_EXEC_DAEMON_ENTRY: NO_DAEMON_ENTRY } }
    );
    expect(result.exitCode).toBe(0);
    expect((JSON.parse(result.stdout) as { ok: boolean }).ok).toBe(true);
    expect(readMeta(project.root, 'fallback-session')).toBeNull();
  }, 60000);
});
