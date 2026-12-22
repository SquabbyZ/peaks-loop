// tests/unit/services/terminal/terminal-discovery.test.ts
//
// Cross-terminal discovery from caller bindings, session metadata, presence
// leases and mutual-exclusion claims: lease selection, claim attribution,
// claim-only holders, activity windows, sorting and warning propagation.
//
// Dimensions:
//   - behavior:    latest/in-flight leases, holder selection, filtering and sorting
//   - integration: real caller, session, lease and claim files under temp roots
//   - render:      TerminalEntry and discovery result shapes
//   - a11y:        warning text names an unreadable lease source

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { discoverTerminals } from '../../../../src/services/terminal/terminal-discovery.js';

declareDimensions('tests/unit/services/terminal/terminal-discovery.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const NOW = new Date('2026-12-21T10:00:00.000Z');
const RECENT = '2026-12-21T09:30:00.000Z';
const FUTURE = '2026-12-21T11:00:00.000Z';
const PAST = '2026-12-21T09:00:00.000Z';
const OLD = '2026-12-20T09:00:00.000Z';

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-terminal-discovery-'));
  roots.push(root);
  return root;
}

function runtime(root: string, ...parts: string[]): string {
  return join(root, '.peaks', '_runtime', ...parts);
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value), 'utf8');
}

function writeBinding(
  root: string,
  callerId: string,
  peakSessionId: string,
  createdAt: string
): void {
  writeJson(runtime(root, 'callers', `${callerId}.json`), {
    callerId,
    peakSessionId,
    projectRoot: root,
    createdAt,
    skill: 'peaks-code',
    mode: 'full-auto',
    gate: 'startup'
  });
}

function writeMeta(root: string, sessionId: string, lastActivity?: string): void {
  writeJson(runtime(root, sessionId, 'session.json'), {
    sessionId,
    createdAt: RECENT,
    projectRoot: root,
    ...(lastActivity === undefined ? {} : { lastActivity })
  });
}

function writeLease(root: string, sessionId: string, name: string, lease: unknown): void {
  writeJson(runtime(root, sessionId, 'leases', `presence-${name}.json`), lease);
}

function lease(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    callerId: 'caller-a',
    workflowId: 'wf-1',
    graphRef: 'graphs/wf-1.json',
    skill: 'peaks-code',
    depth: 0,
    startedAt: NOW.toISOString(),
    lastHeartbeat: RECENT,
    status: 'running',
    schemaVersion: 1,
    ...overrides
  };
}

type Holder = {
  terminalId: string;
  callerId: string | null;
  sessionId: string | null;
  pid: number;
};

function holder(overrides: Partial<Holder> = {}): Holder {
  return { terminalId: 'term-a', callerId: 'caller-a', sessionId: 'sid-a', pid: 100, ...overrides };
}

function writeClaim(
  root: string,
  key: string,
  claimHolder: Holder,
  times: { renewedAt?: string; expiresAt?: string; claimedAt?: string } = {}
): void {
  const renewedAt = times.renewedAt ?? RECENT;
  writeJson(runtime(root, 'terminal-claims', `${key}.json`), {
    schemaVersion: 1,
    key,
    holder: claimHolder,
    claimedAt: times.claimedAt ?? renewedAt,
    renewedAt,
    expiresAt: times.expiresAt ?? FUTURE
  });
}

