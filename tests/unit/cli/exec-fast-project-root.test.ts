// tests/unit/cli/exec-fast-project-root.test.ts
//
// `peaks exec` fast path + daemon identity from a nested cwd: the default
// project root follows the newest outer-session cache, so a run from a sub-app
// reaches the ancestor session's daemon/session when the ancestor owns the
// active outer session, and stays on the nested session otherwise.
// Dimensions covered: integration.

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  cleanupFastPathRoots,
  isAlive,
  makeProject,
  readEvents,
  readMeta,
  runCli,
  setSession,
  waitUntil
} from './_exec-fast-path-fixtures.js';

declareDimensions(
  'tests/unit/cli/exec-fast-project-root.test.ts',
  ['integration'],
  [
    { dim: 'behavior', reason: 'root-selection rules are covered by exec-project-root.test.ts' },
    { dim: 'render', reason: 'envelope/render parity is covered by exec-fast-path.test.ts' },
    { dim: 'a11y', reason: 'error text and hints are covered by exec-project-root.test.ts' }
  ]
);

type Fixture = {
  readonly ancestor: string;
  readonly nested: string;
  readonly nestedCwd: string;
  readonly manifest: string;
};

const spawned: Array<{ readonly root: string; readonly sessionId: string }> = [];

function initNested(ancestor: string, nestedSession: string): Fixture {
  writeFileSync(join(ancestor, '.peaks', 'config.json'), '{}\n', 'utf8');
  const nested = join(ancestor, 'subapp');
  mkdirSync(join(nested, '.peaks', '_runtime'), { recursive: true });
  writeFileSync(join(nested, '.peaks', 'config.json'), '{}\n', 'utf8');
  setSession(nested, nestedSession);
  const nestedCwd = join(nested, 'src');
  mkdirSync(nestedCwd, { recursive: true });
  const manifest = join(ancestor, 'pass.json');
  writeFileSync(
    manifest,
    JSON.stringify({
      schemaVersion: 1,
      tasks: [{ id: 'pass', argv: [process.execPath, '-e', 'console.log("ok")'], timeoutMs: 10000 }]
    }),
    'utf8'
  );
  return { ancestor, nested, nestedCwd, manifest };
}

function setOuterCache(root: string, outerSessionId: string, capturedAt: string): void {
  writeFileSync(
    join(root, '.peaks', '_runtime', '.outer-session-cache.json'),
    JSON.stringify({ outerSessionId, capturedAt }),
    'utf8'
  );
}

function fastArgs(fixture: Fixture, project?: string): string[] {
  return [
    'exec',
    '--manifest',
    fixture.manifest,
    '--runner',
    'node',
    '--json',
    ...(project === undefined ? [] : ['--project', project])
  ];
}

afterEach(async () => {
  for (const entry of spawned.splice(0)) {
    const meta = readMeta(entry.root, entry.sessionId);
    const pid = meta?.['pid'];
    if (typeof pid === 'number' && isAlive(pid)) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // already gone
      }
      await waitUntil(() => !isAlive(pid), 1500);
    }
  }
  await cleanupFastPathRoots();
});

describe('(integration) fast path resolves the ancestor session from a nested cwd', () => {
  it('when an ancestor owns the active outer session, should reach its daemon and record its event', async () => {
    // given: nested stale session without cache; ancestor with a fresh outer cache and active session
    // when: the CLI runs from the nested cwd with no --project, twice
    // then: daemon.json and exec-run metrics live in the ancestor session and the second call reuses the daemon
    const ancestor = makeProject().root;
    setSession(ancestor, 'ancestor-active');
    const fixture = initNested(ancestor, 'nested-stale');
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    const cold = await runCli(fastArgs(fixture), { cwd: fixture.nestedCwd });
    expect(cold.exitCode).toBe(0);
    const meta = readMeta(ancestor, 'ancestor-active');
    expect(meta).not.toBeNull();
    expect(meta?.['projectRoot']).toBe(realpathSync(ancestor));
    expect(meta?.['sessionId']).toBe('ancestor-active');
    expect(readMeta(fixture.nested, 'nested-stale')).toBeNull();
    const warm = await runCli(fastArgs(fixture), { cwd: fixture.nestedCwd });
    expect(warm.exitCode).toBe(0);
    expect(readMeta(ancestor, 'ancestor-active')?.['pid']).toBe(meta?.['pid']);
    const events = readEvents(ancestor, 'ancestor-active');
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ category: 'exec-run', sessionId: 'ancestor-active' });
    expect(readEvents(fixture.nested, 'nested-stale')).toHaveLength(0);
  }, 120000);

  it('when the nested project has the newest outer cache, should keep the nested session daemon', async () => {
    // given: ancestor and nested caches where the nested capturedAt is newer
    // when: the CLI runs from the nested cwd with no --project
    // then: daemon.json lives in the nested session and the ancestor has none
    const ancestor = makeProject().root;
    setSession(ancestor, 'ancestor-old');
    const fixture = initNested(ancestor, 'nested-fresh');
    setOuterCache(ancestor, 'outer-ancestor', '2026-12-31T08:00:00Z');
    setOuterCache(fixture.nested, 'outer-nested', '2026-12-31T08:52:43Z');
    spawned.push({ root: fixture.nested, sessionId: 'nested-fresh' });
    const result = await runCli(fastArgs(fixture), { cwd: fixture.nestedCwd });
    expect(result.exitCode).toBe(0);
    const meta = readMeta(fixture.nested, 'nested-fresh');
    expect(meta?.['projectRoot']).toBe(realpathSync(fixture.nested));
    expect(meta?.['sessionId']).toBe('nested-fresh');
    expect(readMeta(ancestor, 'ancestor-old')).toBeNull();
    expect(readEvents(fixture.nested, 'nested-fresh')).toHaveLength(1);
  }, 120000);

  it('when no outer cache exists, should keep the nearest nested session', async () => {
    // given: nested stale session and no outer cache on either root
    // when: the CLI runs from the nested cwd with no --project
    // then: the nested session daemon serves the run
    const ancestor = makeProject().root;
    setSession(ancestor, 'ancestor-unused');
    const fixture = initNested(ancestor, 'nested-nearest');
    spawned.push({ root: fixture.nested, sessionId: 'nested-nearest' });
    const result = await runCli(fastArgs(fixture), { cwd: fixture.nestedCwd });
    expect(result.exitCode).toBe(0);
    expect(readMeta(fixture.nested, 'nested-nearest')?.['sessionId']).toBe('nested-nearest');
    expect(readMeta(ancestor, 'ancestor-unused')).toBeNull();
  }, 120000);

  it('when --project is explicit, should keep the explicit root despite a fresh ancestor cache', async () => {
    // given: ancestor with a fresh outer cache and an explicit --project pointing at the nested root
    // when: the CLI runs from the nested cwd
    // then: the nested session daemon serves the run
    const ancestor = makeProject().root;
    setSession(ancestor, 'ancestor-active');
    const fixture = initNested(ancestor, 'nested-explicit');
    setOuterCache(ancestor, 'outer-active', '2026-12-31T08:52:43Z');
    spawned.push({ root: fixture.nested, sessionId: 'nested-explicit' });
    const result = await runCli(fastArgs(fixture, fixture.nested), { cwd: fixture.nestedCwd });
    expect(result.exitCode).toBe(0);
    expect(readMeta(fixture.nested, 'nested-explicit')?.['sessionId']).toBe('nested-explicit');
    expect(readMeta(ancestor, 'ancestor-active')).toBeNull();
  }, 120000);
});
