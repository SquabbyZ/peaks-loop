// tests/unit/services/hooks/worktree-authorization-evaluate-fallbacks.test.ts
//
// 4-dimension unit test for the worktree authorization gate's fail-closed file
// handling, worktree and container lease fallbacks, and host Agent provenance.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { evaluateWorktreeAuth } from '../../../../src/services/hooks/worktree-authorization-evaluate.js';
import { worktreeAuthFilePath } from '../../../../src/services/hooks/worktree-authorization-file.js';
import type {
  AuthorizationFile,
  WorktreeAuthCheckInput,
  WorktreeAuthorization
} from '../../../../src/services/hooks/worktree-authorization-types.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  containerLeaseFilePath,
  finalizeContainerLease,
  serializeContainerLease
} from '../../../../src/services/container/container-lease.js';
import { finalizeLease, leaseFilePath, serializeLease } from 'peaks-loop-workspace-runtime';
import {
  createDispatchProvenanceToken,
  writeDispatchProvenance
} from '../../../../src/services/worktree/dispatch-provenance.js';

declareDimensions('tests/unit/services/hooks/worktree-authorization-evaluate-fallbacks.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = '2026-12-22-eval-test';
const FUTURE = '9999-12-31T23:59:59.999Z';
const PAST = '2000-01-01T00:00:00.000Z';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-worktree-eval-'));
  roots.push(root);
  return root;
}

function makeGrant(overrides: Partial<WorktreeAuthorization> = {}): WorktreeAuthorization {
  return {
    operation: 'git-worktree',
    reason: 'user approved the operation',
    promptHash: null,
    requestId: null,
    issuedAt: '2026-12-22T00:00:00.000Z',
    expiresAt: FUTURE,
    consume: false,
    consumed: false,
    ...overrides
  };
}