describe('(integration) bound caller discovery', () => {
  it('when a caller has leases, meta and claims, should pick latest activity, in-flight skill and live holder', () => {
    // given: one binding with several leases, session meta and three claims
    // when: discovery runs at NOW with a 90-minute window
    // then: latest lease drives lastSeen, newest live lease drives skill/mode/gate,
    //       expired claims are skipped for holder and another caller is excluded
    const root = makeRoot();
    writeBinding(root, 'caller-a', 'sid-a', '2026-12-21T09:00:00.000Z');
    writeMeta(root, 'sid-a', '2026-12-21T09:40:00.000Z');
    writeLease(root, 'sid-a', '01-old-live', lease({ lastHeartbeat: '2026-12-21T09:05:00.000Z' }));
    writeLease(
      root,
      'sid-a',
      '02-extreme',
      lease({
        lastHeartbeat: '2026-12-21T09:45:00.000Z',
        status: 'terminalized',
        skill: 'latest-skill'
      })
    );
    writeLease(
      root,
      'sid-a',
      '03-preparing',
      lease({
        lastHeartbeat: '2026-12-21T09:20:00.000Z',
        status: 'preparing',
        skill: 'preparing-skill'
      })
    );
    writeLease(
      root,
      'sid-a',
      '04-running',
      lease({
        lastHeartbeat: '2026-12-21T09:30:00.000Z',
        status: 'running',
        skill: 'running-skill',
        mode: 'assisted',
        gate: 'startup'
      })
    );
    writeLease(
      root,
      'sid-a',
      '05-older-live',
      lease({ lastHeartbeat: '2026-12-21T09:10:00.000Z', status: 'preparing' })
    );
    writeLease(
      root,
      'sid-a',
      '06-bad-date',
      lease({ lastHeartbeat: 'not-a-date', status: 'running', skill: 'bad-skill' })
    );
    writeClaim(root, 'alpha-expired', holder({ terminalId: 'term-alpha', pid: 101 }), {
      expiresAt: PAST
    });
    writeClaim(root, 'zeta-live', holder({ terminalId: 'term-zeta', pid: 202 }));
    writeClaim(
      root,
      'other-caller',
      holder({ terminalId: 'term-b', callerId: 'caller-b', pid: 303 })
    );

    const result = discoverTerminals(root, { now: NOW, activeWindowMs: 90 * 60 * 1000 });
    const bound = result.terminals[0];
    expect(bound).toEqual({
      callerId: 'caller-a',
      sessionId: 'sid-a',
      terminalId: 'term-zeta',
      pid: 202,
      skill: 'running-skill',
      mode: 'assisted',
      gate: 'startup',
      lastSeen: '2026-12-21T09:45:00.000Z',
      active: true,
      source: 'caller-binding',
      claims: ['alpha-expired', 'zeta-live']
    });
    expect(result.terminals[1]).toMatchObject({
      callerId: 'caller-b',
      terminalId: 'term-b',
      pid: 303,
      source: 'claim',
      claims: ['other-caller'],
      active: true
    });
    expect(result.claims.map((claim) => claim.key)).toEqual([
      'alpha-expired',
      'other-caller',
      'zeta-live'
    ]);
    expect(result.activeWindowMinutes).toBe(90);
    expect(result.current.pid).toBe(process.pid);
    expect(result.current.terminalId.length).toBeGreaterThan(0);
  });

  it('when lease mode and gate are absent, should surface null for those fields', () => {
    // given: a binding whose only lease is a preparing lease without mode or gate
    // when: discovery runs
    // then: the skill is reported and mode/gate are null
    const root = makeRoot();
    writeBinding(root, 'caller-c', 'sid-c', RECENT);
    writeLease(
      root,
      'sid-c',
      'preparing',
      lease({
        callerId: 'caller-c',
        status: 'preparing',
        skill: 'peaks-design',
        lastHeartbeat: '2026-12-21T09:50:00.000Z'
      })
    );
    const result = discoverTerminals(root, { now: NOW });
    expect(result.terminals[0]).toMatchObject({
      callerId: 'caller-c',
      skill: 'peaks-design',
      mode: null,
      gate: null,
      active: true
    });
  });

  it('when the bound session id is invalid, should warn and keep the binding readable', () => {
    // given: a caller binding whose peakSessionId contains traversal
    // when: discovery reads its leases
    // then: a warning names the session and the entry still appears
    const root = makeRoot();
    writeBinding(root, 'caller-bad', '../escape', RECENT);
    const result = discoverTerminals(root, { now: NOW });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('session ../escape: could not read presence leases');
    expect(result.warnings[0]).toContain('Invalid session id');
    expect(result.terminals).toHaveLength(1);
    expect(result.terminals[0]?.callerId).toBe('caller-bad');
    expect(result.terminals[0]?.active).toBe(true);
  });
});

