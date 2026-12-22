// tests/unit/services/sc/sc-service-impact.test.ts
//
// Coverage for change traceability, change impact, artifact retention and
// commit-boundary recording in sc-service-impact. Config and session resolution
// are mocked through module seams; workspace status/session bindings use real
// filesystem fixtures under os.tmpdir().
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const mocks = vi.hoisted(() => ({
  workspace: null as
    import('../../../../src/services/config/config-types.js').WorkspaceConfig | null,
  resolveArtifactSession: vi.fn()
}));

vi.mock('../../../../src/services/config/config-service.js', () => ({
  getWorkspaceConfigForPath: () => mocks.workspace,
  getWorkspaceConfig: (workspaceId: string) =>
    mocks.workspace?.workspaceId === workspaceId ? mocks.workspace : null,
  getWorkspaceConfigForCurrentPath: () => mocks.workspace
}));

vi.mock('../../../../src/services/sc/sc-service-session-resolver.js', () => ({
  resolveArtifactSession: mocks.resolveArtifactSession
}));

import {
  createArtifactRetentionReport,
  createChangeImpact,
  getChangeTraceabilityStatus,
  recordCommitBoundary
} from '../../../../src/services/sc/sc-service-impact.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions('tests/unit/services/sc/sc-service-impact.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sc-impact-'));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function makeWorkspace(root: string, overrides: Partial<WorkspaceConfig> = {}): WorkspaceConfig {
  return {
    workspaceId: 'ws-1',
    name: 'Workspace',
    rootPath: root,
    installedCapabilityIds: [],
    ...overrides
  };
}

