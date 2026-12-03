// tests/unit/cli/skill-presence-session-24h.test.ts
//
// WHAT THIS PINS. The per-turn `skill presence` read is the one channel every
// skill sees, so the shared 24h owner rides it: `data.session24h` reports the
// state and its driver. The field is a REPORT — it is absent when there is no
// state file, omitted (never failing the read) when the file is unreadable, and
// never added to an inactive presence.
//
// Dimensions covered:
//   - behavior:    when the field appears and what the `active` cell means
//   - render:      the exact `session24h` object the LLM parses
//   - integration: a real project, a real lease and a real state file on disk
//   - a11y:        a corrupt state file never turns the per-turn read red

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { createProgram } from '../../../src/cli/program.js';
import { emptySnapshot, write24hState } from '~/src/services/24h-mode/store';
import type { State24hSnapshot } from '~/src/services/24h-mode/state';

declareDimensions('tests/unit/cli/skill-presence-session-24h.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SID = '2026-12-02-session-presence-24h';
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-presence-24h-'));
  roots.push(root);
  return root;
}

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

function seedState(root: string, overrides: Partial<State24hSnapshot> = {}): string {
  const written = write24hState(root, SID, {
    ...emptySnapshot(new Date('2026-12-02T08:00:00.000Z')),
    state: '24H_ACTIVE',
    ...overrides
  });
  return written.path;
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

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('Scenario: render — an active presence carries the shared 24h owner', () => {
  it('when the state file records a driver, should expose data.session24h with the four cells', async () => {
    // given: an active skill and a state file naming its driver
    // when: presence is read as JSON
    // then: the state and its driver ride the envelope
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, {
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    const envelope = await runPresence(root);
    expect(envelope['ok']).toBe(true);
    expect(dataOf(envelope)['session24h']).toEqual({
      state: '24H_ACTIVE',
      active: true,
      driver: 'peaks-race-design',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
  });
});

describe('Scenario: behavior — the field appears only when the state file does', () => {
  it('when the state file is missing, should omit session24h and keep presence active', async () => {
    // given: an active presence and no 24h state file
    // when: presence is read as JSON
    // then: the read is active and the optional field is absent
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    const envelope = await runPresence(root);
    expect(envelope['ok']).toBe(true);
    expect(dataOf(envelope)['active']).toBe(true);
    expect('session24h' in dataOf(envelope)).toBe(false);
  });

  it('when the run is BRAINSTORM, should report active true', async () => {
    // given: an active presence and a BRAINSTORM run
    // when: presence is read as JSON
    // then: every non-IDLE state is an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: 'BRAINSTORM' });
    const session24h = (await runPresence(root))['data'] as Record<string, unknown>;
    expect((session24h['session24h'] as Record<string, unknown>)['active']).toBe(true);
  });

  it('when the run is USER_CONFIRM, should report active true', async () => {
    // given: an active presence and a USER_CONFIRM run
    // when: presence is read as JSON
    // then: every non-IDLE state is an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: 'USER_CONFIRM' });
    const session24h = (await runPresence(root))['data'] as Record<string, unknown>;
    expect((session24h['session24h'] as Record<string, unknown>)['active']).toBe(true);
  });

  it('when the run is 24H_ACTIVE, should report active true', async () => {
    // given: an active presence and a 24H_ACTIVE run
    // when: presence is read as JSON
    // then: every non-IDLE state is an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: '24H_ACTIVE' });
    const session24h = (await runPresence(root))['data'] as Record<string, unknown>;
    expect((session24h['session24h'] as Record<string, unknown>)['active']).toBe(true);
  });

  it('when the run is WAITING_USER, should report active true', async () => {
    // given: an active presence and a WAITING_USER run
    // when: presence is read as JSON
    // then: every non-IDLE state is an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: 'WAITING_USER' });
    const session24h = (await runPresence(root))['data'] as Record<string, unknown>;
    expect((session24h['session24h'] as Record<string, unknown>)['active']).toBe(true);
  });

  it('when the run is HANDOFF, should report active true', async () => {
    // given: an active presence and a HANDOFF run
    // when: presence is read as JSON
    // then: every non-IDLE state is an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: 'HANDOFF' });
    const session24h = (await runPresence(root))['data'] as Record<string, unknown>;
    expect((session24h['session24h'] as Record<string, unknown>)['active']).toBe(true);
  });

  it('when the run is IDLE, should report active false', async () => {
    // given: an active presence and an IDLE snapshot
    // when: presence is read as JSON
    // then: the state is reported, and it is not an engaged run
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, { state: 'IDLE', driver: null, driverSince: null });
    const envelope = await runPresence(root);
    const session24h = dataOf(envelope)['session24h'] as Record<string, unknown>;
    expect(session24h['state']).toBe('IDLE');
    expect(session24h['active']).toBe(false);
    expect(session24h['driver']).toBeNull();
  });

  it('when no skill is active, should leave the inactive presence without the field', async () => {
    // given: a state file but no live lease
    // when: presence is read as JSON
    // then: the inactive output carries no 24h field
    const root = makeRoot();
    seedSession(root);
    seedState(root, { driver: 'peaks-code' });
    const envelope = await runPresence(root);
    expect(envelope['ok']).toBe(true);
    expect(dataOf(envelope)['active']).toBe(false);
    expect('session24h' in dataOf(envelope)).toBe(false);
  });
});

describe('Scenario: a11y — a corrupt state file never fails the per-turn read', () => {
  it('when the state file is not JSON, should omit the field and stay ok', async () => {
    // given: an active presence and a corrupt state file
    // when: presence is read as JSON
    // then: the read stays successful and silent about the unreadable state
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    const path = seedState(root);
    writeFileSync(path, '{ not json', 'utf8');
    const envelope = await runPresence(root);
    expect(envelope['ok']).toBe(true);
    expect((envelope['warnings'] as unknown[]).length).toBe(0);
    expect('session24h' in dataOf(envelope)).toBe(false);
  });
});

describe('Scenario: integration — the report comes from the canonical state file', () => {
  it('when the state file is written by the store, should report the same driver the CLI sees', async () => {
    // given: a state file persisted through the 24h store
    // when: presence is read as JSON
    // then: the reported driver is the persisted one, not a presence-derived guess
    const root = makeRoot();
    seedSession(root);
    seedLease(root);
    seedState(root, {
      state: '24H_ACTIVE',
      driver: 'peaks-code',
      driverSince: '2026-12-02T09:00:00.000Z'
    });
    const envelope = await runPresence(root);
    const session24h = dataOf(envelope)['session24h'] as Record<string, unknown>;
    expect(session24h['driver']).toBe('peaks-code');
    expect(session24h['driverSince']).toBe('2026-12-02T09:00:00.000Z');
  });
});
