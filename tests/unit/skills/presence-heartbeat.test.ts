// tests/unit/skills/presence-heartbeat.test.ts
//
// Heartbeat liveness for the canonical presence lease: the per-turn presence
// read and `skill heartbeat:touch` must persist `lastHeartbeat` so an active
// skill does not fall out of the 1h window while it is still working; a lease
// that already crossed the stale window must stay inactive (the anchor path is
// the recovery). Also pins the `standard` legacy mode alias used by
// `presence:set`.
//
// Dimensions covered:
//   - behavior:    read refreshes / does not revive; touch persists
//   - integration: state lands in the canonical lease file on disk
//   - render:      JSON envelopes report the refreshed heartbeat
//   - a11y:        invalid modes still fail with INVALID_MODE

import { Command } from 'commander';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../_setup/tmp-workspace.js';
import { registerSkillCommand } from '../../../src/cli/commands/core/skill-command.js';
import { buildStatusLineModel } from '../../../src/services/skills/skill-statusline-service.js';
import { STALE_HEARTBEAT_MS } from '../../../src/services/skills/presence-lease-types.js';

declareDimensions('tests/unit/skills/presence-heartbeat.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-18-session-heartbeat';
const CALLER = 'caller-heartbeat';
const WORKFLOW = 'wf-heartbeat-compat';
const MINUTE_MS = 60 * 1000;
const FRESH_WINDOW_MS = 5 * 1000;

let ws: TmpWorkspace;
const savedEnv = { ...process.env };
let savedExitCode: number | string | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-presence-heartbeat-');
  // Ambient harness ids must not leak into the fixture binding.
  delete process.env.PEAKS_CALLER_ID;
  delete process.env.PEAKS_SESSION_ID;
  delete process.env.PEAKS_OUTER_SESSION_ID;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  Object.assign(process.env, savedEnv);
  cleanupTmpWorkspace();
});

type Envelope = {
  ok: boolean;
  data: Record<string, unknown>;
  code?: string;
};

function leaseFile(): string {
  return join(ws.path, '.peaks', '_runtime', SID, 'leases', `presence-${CALLER}-${WORKFLOW}.json`);
}

function seedBoundSession(): void {
  const runtimeDir = join(ws.path, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId: SID, createdAt: new Date().toISOString(), projectRoot: ws.path }),
    'utf8'
  );
}

function writeLeaseFor(
  callerId: string,
  workflowId: string,
  skill: string,
  heartbeatAgeMs: number
): string {
  const leaseDir = join(ws.path, '.peaks', '_runtime', SID, 'leases');
  mkdirSync(leaseDir, { recursive: true });
  const stamp = new Date(Date.now() - heartbeatAgeMs).toISOString();
  const lease = {
    callerId,
    workflowId,
    graphRef: `graphs/${workflowId}.json`,
    skill,
    gate: 'startup',
    depth: 0,
    startedAt: stamp,
    lastHeartbeat: stamp,
    status: 'preparing',
    schemaVersion: 1
  };
  const path = join(leaseDir, `presence-${callerId}-${workflowId}.json`);
  writeFileSync(path, JSON.stringify(lease, null, 2), 'utf8');
  return stamp;
}

function seedLease(heartbeatAgeMs: number): { heartbeatBefore: string } {
  seedBoundSession();
  const heartbeatBefore = writeLeaseFor(CALLER, WORKFLOW, 'peaks-code', heartbeatAgeMs);
  return { heartbeatBefore };
}

function readLeaseHeartbeat(): string {
  const parsed = JSON.parse(readFileSync(leaseFile(), 'utf8')) as { lastHeartbeat: string };
  return parsed.lastHeartbeat;
}

async function runSkill(args: readonly string[]): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerSkillCommand(program, io);
  await program.parseAsync(['skill', ...args, '--json'], { from: 'user' });
  return JSON.parse(captured.text()) as Envelope;
}