beforeEach(() => {
  mocks.workspace = null;
  mocks.resolveArtifactSession.mockReset();
  mocks.resolveArtifactSession.mockReturnValue({
    resolvedSessionId: null,
    candidateSources: []
  });
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — getChangeTraceabilityStatus workspace states', () => {
  it('when no workspace matches the cwd, should report the unconfigured fallback status', () => {
    // given: no workspace resolved for the current path
    // when: getChangeTraceabilityStatus runs
    // then: it returns the unconfigured envelope with placeholder artifact paths and one action
    const result = getChangeTraceabilityStatus();

    expect(result.sessionId).toBeNull();
    expect(result.hasArtifactRepo).toBe(false);
    expect(result.artifactSyncStatus).toBe('unknown');
    expect(result.localArtifactPath).toBe('.peaks-artifacts');
    expect(result.requiredArtifacts).toEqual([
      {
        name: 'retention-boundary.md',
        path: resolve('.peaks', '<session-id>', 'sc', 'retention-boundary.md'),
        exists: false
      },
      {
        name: 'change-impact.json',
        path: resolve('.peaks', '<session-id>', 'sc', 'change-impact.json'),
        exists: false
      },
      {
        name: 'coverage-report.md',
        path: resolve('.peaks', '<session-id>', 'rd', 'coverage-report.md'),
        exists: false
      }
    ]);
    expect(result.nextActions).toEqual([
      'Add a workspace: peaks config workspace add --id <id> --name <name> --path <path>'
    ]);
  });

  it('when a workspace has no session binding or repo, should request init and report pending', () => {
    // given: a local-only workspace whose artifact root directory does not exist yet
    // when: getChangeTraceabilityStatus runs
    // then: the session placeholder path is used and only the init action is suggested
    const root = tempRoot();
    const store = join(root, 'store');
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: { mode: 'local', localPath: store }
    });

    const result = getChangeTraceabilityStatus();

    expect(result.sessionId).toBeNull();
    expect(result.hasArtifactRepo).toBe(false);
    expect(result.artifactSyncStatus).toBe('pending');
    expect(result.localArtifactPath).toBe(resolve(store));
    expect(result.requiredArtifacts.map((a) => a.path)).toEqual([
      resolve(store, '.peaks', '_runtime', '<session-id>', 'sc', 'retention-boundary.md'),
      resolve(store, '.peaks', '_runtime', '<session-id>', 'sc', 'change-impact.json'),
      resolve(store, '.peaks', '_runtime', '<session-id>', 'rd', 'coverage-report.md')
    ]);
    expect(result.requiredArtifacts.every((a) => a.exists === false)).toBe(true);
    expect(result.nextActions).toEqual([
      'Run `peaks workspace init` to bind a session for this workspace'
    ]);
  });

  it('when an artifact repo is configured and pending, should suggest both init and sync', () => {
    // given: a remote-sync workspace missing its local artifact directory and no session
    // when: getChangeTraceabilityStatus runs
    // then: hasArtifactRepo is true and both next actions are listed
    const root = tempRoot();
    const store = join(root, 'store');
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: {
        mode: 'local-with-remote-sync',
        localPath: store,
        remote: { provider: 'github', owner: 'acme', name: 'artifacts' }
      }
    });

    const result = getChangeTraceabilityStatus();

    expect(result.hasArtifactRepo).toBe(true);
    expect(result.artifactSyncStatus).toBe('pending');
    expect(result.nextActions).toEqual([
      'Run `peaks workspace init` to bind a session for this workspace',
      'Run peaks artifacts sync --workspace ws-1 --dry-run'
    ]);
  });

  it('when a session is bound and one artifact exists, should report bound paths and no actions', () => {
    // given: a synced remote workspace with a valid session binding and one retained artifact
    // when: getChangeTraceabilityStatus runs
    // then: only the existing artifact is true and no next actions are suggested
    const root = tempRoot();
    const store = join(root, 'store');
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: {
        mode: 'local-with-remote-sync',
        localPath: store,
        remote: { provider: 'github', owner: 'acme', name: 'artifacts' }
      }
    });
    writeFileAt(
      join(store, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({ sessionId: 'sess-bound', projectRoot: store })
    );
    writeFileAt(
      join(store, '.peaks', '_runtime', 'sess-bound', 'sc', 'retention-boundary.md'),
      '# boundary\n'
    );

    const result = getChangeTraceabilityStatus();

    expect(result.sessionId).toBe('sess-bound');
    expect(result.hasArtifactRepo).toBe(true);
    expect(result.artifactSyncStatus).toBe('synced');
    expect(result.localArtifactPath).toBe(resolve(store));
    expect(result.requiredArtifacts).toEqual([
      {
        name: 'retention-boundary.md',
        path: resolve(store, '.peaks', '_runtime', 'sess-bound', 'sc', 'retention-boundary.md'),
        exists: true
      },
      {
        name: 'change-impact.json',
        path: resolve(store, '.peaks', '_runtime', 'sess-bound', 'sc', 'change-impact.json'),
        exists: false
      },
      {
        name: 'coverage-report.md',
        path: resolve(store, '.peaks', '_runtime', 'sess-bound', 'rd', 'coverage-report.md'),
        exists: false
      }
    ]);
    expect(result.nextActions).toEqual([]);
  });

  it('when a session is bound in a local workspace, should report synced with empty actions', () => {
    // given: a plain workspace whose default artifact directory exists with a session binding
    // when: getChangeTraceabilityStatus runs
    // then: sync state is synced and no repo means no sync suggestion
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    const artifactRoot = join(root, '.peaks', 'artifacts');
    mkdirSync(artifactRoot, { recursive: true });
    writeFileAt(
      join(artifactRoot, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({ sessionId: 'sess-local', projectRoot: artifactRoot })
    );

    const result = getChangeTraceabilityStatus();

    expect(result.sessionId).toBe('sess-local');
    expect(result.hasArtifactRepo).toBe(false);
    expect(result.artifactSyncStatus).toBe('synced');
    expect(result.localArtifactPath).toBe(resolve(artifactRoot));
    expect(result.nextActions).toEqual([]);
  });
});

