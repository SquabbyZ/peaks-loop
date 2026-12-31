// tests/unit/cli/exec-fast-path-lifecycle.test.ts
//
// Daemon lifecycle through the real CLI: lazy start + reuse, subagent sharing
// and session isolation, concurrent first-call race, idle exit, and one
// exec-run event per run.
// Dimensions covered: integration.
// Omitted: behavior/render/a11y — those dimensions are covered by
// exec-fast-path.test.ts (parity) and exec-fast-argv.test.ts (parser).

import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  cleanupFastPathRoots,
  isAlive,
  makeProject,
  metaPath,
  readEvents,
  readMeta,
  runCli,
  setSession,
  setupManifests,
  waitUntil
} from './_exec-fast-path-fixtures.js';

declareDimensions(
  'tests/unit/cli/exec-fast-path-lifecycle.test.ts',
  ['integration'],
  [
    { dim: 'behavior', reason: 'client outcome behavior is covered by exec-fast-path.test.ts' },
    { dim: 'render', reason: 'envelope parity is covered by exec-fast-path.test.ts' },
    { dim: 'a11y', reason: 'message/exit contracts are covered by exec-fast-path.test.ts' }
  ]
);

afterEach(async () => {
  await cleanupFastPathRoots();
});

function passArgs(root: string): string[] {
  return ['exec', '--manifest', 'pass.json', '--runner', 'node', '--json', '--project', root];
}

describe('(integration) daemon lifecycle through the CLI', () => {
  it('when two calls share a session, should start one daemon and reuse it', async () => {
    // given: a fresh project session and a passing manifest
    // when: the CLI runs twice
    // then: the second call reuses the same daemon pid and is faster
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'lazy-session');
    const args = passArgs(project.root);
    const cold = await runCli(args, { cwd: project.root });
    const meta = readMeta(project.root, 'lazy-session');
    expect(cold.exitCode).toBe(0);
    expect(meta).not.toBeNull();
    const firstPid = meta?.['pid'];
    expect(typeof firstPid).toBe('number');
    const warm = await runCli(args, { cwd: project.root });
    expect(warm.exitCode).toBe(0);
    expect(readMeta(project.root, 'lazy-session')?.['pid']).toBe(firstPid);
    expect(warm.ms).toBeLessThan(cold.ms);
  }, 60000);

  it('when a subagent resolves the same session, should reach the same daemon; another session gets its own', async () => {
    // given: one session and a second session in the same project
    // when: a second process runs with the same session, then with another session
    // then: the same-session call reuses the pid and the other session has a new pid
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'shared-session');
    const args = passArgs(project.root);
    expect((await runCli(args, { cwd: project.root })).exitCode).toBe(0);
    const firstPid = readMeta(project.root, 'shared-session')?.['pid'];
    const subagent = await runCli(args, {
      cwd: project.root,
      env: { PEAKS_CALLER_ID: 'subagent-caller' }
    });
    expect(subagent.exitCode).toBe(0);
    expect(readMeta(project.root, 'shared-session')?.['pid']).toBe(firstPid);
    setSession(project.root, 'other-session');
    expect((await runCli(args, { cwd: project.root })).exitCode).toBe(0);
    const otherPid = readMeta(project.root, 'other-session')?.['pid'];
    expect(typeof otherPid).toBe('number');
    expect(otherPid).not.toBe(firstPid);
  }, 60000);

  it('when several first calls race in one session, should elect one daemon and succeed', async () => {
    // given: a fresh session and four concurrent CLI invocations
    // when: they all start at once
    // then: all exit 0 with distinct runs and one live daemon pid is recorded
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'race-session');
    const args = passArgs(project.root);
    const results = await Promise.all([
      runCli(args, { cwd: project.root }),
      runCli(args, { cwd: project.root }),
      runCli(args, { cwd: project.root }),
      runCli(args, { cwd: project.root })
    ]);
    for (const result of results) expect(result.exitCode).toBe(0);
    const pid = readMeta(project.root, 'race-session')?.['pid'];
    expect(typeof pid).toBe('number');
    expect(isAlive(pid as number)).toBe(true);
    const runIds = results.map((result) => {
      const envelope = JSON.parse(result.stdout) as { data: { report: { runId: string } } };
      return envelope.data.report.runId;
    });
    expect(new Set(runIds).size).toBe(4);
  }, 120000);

  it('when the idle timeout elapses, should exit and remove socket and metadata', async () => {
    // given: a CLI run with a short idle timeout
    // when: the daemon is left idle
    // then: the process dies and the metadata and socket disappear
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'idle-session');
    const result = await runCli(passArgs(project.root), {
      cwd: project.root,
      env: { PEAKS_EXEC_DAEMON_IDLE_MS: '250' }
    });
    expect(result.exitCode).toBe(0);
    const meta = readMeta(project.root, 'idle-session');
    const pid = meta?.['pid'] as number;
    const socketPath = meta?.['socketPath'] as string;
    expect(isAlive(pid)).toBe(true);
    const gone = await waitUntil(
      () => !isAlive(pid) && !existsSync(metaPath(project.root, 'idle-session'))
    );
    expect(gone).toBe(true);
    expect(existsSync(socketPath)).toBe(false);
  }, 60000);

  it('when a run completes through the daemon, should append exactly one exec-run event', async () => {
    // given: a fresh session and a passing manifest
    // when: the CLI runs one task
    // then: the session metrics JSONL holds exactly one exec-run event
    const project = makeProject();
    setupManifests(project.root);
    setSession(project.root, 'observability-session');
    const result = await runCli(passArgs(project.root), { cwd: project.root });
    expect(result.exitCode).toBe(0);
    const events = readEvents(project.root, 'observability-session');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      category: 'exec-run',
      sessionId: 'observability-session',
      detail: { runner: 'node', total: 1, passed: 1, failed: 0 }
    });
  }, 60000);
});