describe('(behavior) fallback and filtering', () => {
  it('when a binding has no usable dates, leases or claims, should use epoch and stay inactive', () => {
    // given: one binding with an empty createdAt and an invalid lease, and one with a bad date
    // when: discovery runs by default and with includeAll
    // then: default hides both, includeAll shows epoch lastSeen and null optional fields
    const root = makeRoot();
    writeBinding(root, 'caller-empty', 'sid-missing', '');
    writeLease(root, 'sid-missing', 'bad', lease({ lastHeartbeat: '', status: 'running' }));
    writeBinding(root, 'caller-invalid', 'sid-other', 'not-a-date');
    const visible = discoverTerminals(root, { now: NOW });
    expect(visible.terminals).toEqual([]);
    expect(visible.activeWindowMinutes).toBe(60);
    const all = discoverTerminals(root, { now: NOW, includeAll: true });
    expect(all.terminals).toHaveLength(2);
    for (const terminal of all.terminals) {
      expect(terminal).toMatchObject({
        terminalId: null,
        pid: null,
        skill: null,
        mode: null,
        gate: null,
        lastSeen: '1970-01-01T00:00:00.000Z',
        active: false,
        source: 'caller-binding',
        claims: []
      });
    }
  });

  it('when bindings differ in activity, should sort active first then lastSeen and hide stale rows', () => {
    // given: two active bindings, a stale binding holding a claim, a stale plain binding and bad claim files
    // when: discovery runs with default and includeAll views
    // then: active rows sort newest first, stale rows only show under includeAll and warnings propagate
    const root = makeRoot();
    writeBinding(root, 'caller-late', 'sid-late', '2026-12-21T09:50:00.000Z');
    writeBinding(root, 'caller-early', 'sid-early', '2026-12-21T09:20:00.000Z');
    writeBinding(root, 'caller-stale-claim', 'sid-stale-claim', OLD);
    writeBinding(root, 'caller-stale', 'sid-stale', '2026-12-21T08:00:00.000Z');
    writeClaim(root, 'held', holder({ callerId: 'caller-stale-claim', terminalId: 'term-stale' }));
    mkdirSync(runtime(root, 'terminal-claims'), { recursive: true });
    writeFileSync(runtime(root, 'terminal-claims', 'broken.json'), '{bad', 'utf8');
    writeJson(runtime(root, 'terminal-claims', 'mismatch.json'), {
      schemaVersion: 1,
      key: 'different',
      holder: holder(),
      claimedAt: RECENT,
      renewedAt: RECENT,
      expiresAt: FUTURE
    });

    const visible = discoverTerminals(root, { now: NOW });
    expect(visible.terminals.map((terminal) => terminal.callerId)).toEqual([
      'caller-late',
      'caller-early',
      'caller-stale-claim'
    ]);
    expect(visible.terminals[2]).toMatchObject({
      terminalId: 'term-stale',
      active: false,
      claims: ['held']
    });
    expect(visible.warnings).toHaveLength(2);
    expect(visible.warnings.some((warning) => warning.startsWith('broken.json:'))).toBe(true);
    expect(visible.warnings.some((warning) => warning.includes('claim key does not match'))).toBe(
      true
    );
    const all = discoverTerminals(root, { now: NOW, includeAll: true });
    expect(all.terminals.map((terminal) => terminal.callerId)).toEqual([
      'caller-late',
      'caller-early',
      'caller-stale',
      'caller-stale-claim'
    ]);
  });

  it('when called without options, should use the current clock and a one-hour window', () => {
    // given: a binding stamped now
    // when: discovery runs with no options
    // then: default now and the one-hour active window mark it active
    const root = makeRoot();
    writeBinding(root, 'caller-now', 'sid-now', new Date().toISOString());
    const result = discoverTerminals(root);
    expect(result.activeWindowMinutes).toBe(60);
    expect(result.terminals[0]).toMatchObject({ callerId: 'caller-now', active: true });
  });
});