describe('behavior — createChangeImpact and retention reports', () => {
  it('when no workspace exists and arrays are omitted, should return the unconfigured impact', () => {
    // given: no workspace and only a session id
    // when: createChangeImpact runs
    // then: optional arrays default to empty and sync pointers use the local fallback
    const result = createChangeImpact({ sessionId: 'sess-1' });

    expect(result).toEqual({
      sessionId: 'sess-1',
      sourceArtifacts: [],
      affectedModules: [],
      affectedFiles: [],
      qaImpact: { coverageDelta: null, testCount: 0, status: 'unknown' },
      riskImpact: {
        level: 'medium',
        factors: ['Manual review required', 'No automated gates detected']
      },
      syncPointers: { artifactRepo: null, lastSync: null, localPath: '.peaks-artifacts' }
    });
  });

  it('when a workspace has a gitlab remote and arrays are supplied, should echo them with its url', () => {
    // given: a gitlab remote-sync workspace and explicit impact arrays
    // when: createChangeImpact runs
    // then: all arrays are preserved and the gitlab remote url plus local path are reported
    const root = tempRoot();
    const store = join(root, 'store');
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: {
        mode: 'local-with-remote-sync',
        localPath: store,
        remote: { provider: 'gitlab', owner: 'org', name: 'repo' }
      }
    });

    const result = createChangeImpact({
      sessionId: 'sess-2',
      sourceArtifacts: ['prd.md'],
      affectedModules: ['dashboard'],
      affectedFiles: ['src/a.ts']
    });

    expect(result.sourceArtifacts).toEqual(['prd.md']);
    expect(result.affectedModules).toEqual(['dashboard']);
    expect(result.affectedFiles).toEqual(['src/a.ts']);
    expect(result.syncPointers).toEqual({
      artifactRepo: 'https://gitlab.com/org/repo.git',
      lastSync: null,
      localPath: resolve(store)
    });
  });

  it('when a workspace has a github legacy repo, should report its github url and default path', () => {
    // given: a workspace with a legacy github artifactRepo and no artifactStorage
    // when: createChangeImpact runs
    // then: the github url is derived and the default artifact path is resolved
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root, {
      artifactRepo: { provider: 'github', owner: 'acme', name: 'artifacts' }
    });

    const result = createChangeImpact({ sessionId: 'sess-3' });

    expect(result.syncPointers.artifactRepo).toBe('https://github.com/acme/artifacts.git');
    expect(result.syncPointers.localPath).toBe(resolve(root, '.peaks', 'artifacts'));
    expect(result.sourceArtifacts).toEqual([]);
  });

  it('when a workspace has no remote, should report null artifact repo', () => {
    // given: a plain workspace without any artifact repository
    // when: createChangeImpact runs
    // then: artifactRepo is null and the default local path is reported
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);

    const result = createChangeImpact({ sessionId: 'sess-4' });

    expect(result.syncPointers.artifactRepo).toBeNull();
    expect(result.syncPointers.localPath).toBe(resolve(root, '.peaks', 'artifacts'));
  });

  it('when retention report arrays are omitted, should default every list to empty', () => {
    // given: only a slice id
    // when: createArtifactRetentionReport runs
    // then: every artifact list is empty with pending status and null commit fields
    const result = createArtifactRetentionReport({ sliceId: 'slice-1' });

    expect(result).toEqual({
      sliceId: 'slice-1',
      prdArtifacts: [],
      rdArtifacts: [],
      qaArtifacts: [],
      coverageArtifacts: [],
      reviewArtifacts: [],
      codeChanges: [],
      retentionStatus: 'pending',
      commitHash: null,
      rollbackPoint: null
    });
  });

  it('when retention report arrays are supplied, should echo every list', () => {
    // given: all six optional artifact lists populated
    // when: createArtifactRetentionReport runs
    // then: every supplied list is returned unchanged
    const result = createArtifactRetentionReport({
      sliceId: 'slice-2',
      prdArtifacts: ['prd.md'],
      rdArtifacts: ['rd.md'],
      qaArtifacts: ['qa.md'],
      coverageArtifacts: ['cov.md'],
      reviewArtifacts: ['rev.md'],
      codeChanges: ['src/a.ts']
    });

    expect(result.prdArtifacts).toEqual(['prd.md']);
    expect(result.rdArtifacts).toEqual(['rd.md']);
    expect(result.qaArtifacts).toEqual(['qa.md']);
    expect(result.coverageArtifacts).toEqual(['cov.md']);
    expect(result.reviewArtifacts).toEqual(['rev.md']);
    expect(result.codeChanges).toEqual(['src/a.ts']);
    expect(result.retentionStatus).toBe('pending');
  });
});

