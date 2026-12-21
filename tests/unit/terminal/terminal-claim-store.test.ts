// tests/unit/terminal/terminal-claim-store.test.ts
//
// Mutual-exclusion claims and terminal discovery are the cross-terminal
// coordination primitive: two Claude terminals in one project each have a
// caller binding, and a claim lets only one of them own a named resource at a
// time. These cases drive the real store against a temporary project root and
// switch the caller identity through PEAKS_CALLER_ID (the vendor-neutral
// caller override the CLI already supports).
//
// Dimensions covered:
//   - render:      discovery and claim shapes the CLI envelope renders
//   - behavior:    claim / renew / conflict / expired takeover / release rules
//   - integration: real files under .peaks/_runtime (callers, claims, session)
//   - a11y:        omitted — errors are structured envelopes, not screen text

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  claimTerminalKey,
  listTerminalClaims,
  releaseTerminalClaim,
  terminalClaimsDir
} from '../../../src/services/terminal/terminal-claim-store.js';
import { discoverTerminals } from '../../../src/services/terminal/terminal-discovery.js';

declareDimensions(
  'tests/unit/terminal/terminal-claim-store.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'the store returns structured envelopes; the CLI prints them' }]
);

const roots: string[] = [];
const originalCaller = process.env.PEAKS_CALLER_ID;
const originalTerm = process.env.TERM_SESSION_ID;

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  if (originalCaller === undefined) delete process.env.PEAKS_CALLER_ID;
  else process.env.PEAKS_CALLER_ID = originalCaller;
  if (originalTerm === undefined) delete process.env.TERM_SESSION_ID;
  else process.env.TERM_SESSION_ID = originalTerm;
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-terminal-'));
  roots.push(root);
  process.env.TERM_SESSION_ID = 'term-a';
  return root;
}

function asCaller(caller: string): void {
  process.env.PEAKS_CALLER_ID = caller;
}

