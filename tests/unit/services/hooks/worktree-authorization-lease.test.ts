// tests/unit/services/hooks/worktree-authorization-lease.test.ts
//
// Direct coverage for the two lease fallbacks: the L2 worktree lease and the
// L4 container lease. Every fail-closed branch is exercised — unresolved
// session dir, missing file, malformed JSON, rid mismatch, inactive lease —
// plus both allow paths and the human-readable remediation wording.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  decideFromContainerLease,
  decideFromLease
} from '../../../../src/services/hooks/worktree-authorization-lease.js';
import type { WorktreeAuthCheckInput } from '../../../../src/services/hooks/worktree-authorization-types.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  containerLeaseFilePath,
  finalizeContainerLease,
  markContainerReleased,
  serializeContainerLease
} from '../../../../src/services/container/container-lease.js';
import {
  finalizeLease,
  leaseFilePath,
  markReleased,
  serializeLease
} from 'peaks-loop-workspace-runtime';

declareDimensions('tests/unit/services/hooks/worktree-authorization-lease.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-22-lease-test';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lease-fallback-'));
  roots.push(root);
  return root;
}

function makeInput(
  root: string,
  overrides: Partial<WorktreeAuthCheckInput> = {}
): WorktreeAuthCheckInput {
  return {
    projectRoot: root,
    sessionId: SID,
    toolName: 'Bash',
    command: 'git worktree add ../x',
    isolation: null,
    requestId: null,
    leaseId: null,
    containerLeaseId: null,
    ...overrides
  };
}

function writeWorktreeLease(
  root: string,
  opts: { leaseId: string; rid: string; expiresAt?: number; released?: boolean }
): string {
  const sessionDir = getSessionDir(root, SID);
  let lease = finalizeLease({
    leaseId: opts.leaseId,
    rid: opts.rid,
    role: 'rd',
    path: join(sessionDir, 'worktrees', opts.leaseId),
    branch: `peaks/${opts.leaseId}`,
    createdAt: Date.now(),
    expiresAt: opts.expiresAt ?? Date.now() + 60_000,
    purpose: 'unit test lease'
  });
  if (opts.released === true) lease = markReleased(lease);
  const file = leaseFilePath(sessionDir, opts.leaseId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serializeLease(lease), 'utf8');
  return file;
}

function writeContainerLease(
  root: string,
  opts: { leaseId: string; rid: string; expiresAt?: number; released?: boolean }
): string {
  const sessionDir = getSessionDir(root, SID);
  let lease = finalizeContainerLease({
    leaseId: opts.leaseId,
    rid: opts.rid,
    role: 'rd',
    path: '/tmp/container-work',
    image: 'node:22-slim',
    containerId: `container-${opts.leaseId}`,
    createdAt: Date.now(),
    expiresAt: opts.expiresAt ?? Date.now() + 60_000,
    purpose: 'unit test container lease'
  });
  if (opts.released === true) lease = markContainerReleased(lease);
  const file = containerLeaseFilePath(sessionDir, opts.leaseId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serializeContainerLease(lease), 'utf8');
  return file;
}

function writeMalformed(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '{not json', 'utf8');
}