describe('Scenario: behavior — the per-turn presence read keeps a live lease fresh', () => {
  it('when an active lease is 50 minutes old, should persist a fresh heartbeat on disk', async () => {
    // given: a bound session with an active lease 50 minutes inside the 1h window
    // when: the per-turn presence probe runs
    // then: the read is active and the stored heartbeat moved to now
    const { heartbeatBefore } = seedLease(50 * MINUTE_MS);
    const envelope = await runSkill(['presence', '--project', ws.path]);
    expect(envelope.data.active).toBe(true);
    const heartbeatAfter = readLeaseHeartbeat();
    expect(Date.parse(heartbeatAfter)).toBeGreaterThan(Date.parse(heartbeatBefore));
    expect(Date.now() - Date.parse(heartbeatAfter)).toBeLessThan(FRESH_WINDOW_MS);
    expect(envelope.data.lastHeartbeat).toBe(heartbeatAfter);
  });

  it('when the lease already crossed the stale window, should not revive it on a read', async () => {
    // given: a bound session whose lease heartbeat is past the 1h window
    // when: the per-turn presence probe runs
    // then: it stays inactive and the stale heartbeat is untouched
    const { heartbeatBefore } = seedLease(STALE_HEARTBEAT_MS + MINUTE_MS);
    const envelope = await runSkill(['presence', '--project', ws.path]);
    expect(envelope.data.active).toBe(false);
    expect(envelope.data.anchorRequired).toBe(true);
    expect(readLeaseHeartbeat()).toBe(heartbeatBefore);
  });
});

describe('Scenario: integration — heartbeat:touch persists to the canonical lease', () => {
  it('when heartbeat:touch runs on a live lease, should update the lease file', async () => {
    // given: a bound session with a live lease 50 minutes old
    // when: heartbeat:touch runs from the bound project directory
    // then: the command reports the new timestamp and the lease file carries it
    const { heartbeatBefore } = seedLease(50 * MINUTE_MS);
    const envelope = await runSkill(['heartbeat:touch']);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.active).toBe(true);
    const heartbeatAfter = readLeaseHeartbeat();
    expect(heartbeatAfter).not.toBe(heartbeatBefore);
    expect(envelope.data.lastHeartbeat).toBe(heartbeatAfter);
    expect(Date.now() - Date.parse(heartbeatAfter)).toBeLessThan(FRESH_WINDOW_MS);
  });
});

describe('Scenario: render — statusline caller resolution uses the harness session id', () => {
  it('when two callers share a session, should read the lease named by stdin.session_id', () => {
    // given: two leases in the bound session; env carries an unrelated id
    // when: the statusline model is built from that stdin payload
    // then: isolation picks the lease whose callerId is stdin.session_id
    seedBoundSession();
    writeFileSync(
      join(ws.path, '.peaks', 'config.json'),
      JSON.stringify({ schemaVersion: 1 }),
      'utf8'
    );
    writeLeaseFor('caller-b', 'wf-b', 'peaks-rd', 0);
    writeLeaseFor(CALLER, 'wf-a', 'peaks-code', 10 * MINUTE_MS);
    process.env.CLAUDE_CODE_SESSION_ID = 'unrelated-host-session';
    const stdin = { workspace: { current_dir: ws.path }, session_id: CALLER };
    const model = buildStatusLineModel(stdin, Date.now());
    expect(model.state).toBe('active');
    expect(model.presence?.skill).toBe('peaks-code');
  });
});

describe('Scenario: a11y — presence:set mode values stay fail-closed', () => {
  it('when the legacy standard mode is passed, should normalize it to full-auto', async () => {
    // given: a bound session, a resolvable caller id and the legacy mode label
    // when: presence:set runs with --mode standard
    // then: the write succeeds and the lease records the canonical full-auto mode
    seedBoundSession();
    process.env.PEAKS_CALLER_ID = 'caller-set';
    const set = await runSkill([
      'presence:set',
      'peaks-race-code',
      '--project',
      ws.path,
      '--mode',
      'standard',
      '--gate',
      'startup'
    ]);
    expect(set.ok).toBe(true);
    const leaseDir = join(ws.path, '.peaks', '_runtime', SID, 'leases');
    const names = readdirSync(leaseDir);
    expect(names).toHaveLength(1);
    const lease = JSON.parse(readFileSync(join(leaseDir, names[0] as string), 'utf8')) as {
      skill: string;
      mode?: string;
    };
    expect(lease.skill).toBe('peaks-race-code');
    expect(lease.mode).toBe('full-auto');
  });

  it('when an unknown mode is passed, should still refuse with INVALID_MODE', async () => {
    // given: a bound session and a resolvable caller id
    // when: presence:set runs with a mode outside the vocabulary
    // then: the command fails closed with INVALID_MODE and writes no lease
    seedBoundSession();
    process.env.PEAKS_CALLER_ID = 'caller-set';
    const set = await runSkill([
      'presence:set',
      'peaks-code',
      '--project',
      ws.path,
      '--mode',
      'bogus'
    ]);
    expect(set.ok).toBe(false);
    expect(set.code).toBe('INVALID_MODE');
    expect(process.exitCode).toBe(1);
    const leaseDir = join(ws.path, '.peaks', '_runtime', SID, 'leases');
    expect(existsSync(leaseDir) ? readdirSync(leaseDir) : []).toEqual([]);
  });
});