describe('(behavior) claim-only holders and session fallback', () => {
  it('when only claims exist, should dedupe by terminalId and classify expired or quiet claims', () => {
    // given: two claims on term-x, a quiet non-expired claim on term-y and an expired one on term-z
    // when: discovery runs
    // then: term-x appears once with both sorted claims, and inactive rows sort by lastSeen
    const root = makeRoot();
    writeClaim(
      root,
      'alpha',
      holder({ terminalId: 'term-x', callerId: 'caller-x', sessionId: 'sid-x', pid: 50 })
    );
    writeClaim(
      root,
      'beta',
      holder({ terminalId: 'term-x', callerId: 'caller-x', sessionId: 'sid-x', pid: 50 })
    );
    writeClaim(
      root,
      'gamma',
      holder({ terminalId: 'term-y', callerId: null, sessionId: null, pid: 60 }),
      { renewedAt: '2026-12-21T08:00:00.000Z' }
    );
    writeClaim(
      root,
      'delta',
      holder({ terminalId: 'term-z', callerId: null, sessionId: 'sid-z', pid: 70 }),
      { expiresAt: PAST }
    );
    const result = discoverTerminals(root, { now: NOW });
    expect(result.terminals.map((terminal) => terminal.terminalId)).toEqual([
      'term-x',
      'term-z',
      'term-y'
    ]);
    expect(result.terminals[0]).toEqual({
      callerId: 'caller-x',
      sessionId: 'sid-x',
      terminalId: 'term-x',
      pid: 50,
      skill: null,
      mode: null,
      gate: null,
      lastSeen: RECENT,
      active: true,
      source: 'claim',
      claims: ['alpha', 'beta']
    });
    expect(result.terminals[1]).toMatchObject({
      callerId: null,
      sessionId: 'sid-z',
      terminalId: 'term-z',
      active: false,
      claims: ['delta']
    });
    expect(result.terminals[2]).toMatchObject({
      callerId: null,
      sessionId: null,
      terminalId: 'term-y',
      lastSeen: '2026-12-21T08:00:00.000Z',
      active: false,
      claims: ['gamma']
    });
  });

  it('when a claim has no callerId, should match a binding by session or fall back to first expired holder', () => {
    // given: two bound callers and session-only claims, plus a holder with no caller or session
    // when: discovery runs
    // then: session fallback attaches claims, all-expired holders fall back to the first, null holder stays claim-only
    const root = makeRoot();
    writeBinding(root, 'caller-a', 'sid-a', RECENT);
    writeBinding(root, 'caller-b', 'sid-b', RECENT);
    writeClaim(
      root,
      'a-session',
      holder({ terminalId: 'term-as', callerId: null, sessionId: 'sid-a', pid: 31 }),
      {
        expiresAt: PAST
      }
    );
    writeClaim(
      root,
      'direct',
      holder({ terminalId: 'term-dir', callerId: 'caller-a', sessionId: null, pid: 32 })
    );
    writeClaim(
      root,
      'b-exp-1',
      holder({ terminalId: 'term-b1', callerId: null, sessionId: 'sid-b', pid: 41 }),
      {
        expiresAt: PAST
      }
    );
    writeClaim(
      root,
      'b-exp-2',
      holder({ terminalId: 'term-b2', callerId: null, sessionId: 'sid-b', pid: 42 }),
      {
        expiresAt: PAST
      }
    );
    writeClaim(
      root,
      'none-session',
      holder({ terminalId: 'term-none', callerId: null, sessionId: null, pid: 51 })
    );

    const result = discoverTerminals(root, { now: NOW });
    const byCaller = Object.fromEntries(
      result.terminals
        .filter((entry) => entry.callerId !== null)
        .map((entry) => [entry.callerId, entry])
    );
    expect(byCaller['caller-a']).toMatchObject({
      terminalId: 'term-dir',
      pid: 32,
      claims: ['a-session', 'direct'],
      source: 'caller-binding'
    });
    expect(byCaller['caller-b']).toMatchObject({
      terminalId: 'term-b1',
      pid: 41,
      claims: ['b-exp-1', 'b-exp-2'],
      source: 'caller-binding'
    });
    const claimOnly = result.terminals.filter((entry) => entry.source === 'claim');
    expect(claimOnly.map((entry) => entry.terminalId).sort()).toEqual([
      'term-as',
      'term-b1',
      'term-b2',
      'term-none'
    ]);
    const none = claimOnly.find((entry) => entry.terminalId === 'term-none');
    expect(none).toMatchObject({
      callerId: null,
      sessionId: null,
      active: true,
      claims: ['none-session']
    });
  });
});