describe('behavior — unresolved session and absent ids fail closed', () => {
  it('when the session id is invalid, should deny both lease kinds with an unresolved session reason', () => {
    // given: a temp root and an unsafe session id with null lease ids
    // when: both lease fallbacks are consulted
    // then: neither reaches the filesystem and both name the unresolved session dir
    const root = makeRoot();
    const input = makeInput(root, { sessionId: '../bad' });
    const worktree = decideFromLease(input);
    const container = decideFromContainerLease(input);
    expect(worktree.allow).toBe(false);
    expect(container.allow).toBe(false);
    if (worktree.allow || container.allow) return;
    expect(worktree.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
    expect(worktree.reason).toContain('an unresolved session directory');
    expect(worktree.reason).toContain('leaseId=');
    expect(container.code).toBe('CONTAINER_LEASE_FILE_INVALID');
    expect(container.reason).toContain('an unresolved session directory');
    expect(container.reason).toContain('leaseId=');
  });

  it('when a lease id is null on a valid session, should report the missing lease path', () => {
    // given: a temp root and null lease ids
    // when: both lease fallbacks are consulted
    // then: both deny because no lease file exists at the empty-id path
    const root = makeRoot();
    const input = makeInput(root);
    const worktree = decideFromLease(input);
    const container = decideFromContainerLease(input);
    expect(worktree.allow).toBe(false);
    expect(container.allow).toBe(false);
    if (worktree.allow || container.allow) return;
    expect(worktree.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
    expect(worktree.reason).toContain('No worktree auth grant AND no lease at');
    expect(worktree.reason).toContain('leaseId=');
    expect(container.code).toBe('CONTAINER_LEASE_FILE_INVALID');
    expect(container.reason).toContain('No container lease at');
    expect(container.reason).toContain('leaseId=');
  });
});

describe('integration — lease file decisions', () => {
  it('when a lease file is malformed JSON, should deny both kinds as invalid file', () => {
    // given: malformed worktree and container lease files
    // when: each fallback reads its malformed file
    // then: both fail closed with the invalid-file code naming the file
    const root = makeRoot();
    const sessionDir = getSessionDir(root, SID);
    const worktreeFile = leaseFilePath(sessionDir, 'bad-w');
    const containerFile = containerLeaseFilePath(sessionDir, 'bad-c');
    writeMalformed(worktreeFile);
    writeMalformed(containerFile);
    const worktree = decideFromLease(makeInput(root, { leaseId: 'bad-w' }));
    const container = decideFromContainerLease(makeInput(root, { containerLeaseId: 'bad-c' }));
    expect(worktree.allow).toBe(false);
    expect(container.allow).toBe(false);
    if (worktree.allow || container.allow) return;
    expect(worktree.code).toBe('WORKTREE_LEASE_FILE_INVALID');
    expect(worktree.reason).toContain('unreadable/malformed');
    expect(worktree.reason).toContain(worktreeFile);
    expect(container.code).toBe('CONTAINER_LEASE_FILE_INVALID');
    expect(container.reason).toContain('unreadable / malformed');
    expect(container.reason).toContain(containerFile);
  });

  it('when a lease rid differs from the request id, should deny both kinds as request mismatch', () => {
    // given: active leases for rid-1 and a caller asking about rid-2
    // when: each fallback is consulted with requestId rid-2
    // then: both deny with the mismatch code and name both rids
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'w-rid', rid: 'rid-1' });
    writeContainerLease(root, { leaseId: 'c-rid', rid: 'rid-1' });
    const worktree = decideFromLease(makeInput(root, { leaseId: 'w-rid', requestId: 'rid-2' }));
    const container = decideFromContainerLease(
      makeInput(root, { containerLeaseId: 'c-rid', requestId: 'rid-2' })
    );
    expect(worktree.allow).toBe(false);
    expect(container.allow).toBe(false);
    if (worktree.allow || container.allow) return;
    expect(worktree.code).toBe('WORKTREE_LEASE_REQUEST_MISMATCH');
    expect(worktree.reason).toContain('rid=rid-1');
    expect(worktree.reason).toContain('requestId=rid-2');
    expect(container.code).toBe('CONTAINER_LEASE_REQUEST_MISMATCH');
    expect(container.reason).toContain('rid=rid-1');
    expect(container.reason).toContain('requestId=rid-2');
  });

  it('when a lease is released or past expiry, should deny both kinds as not active', () => {
    // given: a released worktree lease and an expired container lease
    // when: each fallback is consulted with no request id
    // then: both deny with the not-active code and report status and remaining time
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'w-old', rid: 'rid-1', released: true });
    writeContainerLease(root, { leaseId: 'c-old', rid: 'rid-1', expiresAt: Date.now() - 1_000 });
    const worktree = decideFromLease(makeInput(root, { leaseId: 'w-old' }));
    const container = decideFromContainerLease(makeInput(root, { containerLeaseId: 'c-old' }));
    expect(worktree.allow).toBe(false);
    expect(container.allow).toBe(false);
    if (worktree.allow || container.allow) return;
    expect(worktree.code).toBe('WORKTREE_LEASE_NOT_ACTIVE');
    expect(worktree.reason).toContain('status=released');
    expect(worktree.reason).toContain('remainingMs=');
    expect(container.code).toBe('CONTAINER_LEASE_NOT_ACTIVE');
    expect(container.reason).toContain('status=active');
    expect(container.reason).toContain('remainingMs=');
  });

  it('when an active lease matches the request or has no request id, should allow via the lease', () => {
    // given: active worktree and container leases for rid-1
    // when: each fallback is consulted with the matching rid and with null
    // then: all four allow with the lease attached and no grant
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'w-ok', rid: 'rid-1' });
    writeContainerLease(root, { leaseId: 'c-ok', rid: 'rid-1' });
    const matched = decideFromLease(makeInput(root, { leaseId: 'w-ok', requestId: 'rid-1' }));
    const unscoped = decideFromLease(makeInput(root, { leaseId: 'w-ok' }));
    const containerMatched = decideFromContainerLease(
      makeInput(root, { containerLeaseId: 'c-ok', requestId: 'rid-1' })
    );
    const containerUnscoped = decideFromContainerLease(
      makeInput(root, { containerLeaseId: 'c-ok' })
    );
    for (const decision of [matched, unscoped, containerMatched, containerUnscoped]) {
      expect(decision.allow).toBe(true);
      if (!decision.allow) continue;
      expect(decision.authorization).toBeNull();
      expect(decision.remaining).toBe(0);
      expect(decision.viaLease).not.toBeNull();
    }
    if (matched.allow) expect(matched.viaLease?.leaseId).toBe('w-ok');
    if (containerMatched.allow) expect(containerMatched.viaLease?.leaseId).toBe('c-ok');
  });
});