function writeCallerBinding(
  root: string,
  callerId: string,
  sessionId: string,
  createdAt: string
): void {
  const dir = join(root, '.peaks', '_runtime', 'callers');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${callerId}.json`),
    JSON.stringify(
      {
        callerId,
        peakSessionId: sessionId,
        projectRoot: root,
        createdAt,
        skill: 'peaks-code',
        mode: 'unknown',
        gate: 'startup'
      },
      null,
      2
    ),
    'utf8'
  );
}

describe('Scenario: behavior — claim ownership is exclusive per holder', () => {
  it('when the same holder claims twice, should renew the expiry and keep claimedAt', () => {
    // given: a claim made by caller A
    const root = makeRoot();
    asCaller('caller-a');
    const first = claimTerminalKey(root, 'rid-1', {
      ttlSeconds: 60,
      now: new Date('2026-12-21T10:00:00Z')
    });
    const second = claimTerminalKey(root, 'rid-1', {
      ttlSeconds: 120,
      now: new Date('2026-12-21T10:00:30Z')
    });

    // when: the same caller claims the same key again
    // then: the claim is renewed, the holder stays and claimedAt does not move
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.outcome).toBe('renewed');
    expect(second.claim.claimedAt).toBe('2026-12-21T10:00:00.000Z');
    expect(second.claim.expiresAt).toBe('2026-12-21T10:02:30.000Z');
  });

  it('when another holder claims a live key, should refuse with the existing holder', () => {
    // given: a live claim held by caller A
    const root = makeRoot();
    asCaller('caller-a');
    const first = claimTerminalKey(root, 'rid-2', {
      ttlSeconds: 600,
      now: new Date('2026-12-21T10:00:00Z')
    });
    expect(first.ok).toBe(true);

    // when: caller B tries to claim the same key
    asCaller('caller-b');
    const second = claimTerminalKey(root, 'rid-2', {
      ttlSeconds: 600,
      now: new Date('2026-12-21T10:01:00Z')
    });

    // then: it is refused with CONFLICT and names caller A as the holder
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('CONFLICT');
    expect(second.existing?.holder.callerId).toBe('caller-a');
  });

  it('when --take-over is passed, should transfer the claim and record the previous holder', () => {
    // given: a live claim held by caller A
    const root = makeRoot();
    asCaller('caller-a');
    claimTerminalKey(root, 'rid-3', { ttlSeconds: 600, now: new Date('2026-12-21T10:00:00Z') });
    asCaller('caller-b');

    // when: caller B claims with takeOver
    const taken = claimTerminalKey(root, 'rid-3', {
      ttlSeconds: 600,
      takeOver: true,
      now: new Date('2026-12-21T10:01:00Z')
    });

    // then: ownership moves to caller B and the previous holder is recorded
    expect(taken.ok).toBe(true);
    if (!taken.ok) return;
    expect(taken.outcome).toBe('took-over');
    expect(taken.claim.holder.callerId).toBe('caller-b');
    expect(taken.claim.takenOverFrom?.callerId).toBe('caller-a');
  });

  it('when a claim has expired, should let another holder claim it without take-over', () => {
    // given: a claim from caller A that expired before now
    const root = makeRoot();
    asCaller('caller-a');
    claimTerminalKey(root, 'rid-4', {
      ttlSeconds: 60,
      now: new Date('2026-12-21T09:00:00Z')
    });

    // when: caller B claims it after expiry
    asCaller('caller-b');
    const second = claimTerminalKey(root, 'rid-4', {
      ttlSeconds: 60,
      now: new Date('2026-12-21T10:00:00Z')
    });

    // then: the expired claim is replaced and the old holder is recorded
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.outcome).toBe('took-over');
    expect(second.claim.holder.callerId).toBe('caller-b');
  });
});

describe('Scenario: behavior — release and validation guard the store', () => {
  it('when a non-holder tries to release, should refuse with NOT_HELD', () => {
    // given: caller A holds the claim
    const root = makeRoot();
    asCaller('caller-a');
    claimTerminalKey(root, 'rid-5', { ttlSeconds: 600, now: new Date('2026-12-21T10:00:00Z') });

    // when: caller B releases it
    asCaller('caller-b');
    const released = releaseTerminalClaim(root, 'rid-5');

    // then: the refusal names NOT_HELD and the claim file stays
    expect(released.ok).toBe(false);
    if (released.ok) return;
    expect(released.code).toBe('NOT_HELD');
    expect(existsSync(join(terminalClaimsDir(root), 'rid-5.json'))).toBe(true);
  });

  it('when the holder releases, should remove the claim file', () => {
    // given: caller A holds the claim
    const root = makeRoot();
    asCaller('caller-a');
    claimTerminalKey(root, 'rid-6', { ttlSeconds: 600, now: new Date('2026-12-21T10:00:00Z') });

    // when: the holder releases it
    const released = releaseTerminalClaim(root, 'rid-6');

    // then: the release succeeds and the claims dir is empty
    expect(released.ok).toBe(true);
    expect(readdirSync(terminalClaimsDir(root)).filter((name) => name.endsWith('.json'))).toEqual(
      []
    );
  });

  it('when the key or ttl is invalid, should refuse before touching disk', () => {
    // given: a project root and an invalid key / ttl
    const root = makeRoot();
    asCaller('caller-a');

    // when: the store is asked to claim them
    const badKey = claimTerminalKey(root, '../escape');
    const badTtl = claimTerminalKey(root, 'rid-7', { ttlSeconds: 0 });

    // then: both are refused by code and no claim file is written
    expect(badKey.ok).toBe(false);
    expect(badTtl.ok).toBe(false);
    if (badKey.ok || badTtl.ok) return;
    expect(badKey.code).toBe('INVALID_KEY');
    expect(badTtl.code).toBe('INVALID_TTL');
    expect(existsSync(terminalClaimsDir(root))).toBe(false);
  });

  it('when claims are listed, should mark an expired claim and keep active ones unexpired', () => {
    // given: one live claim and one expired claim on disk
    const root = makeRoot();
    asCaller('caller-a');
    claimTerminalKey(root, 'live', {
      ttlSeconds: 3600,
      now: new Date('2026-12-21T10:00:00Z')
    });
    asCaller('caller-b');
    claimTerminalKey(root, 'old', {
      ttlSeconds: 60,
      now: new Date('2026-12-21T09:00:00Z')
    });

    // when: the claims are listed at a fixed now
    const listed = listTerminalClaims(root, new Date('2026-12-21T10:05:00Z'));

    // then: "old" is expired and "live" is not
    const byKey = Object.fromEntries(listed.claims.map((claim) => [claim.key, claim]));
    expect(byKey['old']?.expired).toBe(true);
    expect(byKey['live']?.expired).toBe(false);
    expect(listed.warnings).toEqual([]);
  });
});

describe('Scenario: integration — discovery reads caller bindings and claims', () => {
  it('when two callers are bound in one project, should list the active one and hide a stale one', () => {
    // given: a recent caller binding and a stale one in the same project
    const root = makeRoot();
    const recent = new Date().toISOString();
    writeCallerBinding(root, 'caller-recent', '2026-12-21-session-aaaaaa', recent);
    writeCallerBinding(root, 'caller-stale', '2026-01-01-session-bbbbbb', '2026-01-01T00:00:00Z');
    asCaller('caller-recent');

    // when: discovery runs with default filtering and then with includeAll
    const visible = discoverTerminals(root);
    const all = discoverTerminals(root, { includeAll: true });

    // then: the recent terminal is visible and active, the stale one only under --all
    expect(visible.terminals.map((t) => t.callerId)).toEqual(['caller-recent']);
    expect(visible.terminals[0]?.active).toBe(true);
    expect(all.terminals.map((t) => t.callerId).sort()).toEqual(['caller-recent', 'caller-stale']);
    expect(visible.current.callerId).toBe('caller-recent');
  });

  it('when another caller holds a claim, should show it in the list and on its terminal', () => {
    // given: caller B holds a claim in a project where both callers are bound
    const root = makeRoot();
    const recent = new Date().toISOString();
    writeCallerBinding(root, 'caller-a', '2026-12-21-session-aaaaaa', recent);
    writeCallerBinding(root, 'caller-b', '2026-12-21-session-bbbbbb', recent);
    asCaller('caller-b');
    claimTerminalKey(root, 'rid-shared', { ttlSeconds: 600 });

    // when: caller A runs discovery
    asCaller('caller-a');
    const result = discoverTerminals(root);

    // then: the claim is listed and attached to caller B's terminal entry
    expect(result.claims.map((claim) => claim.key)).toEqual(['rid-shared']);
    const callerB = result.terminals.find((terminal) => terminal.callerId === 'caller-b');
    expect(callerB?.claims).toEqual(['rid-shared']);
    expect(callerB?.pid).toBeTypeOf('number');
  });

  it('when another callerId shares the fallback sessionId, should not attribute its claim to the binding', () => {
    // given: caller-a is bound to session S and the global session binding also names S
    const root = makeRoot();
    const recent = new Date().toISOString();
    writeCallerBinding(root, 'caller-a', '2026-12-21-session-aaaaaa', recent);
    mkdirSync(join(root, '.peaks', '_runtime'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({
        sessionId: '2026-12-21-session-aaaaaa',
        createdAt: recent,
        projectRoot: root
      }),
      'utf8'
    );

    // when: caller-x (no caller binding) claims and falls back to session S
    asCaller('caller-x');
    const claimed = claimTerminalKey(root, 'rid-x', { ttlSeconds: 600 });
    asCaller('caller-a');
    const result = discoverTerminals(root);

    // then: caller-a's entry does not own the claim; caller-x appears as its own holder
    expect(claimed.ok).toBe(true);
    const callerA = result.terminals.find((terminal) => terminal.callerId === 'caller-a');
    const callerX = result.terminals.find((terminal) => terminal.callerId === 'caller-x');
    expect(callerA?.claims).toEqual([]);
    expect(callerX?.claims).toEqual(['rid-x']);
  });
});