function makeFile(grants: ReadonlyArray<WorktreeAuthorization>): AuthorizationFile {
  return {
    schemaVersion: 1,
    sessionId: SID,
    createdAt: '2026-12-22T00:00:00.000Z',
    grants
  };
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

function writeAuthFile(root: string, grants: ReadonlyArray<WorktreeAuthorization>): string {
  const path = worktreeAuthFilePath(root, SID);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(makeFile(grants), null, 2)}\n`, 'utf8');
  return path;
}

function writeWorktreeLease(
  root: string,
  opts: { leaseId: string; rid: string; expiresAt?: number }
): void {
  const sessionDir = getSessionDir(root, SID);
  const lease = finalizeLease({
    leaseId: opts.leaseId,
    rid: opts.rid,
    role: 'rd',
    path: join(sessionDir, 'worktrees', opts.leaseId),
    branch: `peaks/${opts.leaseId}`,
    createdAt: Date.now(),
    expiresAt: opts.expiresAt ?? Date.now() + 60_000,
    purpose: 'unit test lease'
  });
  const file = leaseFilePath(sessionDir, opts.leaseId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serializeLease(lease), 'utf8');
}

function writeContainerLease(root: string, opts: { leaseId: string; rid: string }): void {
  const sessionDir = getSessionDir(root, SID);
  const lease = finalizeContainerLease({
    leaseId: opts.leaseId,
    rid: opts.rid,
    role: 'rd',
    path: '/tmp/container-work',
    image: 'node:22-slim',
    containerId: `container-${opts.leaseId}`,
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    purpose: 'unit test container lease'
  });
  const file = containerLeaseFilePath(sessionDir, opts.leaseId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, serializeContainerLease(lease), 'utf8');
}

function writeProvenance(root: string, requestId: string, leaseId: string): string {
  const token = createDispatchProvenanceToken({ sessionId: SID, requestId, leaseId });
  writeDispatchProvenance({
    projectRoot: root,
    record: {
      schemaVersion: 1,
      token,
      sessionId: SID,
      requestId,
      leaseId,
      isolation: 'worktree',
      issuedAt: '2026-12-22T00:00:00.000Z'
    }
  });
  return token;
}

describe('integration — fail-closed auth file handling', () => {
  it('when the auth file contains invalid JSON, should deny as invalid with delete guidance', () => {
    // given: a malformed worktree-auth.json file
    // when: evaluateWorktreeAuth reads it
    // then: it denies with the invalid-file code and names the file in remediation
    const root = makeRoot();
    const path = worktreeAuthFilePath(root, SID);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{not valid json', 'utf8');
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_FILE_INVALID');
      expect(decision.reason).toContain('worktree-auth.json present but invalid');
      expect(decision.reason).toContain('invalid JSON');
      expect(decision.remediation).toContain(`rm ${path}`);
      expect(decision.remediation).toContain('--operation git-worktree');
    }
  });

  it('when reading the auth path throws a non-invalid error, should report the IO error branch', () => {
    // given: a directory placed at the worktree-auth.json path
    // when: evaluateWorktreeAuth attempts to read it
    // then: it denies with the IO-error wording and retry guidance
    const root = makeRoot();
    const path = worktreeAuthFilePath(root, SID);
    mkdirSync(path, { recursive: true });
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_FILE_INVALID');
      expect(decision.reason).toContain('worktree-auth.json IO error:');
      expect(decision.remediation).toContain('and retry');
    }
  });
});

describe('integration — lease fallback paths', () => {
  it('when no grant and no lease id exist, should deny with the no-authorization denial', () => {
    // given: an empty temp project and null lease ids
    // when: evaluateWorktreeAuth runs
    // then: the original no-authorization denial is returned
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
      expect(decision.reason).toContain('No current-task user authorization');
    }
  });

  it('when lease ids are empty or undefined, should treat them as absent', () => {
    // given: empty leaseId and undefined containerLeaseId runtime values
    // when: evaluateWorktreeAuth runs
    // then: it returns the no-authorization denial
    const root = makeRoot();
    const input = {
      ...makeInput(root),
      leaseId: '',
      containerLeaseId: undefined as unknown as string | null
    };
    const decision = evaluateWorktreeAuth(input);
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.reason).toContain('No current-task user authorization');
  });

  it('when only a missing container lease is named, should deny with container file invalid', () => {
    // given: no grant file and a containerLeaseId with no lease file
    // when: evaluateWorktreeAuth runs
    // then: the container lease path fails closed
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(makeInput(root, { containerLeaseId: 'missing-cid' }));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('CONTAINER_LEASE_FILE_INVALID');
      expect(decision.reason).toContain('No container lease at');
      expect(decision.reason).toContain('leaseId=missing-cid');
      expect(decision.remediation).toContain('peaks container spawn');
    }
  });

  it('when a missing worktree lease is named without a container id, should return the lease denial', () => {
    // given: no grant file and a leaseId with no lease file
    // when: evaluateWorktreeAuth runs
    // then: the worktree lease not-found denial is returned
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(makeInput(root, { leaseId: 'missing-lease' }));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
      expect(decision.reason).toContain('No worktree auth grant AND no lease at');
      expect(decision.reason).toContain('leaseId=missing-lease');
    }
  });

  it('when a missing worktree lease and a container id are both named, should fall through to the container lease', () => {
    // given: a missing worktree lease id and a container lease id
    // when: evaluateWorktreeAuth runs
    // then: the container lease check produces the denial
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(
      makeInput(root, { leaseId: 'missing-lease', containerLeaseId: 'missing-cid' })
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('CONTAINER_LEASE_FILE_INVALID');
      expect(decision.reason).toContain('leaseId=missing-cid');
    }
  });

  it('when an expired grant exists but an active worktree lease matches, should allow via lease', () => {
    // given: an expired grant and an active worktree lease for rid-1
    // when: evaluateWorktreeAuth runs with that lease id
    // then: it allows with authorization null and the lease as viaLease
    const root = makeRoot();
    writeAuthFile(root, [makeGrant({ expiresAt: PAST })]);
    writeWorktreeLease(root, { leaseId: 'active-lease', rid: 'rid-1' });
    const decision = evaluateWorktreeAuth(makeInput(root, { leaseId: 'active-lease' }));
    expect(decision.allow).toBe(true);
    if (decision.allow) {
      expect(decision.authorization).toBeNull();
      expect(decision.remaining).toBe(0);
      expect(decision.viaLease?.leaseId).toBe('active-lease');
    }
  });

  it('when no worktree lease id is set but an active container lease matches, should allow via container lease', () => {
    // given: no grant file and an active container lease for rid-1
    // when: evaluateWorktreeAuth runs with the container lease id
    // then: it allows with authorization null and the container lease as viaLease
    const root = makeRoot();
    writeContainerLease(root, { leaseId: 'active-cid', rid: 'rid-1' });
    const decision = evaluateWorktreeAuth(makeInput(root, { containerLeaseId: 'active-cid' }));
    expect(decision.allow).toBe(true);
    if (decision.allow) {
      expect(decision.authorization).toBeNull();
      expect(decision.viaLease?.leaseId).toBe('active-cid');
    }
  });
});

describe('behavior — host Agent isolation provenance', () => {
  it('when an Agent worktree call has no provenance token, should deny as unmanaged', () => {
    // given: an Agent worktree input without dispatchProvenanceToken
    // when: evaluateWorktreeAuth runs
    // then: it returns the host-isolation denial
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree',
        leaseId: 'lease-1',
        requestId: 'rid-1'
      })
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('HOST_AGENT_ISOLATION_UNMANAGED');
      expect(decision.reason).toContain('lacks a matching Peaks dispatch provenance record');
      expect(decision.remediation).toContain('Peaks sub-agent dispatch');
    }
  });

  it('when a provenance token is malformed or has no record, should deny as unmanaged', () => {
    // given: an Agent worktree input carrying a short invalid token
    // when: evaluateWorktreeAuth runs
    // then: provenance lookup fails and returns the host-isolation denial
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree',
        leaseId: 'lease-1',
        requestId: 'rid-1',
        dispatchProvenanceToken: 'short'
      })
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe('HOST_AGENT_ISOLATION_UNMANAGED');
  });

  it('when provenance exists but lease id is null or mismatched, should deny as unmanaged', () => {
    // given: a valid provenance record for lease-1 and inputs with no lease or lease-2
    // when: evaluateWorktreeAuth runs
    // then: neither input satisfies the provenance lease match
    const root = makeRoot();
    const token = writeProvenance(root, 'rid-1', 'lease-1');
    const base = {
      toolName: 'Agent' as const,
      command: null,
      isolation: 'worktree',
      requestId: 'rid-1',
      dispatchProvenanceToken: token
    };
    const noLease = evaluateWorktreeAuth(makeInput(root, { ...base, leaseId: null }));
    const wrongLease = evaluateWorktreeAuth(makeInput(root, { ...base, leaseId: 'lease-2' }));
    for (const decision of [noLease, wrongLease]) {
      expect(decision.allow).toBe(false);
      if (!decision.allow) expect(decision.code).toBe('HOST_AGENT_ISOLATION_UNMANAGED');
    }
  });

  it('when provenance exists and the input request id differs, should deny as unmanaged', () => {
    // given: provenance scoped to rid-1 and an input carrying rid-2
    // when: evaluateWorktreeAuth runs
    // then: the request-id mismatch rejects provenance matching
    const root = makeRoot();
    const token = writeProvenance(root, 'rid-1', 'lease-1');
    const decision = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree',
        leaseId: 'lease-1',
        requestId: 'rid-2',
        dispatchProvenanceToken: token
      })
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) expect(decision.code).toBe('HOST_AGENT_ISOLATION_UNMANAGED');
  });

  it('when provenance matches the lease and rid, should allow through the canonical lease', () => {
    // given: matching provenance, an active lease for rid-1 and both matching and null input rids
    // when: evaluateWorktreeAuth runs for each input
    // then: both allow via the canonical lease using the provenance request id
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'lease-1', rid: 'rid-1' });
    const token = writeProvenance(root, 'rid-1', 'lease-1');
    const matching = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree',
        leaseId: 'lease-1',
        requestId: 'rid-1',
        dispatchProvenanceToken: token
      })
    );
    const nullRid = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree',
        leaseId: 'lease-1',
        requestId: null,
        dispatchProvenanceToken: token
      })
    );
    for (const decision of [matching, nullRid]) {
      expect(decision.allow).toBe(true);
      if (decision.allow) {
        expect(decision.viaLease?.leaseId).toBe('lease-1');
      }
    }
  });
});

describe('render — lease decision shape', () => {
  it('when a lease allows a call, should return allow, authorization null, remaining 0 and viaLease', () => {
    // given: a temp project with an active lease and no grant file
    // when: evaluateWorktreeAuth returns an allow decision
    // then: the decision exposes exactly the four allow fields
    const root = makeRoot();
    writeWorktreeLease(root, { leaseId: 'render-lease', rid: 'rid-1' });
    const decision = evaluateWorktreeAuth(makeInput(root, { leaseId: 'render-lease' }));
    expect(Object.keys(decision).sort()).toEqual([
      'allow',
      'authorization',
      'remaining',
      'viaLease'
    ]);
    expect(decision).toMatchObject({ allow: true, authorization: null, remaining: 0 });
  });
});

describe('a11y — denial guidance wording', () => {
  it('when malformed shape denies the call, should explain that the malformed file is never ignored', () => {
    // given: a worktree-auth.json containing a JSON array instead of an object
    // when: evaluateWorktreeAuth denies the operation
    // then: the remediation explains the fail-closed rule
    const root = makeRoot();
    const path = worktreeAuthFilePath(root, SID);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '[]', 'utf8');
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.reason).toContain('shape does not match AuthorizationFile');
      expect(decision.remediation).toContain(
        'For security, the gate never fails open on a malformed grant file.'
      );
    }
  });

  it('when the unmanaged host-agent denial fires, should direct the reader to Peaks dispatch', () => {
    // given: an Agent worktree input with no provenance token
    // when: evaluateWorktreeAuth denies it
    // then: reason and remediation explain the provenance and routing requirement
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(
      makeInput(root, {
        toolName: 'Agent',
        command: null,
        isolation: 'worktree'
      })
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.reason).toContain('canonical lease');
      expect(decision.remediation).toContain('Route the work through Peaks sub-agent dispatch');
    }
  });
});