describe('render — decision shape', () => {
  it('when a lease allows, should expose exactly allow, authorization, remaining and viaLease', () => {
    // given: an active worktree lease
    // when: the fallback returns an allow decision
    // then: the decision has only the four allow fields
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'w-shape', rid: 'rid-1' });
    const decision = decideFromLease(makeInput(root, { leaseId: 'w-shape' }));
    expect(Object.keys(decision).sort()).toEqual([
      'allow',
      'authorization',
      'remaining',
      'viaLease'
    ]);
    expect(decision).toMatchObject({ allow: true, authorization: null, remaining: 0 });
  });

  it('when a lease denies, should expose exactly allow, code, reason and remediation', () => {
    // given: a temp root with no lease file
    // when: the fallback returns a deny decision
    // then: the decision has only the four deny fields
    const root = makeRoot();
    const decision = decideFromContainerLease(makeInput(root, { containerLeaseId: 'missing' }));
    expect(Object.keys(decision).sort()).toEqual(['allow', 'code', 'reason', 'remediation']);
    expect(decision.allow).toBe(false);
  });
});

describe('a11y — remediation wording', () => {
  it('when no worktree lease exists, should point to both grant and spawn commands', () => {
    // given: a temp root with no lease file
    // when: the worktree fallback denies
    // then: the remediation names both ways to authorize the operation
    const root = makeRoot();
    const decision = decideFromLease(makeInput(root, { leaseId: 'missing' }));
    expect(decision.allow).toBe(false);
    if (decision.allow) return;
    expect(decision.remediation).toContain('peaks worktree auth grant');
    expect(decision.remediation).toContain('peaks worktree spawn');
  });

  it('when a lease is malformed, should tell the operator to delete it and that the gate fails closed', () => {
    // given: a malformed container lease file
    // when: the container fallback reads it
    // then: the remediation tells the operator to delete the file and explains fail-closed
    const root = makeRoot();
    const sessionDir = getSessionDir(root, SID);
    const file = containerLeaseFilePath(sessionDir, 'bad-a11y');
    writeMalformed(file);
    const decision = decideFromContainerLease(makeInput(root, { containerLeaseId: 'bad-a11y' }));
    expect(decision.allow).toBe(false);
    if (decision.allow) return;
    expect(decision.remediation).toContain(`rm ${file}`);
    expect(decision.remediation).toContain('never fails open on a malformed lease');
  });

  it('when a container lease is inactive, should direct the operator to release then spawn', () => {
    // given: a released container lease
    // when: the container fallback denies it
    // then: the remediation names the release and spawn commands with the lease id
    const root = makeRoot();
    writeContainerLease(root, { leaseId: 'c-rel', rid: 'rid-1', released: true });
    const decision = decideFromContainerLease(makeInput(root, { containerLeaseId: 'c-rel' }));
    expect(decision.allow).toBe(false);
    if (decision.allow) return;
    expect(decision.remediation).toContain('peaks container release --lease-id c-rel');
    expect(decision.remediation).toContain('peaks container spawn');
  });
});
