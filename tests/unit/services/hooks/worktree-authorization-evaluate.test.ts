// tests/unit/services/hooks/worktree-authorization-evaluate.test.ts
//
// 4-dimension unit test for the worktree authorization gate decision entry
// points: grant decisions and single-use consume handling.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  decideFromAuthorization,
  evaluateWorktreeAuth
} from '../../../../src/services/hooks/worktree-authorization-evaluate.js';
import { worktreeAuthFilePath } from '../../../../src/services/hooks/worktree-authorization-file.js';
import type {
  AuthorizationFile,
  WorktreeAuthCheckInput,
  WorktreeAuthorization
} from '../../../../src/services/hooks/worktree-authorization-types.js';

declareDimensions('tests/unit/services/hooks/worktree-authorization-evaluate.test.ts', [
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

describe('behavior — decideFromAuthorization', () => {
  it('when no authorization file exists, should deny with the no-authorization code', () => {
    // given: a null authorization file and a Bash worktree input
    // when: decideFromAuthorization runs
    // then: the denial names the operation and session
    const decision = decideFromAuthorization(makeInput('root'), 'git-worktree', null);
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
      expect(decision.reason).toContain('"git-worktree"');
      expect(decision.reason).toContain(SID);
      expect(decision.remediation).toContain('git-worktree');
    }
  });

  it('when a live unscoped grant matches the operation, should allow and skip non-matching grants', () => {
    // given: grants for another operation, a consumed grant, an expired grant and a live one
    // when: decideFromAuthorization looks for git-worktree
    // then: it allows with the live grant and reports the full grant count
    const live = makeGrant({ requestId: null });
    const file = makeFile([
      makeGrant({ operation: 'git-stash-mutating' }),
      makeGrant({ consumed: true }),
      makeGrant({ expiresAt: PAST }),
      live
    ]);
    const decision = decideFromAuthorization(makeInput('root'), 'git-worktree', file);
    expect(decision.allow).toBe(true);
    if (decision.allow) {
      expect(decision.authorization).toEqual(live);
      expect(decision.remaining).toBe(4);
      expect(decision.viaLease).toBeNull();
    }
  });

  it('when a live grant is scoped to the current request id, should allow', () => {
    // given: a live grant scoped to rid-A and an input carrying rid-A
    // when: decideFromAuthorization runs
    // then: the scoped grant matches and allows
    const scoped = makeGrant({ requestId: 'rid-A' });
    const decision = decideFromAuthorization(
      makeInput('root', { requestId: 'rid-A' }),
      'git-worktree',
      makeFile([scoped])
    );
    expect(decision.allow).toBe(true);
    if (decision.allow) expect(decision.authorization).toEqual(scoped);
  });

  it('when a live grant is scoped to another request id, should deny with request mismatch', () => {
    // given: a live grant scoped to rid-A and an input carrying rid-B
    // when: decideFromAuthorization runs
    // then: it reports the mismatch with both request ids
    const decision = decideFromAuthorization(
      makeInput('root', { requestId: 'rid-B' }),
      'git-worktree',
      makeFile([makeGrant({ requestId: 'rid-A' })])
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUEST_MISMATCH');
      expect(decision.reason).toContain('requestId=rid-A');
      expect(decision.reason).toContain('requestId=rid-B');
      expect(decision.remediation).toContain('git-worktree');
    }
  });

  it('when grants exist only for another operation, should deny with no-grant-for-operation', () => {
    // given: an authorization file containing only a stash grant
    // when: decideFromAuthorization checks git-worktree
    // then: it reports no grant for the operation
    const decision = decideFromAuthorization(
      makeInput('root'),
      'git-worktree',
      makeFile([makeGrant({ operation: 'git-stash-mutating' })])
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
      expect(decision.reason).toBe('No grant for operation "git-worktree" in this session.');
      expect(decision.remediation).toContain('git-worktree');
    }
  });

  it('when all grants are expired, should deny with the expired code', () => {
    // given: an expired unscoped grant for the operation
    // when: decideFromAuthorization runs
    // then: it reports that all grants have expired
    const decision = decideFromAuthorization(
      makeInput('root'),
      'git-worktree',
      makeFile([makeGrant({ expiresAt: PAST })])
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.code).toBe('WORKTREE_USER_AUTH_EXPIRED');
      expect(decision.reason).toContain('have expired');
      expect(decision.remediation).toContain('default TTL is 5 minutes');
    }
  });

  it('when the only unexpired grants are consumed, should deny with consumed-grants for matching or null rid', () => {
    // given: a consumed unexpired grant scoped to rid-A
    // when: decideFromAuthorization runs for rid-A and for a null request id
    // then: both calls report consumed grants rather than a mismatch
    const consumed = makeGrant({ requestId: 'rid-A', consumed: true });
    const matching = decideFromAuthorization(
      makeInput('root', { requestId: 'rid-A' }),
      'git-worktree',
      makeFile([consumed])
    );
    const nullRid = decideFromAuthorization(
      makeInput('root', { requestId: null }),
      'git-worktree',
      makeFile([consumed])
    );
    for (const decision of [matching, nullRid]) {
      expect(decision.allow).toBe(false);
      if (!decision.allow) {
        expect(decision.code).toBe('WORKTREE_USER_AUTH_REQUIRED');
        expect(decision.reason).toContain('already consumed');
      }
    }
  });
});

