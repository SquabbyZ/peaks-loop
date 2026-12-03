// tests/unit/cli/skill-presence-after-window.test.ts
//
// WHY THIS FILE EXISTS. The per-turn `skill presence` read is the one channel
// the LLM cannot lose to a compaction, so the after-window readiness signal
// rides it. The field must be additive (absent when no benchmark exists),
// ACTIVE-only, and fail-soft: one broken probe may never turn the read red.
//
// Dimensions:
//   - behavior:    the field is present/absent by the artifact and lease state
//   - render:      the field shape the LLM parses out of the JSON envelope
//   - integration: a real git project, a real benchmark artifact and real leases
//   - a11y:        the read stays ok:true when the probe fails

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { createProgram } from '../../../src/cli/program.js';
import { freezeBenchmark } from '../../../src/services/observability/benchmark-artifact.js';
import { keyEvents } from '../observability/benchmark-fixture.js';

declareDimensions('tests/unit/cli/skill-presence-after-window.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-02-session-after-window';
const BENCHMARK_ID = 'bench-presence';
const POLICY_PATH = '.peaks/policy/rd-dispatch.md';

const roots: string[] = [];
let active: { path: string } | null = null;

function getWs(): { path: string } {
  if (active === null) {
    const path = mkdtempSync(join(tmpdir(), 'peaks-after-window-presence-'));
    roots.push(path);
    active = { path };
  }
  return active;
}

afterEach(() => {
  active = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

/** Bind the project to a session tree, so the presence read can resolve it. */
function seedSession(root: string): void {
  const dir = join(root, '.peaks', '_runtime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot: root }),
    'utf8'
  );
}

/** A live lease under the bound session, so presence is active. */
function seedLease(root: string): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString();
  const lease = {
    callerId: 'caller-a',
    workflowId: 'wf-a',
    graphRef: 'graphs/wf-a.json',
    skill: 'peaks-code',
    depth: 0,
    startedAt: stamp,
    lastHeartbeat: stamp,
    status: 'running',
    schemaVersion: 1
  };
  writeFileSync(join(dir, 'presence-caller-a-wf-a.json'), JSON.stringify(lease, null, 2), 'utf8');
}

/** A frozen benchmark artifact, which is the gate for the optional field. */
function seedBenchmark(root: string): void {
  freezeBenchmark(root, {
    id: BENCHMARK_ID,
    from: '2026-11-01',
    to: '2026-12-05',
    now: '2026-12-06T00:00:00Z',
    streams: [{ streamId: 'seed', events: keyEvents({ count: 50 }) }]
  });
}

/** A git project whose policy file has a landing commit. */
function seedPolicyCommit(root: string): void {
  mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
  writeFileSync(join(root, POLICY_PATH), '# rd dispatch policy\n', 'utf8');
  execFileSync('git', ['init'], { cwd: root, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['add', POLICY_PATH], { cwd: root, stdio: 'ignore', windowsHide: true });
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'policy'],
    { cwd: root, stdio: 'ignore', windowsHide: true }
  );
}

async function runPresence(root: string): Promise<Record<string, unknown>> {
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'skill', 'presence', '--project', root, '--json']);
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

function dataOf(envelope: Record<string, unknown>): Record<string, unknown> {
  return envelope['data'] as Record<string, unknown>;
}

/** Files under the two trees the probe could ever write, with size and mtime. */
function snapshotProbeTrees(root: string): string {
  const rows: string[] = [];
  const walk = (dir: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else rows.push(`${path}|${String(statSync(path).size)}|${String(statSync(path).mtimeMs)}`);
    }
  };
  walk(join(root, '.peaks', 'observability'));
  walk(join(root, '.peaks', '_runtime', SID, 'observability'));
  return rows.sort().join('\n');
}

describe('Scenario: render — an active presence carries the readiness field', () => {
  it('when a benchmark and a policy commit exist, should expose data.evolution.afterWindow', async () => {
    // given: a bound active session, a frozen benchmark and a committed policy
    // when:  presence is read as JSON
    // then:  the readiness report rides the envelope and the read stays ok
    const ws = getWs();
    seedSession(ws.path);
    seedLease(ws.path);
    seedBenchmark(ws.path);
    seedPolicyCommit(ws.path);

    const envelope = await runPresence(ws.path);
    const data = dataOf(envelope);
    const evolution = data['evolution'] as Record<string, unknown>;
    const afterWindow = evolution['afterWindow'] as Record<string, unknown>;

    expect(envelope['ok']).toBe(true);
    expect(data['active']).toBe(true);
    expect(afterWindow['benchmarkId']).toBe(BENCHMARK_ID);
    expect(afterWindow['phase']).toBe('after');
    const window = afterWindow['window'] as { to?: unknown };
    expect(String(window.to)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(typeof afterWindow['ready']).toBe('boolean');
    expect(afterWindow['counts']).toBeTruthy();
    expect(Array.isArray(afterWindow['nextActions'])).toBe(true);
  });
});

describe('Scenario: behavior — the field is omitted without an artifact or an active skill', () => {
  it('when no benchmark artifact exists, should keep the envelope free of the field', async () => {
    // given: an active session with no benchmark artifact
    // when:  presence is read as JSON
    // then:  the envelope keeps its current shape and stays ok
    const ws = getWs();
    seedSession(ws.path);
    seedLease(ws.path);

    const envelope = await runPresence(ws.path);

    expect(envelope['ok']).toBe(true);
    expect('evolution' in dataOf(envelope)).toBe(false);
  });

  it('when no skill is active, should not attach the field even with a benchmark', async () => {
    // given: a benchmark and a policy commit but no live lease
    // when:  presence is read as JSON
    // then:  the inactive envelope carries no readiness field
    const ws = getWs();
    seedSession(ws.path);
    seedBenchmark(ws.path);
    seedPolicyCommit(ws.path);

    const envelope = await runPresence(ws.path);
    const data = dataOf(envelope);

    expect(envelope['ok']).toBe(true);
    expect(data['active']).toBe(false);
    expect('evolution' in data).toBe(false);
  });
});

describe('Scenario: a11y — a failing probe never fails the per-turn read', () => {
  it('when the policy has no commit, should omit the field and stay ok', async () => {
    // given: an active session and a benchmark but no git repository
    // when:  presence is read as JSON
    // then:  the probe's refusal is swallowed and the envelope stays ok
    const ws = getWs();
    seedSession(ws.path);
    seedLease(ws.path);
    seedBenchmark(ws.path);

    const envelope = await runPresence(ws.path);

    expect(envelope['ok']).toBe(true);
    expect((envelope['warnings'] as unknown[]).length).toBe(0);
    expect('evolution' in dataOf(envelope)).toBe(false);
  });
});

describe('Scenario: integration — the presence read adds no bytes to the probe trees', () => {
  it('when presence runs, should leave the benchmark and runtime trees untouched', async () => {
    // given: an active session, a frozen benchmark and a committed policy
    // when:  presence is read as JSON
    // then:  neither benchmark tree gains, loses or rewrites a file
    const ws = getWs();
    seedSession(ws.path);
    seedLease(ws.path);
    seedBenchmark(ws.path);
    seedPolicyCommit(ws.path);
    const before = snapshotProbeTrees(ws.path);

    await runPresence(ws.path);

    expect(snapshotProbeTrees(ws.path)).toBe(before);
  });
});