describe('integration — recordCommitBoundary resolution and status mapping', () => {
  it('when no workspace exists, should resolve the session against cwd and map unknown to failed', () => {
    // given: no workspace and a resolver returning a find-fallback session
    // when: recordCommitBoundary runs with no arrays
    // then: cwd is passed to the resolver, syncState is failed and arrays default empty
    mocks.resolveArtifactSession.mockReturnValue({
      resolvedSessionId: '2026-01-01-found',
      candidateSources: ['active-skill', 'find-fallback']
    });

    const result = recordCommitBoundary({ sliceId: 'slice-null' });

    expect(mocks.resolveArtifactSession).toHaveBeenCalledWith(process.cwd(), 'slice-null');
    expect(result.sliceId).toBe('slice-null');
    expect(result.commitHash).toBeNull();
    expect(result.rollbackPoint).toBeNull();
    expect(result.syncState).toBe('failed');
    expect(result.artifacts).toEqual([]);
    expect(result.codeFiles).toEqual([]);
    expect(result.resolvedSessionId).toBe('2026-01-01-found');
    expect(result.candidateSources).toEqual(['active-skill', 'find-fallback']);
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
  });

  it('when a workspace is pending and arrays are supplied, should echo arrays and map pending', () => {
    // given: a workspace whose artifact root is missing and a resolver hit
    // when: recordCommitBoundary runs with populated arrays
    // then: the workspace root is resolved, syncState is pending and arrays are preserved
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: { mode: 'local', localPath: join(root, 'missing-store') }
    });
    mocks.resolveArtifactSession.mockReturnValue({
      resolvedSessionId: 'sess-boundary',
      candidateSources: ['session-json']
    });

    const result = recordCommitBoundary({
      sliceId: 'slice-pending',
      artifacts: ['sc/retention-boundary.md'],
      codeFiles: ['src/a.ts']
    });

    expect(mocks.resolveArtifactSession).toHaveBeenCalledWith(root, 'slice-pending');
    expect(result.syncState).toBe('pending');
    expect(result.artifacts).toEqual(['sc/retention-boundary.md']);
    expect(result.codeFiles).toEqual(['src/a.ts']);
    expect(result.resolvedSessionId).toBe('sess-boundary');
    expect(result.candidateSources).toEqual(['session-json']);
  });

  it('when a workspace is synced, should map the status to synced', () => {
    // given: a workspace whose local artifact directory exists
    // when: recordCommitBoundary runs
    // then: syncState is synced and the commit hash is null outside a git repo
    const root = tempRoot();
    const store = join(root, 'store');
    mkdirSync(store, { recursive: true });
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: { mode: 'local', localPath: store }
    });

    const result = recordCommitBoundary({ sliceId: 'slice-synced' });

    expect(result.syncState).toBe('synced');
    expect(result.commitHash).toBeNull();
    expect(result.rollbackPoint).toBeNull();
    expect(mocks.resolveArtifactSession).toHaveBeenCalledWith(root, 'slice-synced');
  });
});

describe('a11y — human-readable next-action guidance', () => {
  it('when traceability needs setup, should emit plain guidance strings', () => {
    // given: an unconfigured cwd and a pending remote workspace
    // when: getChangeTraceabilityStatus runs for each state
    // then: each action is a readable sentence or cli hint without an envelope
    const unconfigured = getChangeTraceabilityStatus();
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root, {
      artifactStorage: {
        mode: 'local-with-remote-sync',
        localPath: join(root, 'missing'),
        remote: { provider: 'github', owner: 'acme', name: 'artifacts' }
      }
    });
    const pending = getChangeTraceabilityStatus();

    expect(unconfigured.nextActions[0]).toMatch(/^Add a workspace:/);
    expect(pending.nextActions).toEqual(
      expect.arrayContaining([
        expect.stringContaining('peaks workspace init'),
        expect.stringContaining('peaks artifacts sync --workspace ws-1 --dry-run')
      ])
    );
  });
});

describe('render — traceability and boundary envelope keys', () => {
  it('when a committed boundary is produced, should expose the documented keys', () => {
    // given: no workspace and a minimal boundary request
    // when: recordCommitBoundary runs
    // then: the envelope carries exactly the CommitBoundary plus resolver fields
    const result = recordCommitBoundary({ sliceId: 'slice-shape' });

    expect(Object.keys(result).sort()).toEqual([
      'artifacts',
      'candidateSources',
      'codeFiles',
      'commitHash',
      'resolvedSessionId',
      'rollbackPoint',
      'sliceId',
      'syncState',
      'timestamp'
    ]);
  });
});