describe('behavior — evaluateWorktreeAuth pass-through and grant consumption', () => {
  it('when the tool call is not worktree-mutating, should pass through with synthetic allow', () => {
    // given: a non-worktree tool call and a non-worktree Bash command
    // when: evaluateWorktreeAuth classifies each
    // then: both return a synthetic allow with no lease
    for (const call of [
      makeInput('root', { toolName: 'Other', command: null }),
      makeInput('root', { toolName: 'Bash', command: 'ls -la' })
    ]) {
      const decision = evaluateWorktreeAuth(call);
      expect(decision.allow).toBe(true);
      if (decision.allow) {
        expect(decision.authorization?.reason).toBe('passthrough');
        expect(decision.remaining).toBe(0);
        expect(decision.viaLease).toBeNull();
      }
    }
  });

  it('when a multi-use grant matches, should allow without marking it consumed', () => {
    // given: a valid auth file with a consume=false grant
    // when: evaluateWorktreeAuth authorizes a git worktree command
    // then: the grant is returned and the file stays unconsumed
    const root = makeRoot();
    const grant = makeGrant({ consume: false });
    const path = writeAuthFile(root, [grant]);
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(true);
    if (decision.allow) expect(decision.authorization).toEqual(grant);
    const stored = JSON.parse(readFileSync(path, 'utf8')) as AuthorizationFile;
    expect(stored.grants[0]?.consumed).toBe(false);
  });

  it('when a single-use grant matches, should mark it consumed in the auth file', () => {
    // given: a valid auth file with a consume=true grant
    // when: evaluateWorktreeAuth authorizes a git worktree command
    // then: it allows and rewrites the grant as consumed
    const root = makeRoot();
    const path = writeAuthFile(root, [makeGrant({ consume: true })]);
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(true);
    const stored = JSON.parse(readFileSync(path, 'utf8')) as AuthorizationFile;
    expect(stored.grants[0]?.consumed).toBe(true);
  });

  it('when consuming fails to write, should still allow with remaining zero', () => {
    // given: a single-use grant whose atomic temp path is blocked by a directory
    // when: evaluateWorktreeAuth authorizes the operation
    // then: the best-effort consume failure still returns an allow with remaining 0
    const root = makeRoot();
    const path = writeAuthFile(root, [makeGrant({ consume: true })]);
    mkdirSync(`${path}.tmp`, { recursive: true });
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(decision.allow).toBe(true);
    if (decision.allow) {
      expect(decision.authorization).not.toBeNull();
      expect(decision.remaining).toBe(0);
      expect(decision.viaLease).toBeNull();
    }
  });
});

describe('render — decision output shape', () => {
  it('when a grant allows a call, should return allow, authorization, remaining and viaLease', () => {
    // given: a valid auth file with a matching multi-use grant
    // when: evaluateWorktreeAuth returns an allow decision
    // then: the decision exposes exactly the four allow fields
    const root = makeRoot();
    writeAuthFile(root, [makeGrant()]);
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(Object.keys(decision).sort()).toEqual([
      'allow',
      'authorization',
      'remaining',
      'viaLease'
    ]);
    expect(decision).toMatchObject({ allow: true, remaining: 1, viaLease: null });
  });

  it('when a denial is returned, should expose allow false plus code, reason and remediation', () => {
    // given: a temp project with no authorization records
    // when: evaluateWorktreeAuth returns a denial
    // then: the deny variant carries all four fields
    const root = makeRoot();
    const decision = evaluateWorktreeAuth(makeInput(root));
    expect(Object.keys(decision).sort()).toEqual(['allow', 'code', 'reason', 'remediation']);
  });
});

describe('a11y — denial guidance wording', () => {
  it('when a grant denies for a mismatched rid, should ask to operate under the scoped request', () => {
    // given: a live grant scoped to rid-A and an input carrying rid-B
    // when: decideFromAuthorization returns the denial
    // then: the remediation names the grant's scoped request
    const decision = decideFromAuthorization(
      makeInput('root', { requestId: 'rid-B' }),
      'git-stash-mutating',
      makeFile([makeGrant({ operation: 'git-stash-mutating', requestId: 'rid-A' })])
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.remediation).toContain('Operate under the request the grant is scoped to');
      expect(decision.remediation).toContain('requestId=rid-A');
    }
  });

  it('when a grant denies for exhaustion, should explain single-use consumption guidance', () => {
    // given: a consumed unexpired unscoped grant
    // when: decideFromAuthorization returns the denial
    // then: the remediation mentions the single-use grant and the multi-use caveat
    const decision = decideFromAuthorization(
      makeInput('root'),
      'git-worktree',
      makeFile([makeGrant({ consumed: true })])
    );
    expect(decision.allow).toBe(false);
    if (!decision.allow) {
      expect(decision.remediation).toContain('previous grant was single-use and already consumed');
      expect(decision.remediation).toContain('multi-use grant is possible but should be rare');
    }
  });
});
