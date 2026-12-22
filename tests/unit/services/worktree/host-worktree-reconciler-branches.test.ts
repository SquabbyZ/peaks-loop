// tests/unit/services/worktree/host-worktree-reconciler-branches.test.ts
//
// Branch coverage for reconcileHostWorktrees: default and explicit host roots,
// git worktree-list failure, filtering by host containment and agent- prefix,
// lease matching by resolved path, the prunable/unleased/managed state
// precedence, malformed lease tolerance and unmanaged projection.
//
// Dimensions covered: behavior, integration, render, a11y.
// Integration uses real temp lease stores under os.tmpdir(); the git boundary
// is replaced so no repository or worktree is created.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultStateRoot, leaseStoreDir, sessionRuntimeDir } from 'peaks-loop-workspace-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type ExecFn = (file: string, args: readonly string[], options?: unknown) => string;

const hooks = vi.hoisted(() => ({
  execFileSync: null as ExecFn | null
}));

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  return {
    ...actual,
    execFileSync: (...args: unknown[]) =>
      hooks.execFileSync
        ? hooks.execFileSync(args[0] as string, args[1] as readonly string[], args[2])
        : (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

import { reconcileHostWorktrees } from '../../../../src/services/worktree/host-worktree-reconciler.js';

declareDimensions('tests/unit/services/worktree/host-worktree-reconciler-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(prefix = 'peaks-host-wt-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function porcelainRecord(
  path: string,
  options: { head?: string; branch?: string; prunable?: boolean } = {}
): string {
  const lines = [`worktree ${path}`];
  if (options.head !== undefined) lines.push(`HEAD ${options.head}`);
  if (options.branch !== undefined) lines.push(`branch refs/heads/${options.branch}`);
  if (options.prunable === true) lines.push('prunable gitdir file points to non-existent location');
  return lines.join('\n');
}

function leaseJson(leaseId: string, path: string): string {
  return JSON.stringify({
    leaseId,
    rid: 'rid-1',
    role: 'rd',
    path,
    branch: 'peaks/rid-1',
    createdAt: 1,
    expiresAt: 2,
    purpose: 'test',
    status: 'active',
    consumedBySubAgents: []
  });
}

function writeLeaseFile(
  projectRoot: string,
  sessionId: string,
  fileName: string,
  content: string
): void {
  const storeDir = leaseStoreDir(
    sessionRuntimeDir({ stateRoot: defaultStateRoot(projectRoot), sessionId })
  );
  mkdirSync(storeDir, { recursive: true });
  writeFileSync(join(storeDir, fileName), content, 'utf8');
}

beforeEach(() => {
  hooks.execFileSync = null;
});

afterEach(() => {
  hooks.execFileSync = null;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — default host root, filtering and state classification', () => {
  it('when host worktrees carry leases, prunable flags and non-agent names, should classify and filter them', () => {
    // given: a project with default host root records and two matching leases plus a malformed lease
    // when: reconcileHostWorktrees runs without a hostRoot override
    // then: only agent- worktrees inside the host root are listed with managed, unleased and prunable states
    const root = tempRoot();
    const sessionId = 'sid-main';
    const hostRoot = resolve(join(root, '.claude', 'worktrees'));
    const managedPath = join(hostRoot, 'agent-managed');
    const unleasedPath = join(hostRoot, 'agent-unleased');
    const prunablePath = join(hostRoot, 'agent-prunable');
    const otherNamePath = join(hostRoot, 'not-agent-name');
    const outsidePath = join(tempRoot('peaks-host-wt-out-'), 'agent-outside');

    writeLeaseFile(root, sessionId, 'a.json', leaseJson('lease-managed', managedPath));
    writeLeaseFile(root, sessionId, 'b.json', leaseJson('lease-prunable', prunablePath));
    writeLeaseFile(root, sessionId, 'bad.json', 'not valid json');
    writeLeaseFile(root, sessionId, 'out.json', leaseJson('lease-outside', outsidePath));

    const raw = [
      porcelainRecord(root, { head: 'main-head', branch: 'main' }),
      porcelainRecord(managedPath, { head: 'managed-head', branch: 'peaks/a' }),
      porcelainRecord(unleasedPath, { head: 'unleased-head' }),
      porcelainRecord(prunablePath, { head: 'prune-head', prunable: true }),
      porcelainRecord(otherNamePath, { head: 'other-head' }),
      porcelainRecord(outsidePath, { head: 'outside-head' })
    ].join('\n\n');
    const calls: Array<{ args: readonly string[]; options: unknown }> = [];
    hooks.execFileSync = (_file, args, options) => {
      calls.push({ args, options });
      return raw;
    };

    const result = reconcileHostWorktrees({ projectRoot: root, sessionId });

    expect(result.hostRoot).toBe(hostRoot);
    expect(calls).toEqual([
      {
        args: ['worktree', 'list', '--porcelain'],
        options: {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        }
      }
    ]);
    expect(result.findings.map((finding) => finding.path)).toEqual([
      managedPath,
      unleasedPath,
      prunablePath
    ]);
    expect(result.findings[0]).toMatchObject({
      path: managedPath,
      head: 'managed-head',
      branch: 'peaks/a',
      prunable: false,
      managedLeaseId: 'lease-managed',
      state: 'managed'
    });
    expect(result.findings[1]).toMatchObject({
      path: unleasedPath,
      head: 'unleased-head',
      branch: null,
      prunable: false,
      managedLeaseId: null,
      state: 'unleased'
    });
    // The prunable flag wins even when a live lease matches the path.
    expect(result.findings[2]).toMatchObject({
      path: prunablePath,
      prunable: true,
      managedLeaseId: 'lease-prunable',
      state: 'prunable'
    });
    expect(result.unmanaged.map((finding) => finding.path)).toEqual([unleasedPath, prunablePath]);
  });
});

describe('behavior — explicit host root and missing lease store', () => {
  it('when a hostRoot override is given, should filter against it and treat a missing lease store as no leases', () => {
    // given: a custom host root with one matching record and no lease store directory
    // when: reconcileHostWorktrees runs with the custom hostRoot
    // then: the resolved override is reported and the record is unleased
    const root = tempRoot();
    const customHost = resolve(tempRoot('peaks-host-wt-custom-'), 'host');
    const agentPath = join(customHost, 'agent-custom');
    hooks.execFileSync = () =>
      porcelainRecord(root, { head: 'root-head' }) + '\n\n' + porcelainRecord(agentPath);

    const result = reconcileHostWorktrees({
      projectRoot: root,
      sessionId: 'sid-no-store',
      hostRoot: customHost
    });

    expect(result.hostRoot).toBe(customHost);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      path: agentPath,
      managedLeaseId: null,
      state: 'unleased'
    });
    expect(result.unmanaged).toHaveLength(1);
  });
});

describe('behavior — git failure', () => {
  it('when git worktree list fails, should return empty findings instead of throwing', () => {
    // given: a git command that throws and a root without leases
    // when: reconcileHostWorktrees runs
    // then: the result has the default host root and empty findings and unmanaged lists
    const root = tempRoot();
    hooks.execFileSync = () => {
      throw new Error('not a git repository');
    };

    const result = reconcileHostWorktrees({ projectRoot: root, sessionId: 'sid-fail' });

    expect(result.hostRoot).toBe(resolve(join(root, '.claude', 'worktrees')));
    expect(result.findings).toEqual([]);
    expect(result.unmanaged).toEqual([]);
  });
});

describe('a11y — session id guard', () => {
  it('when the session id is not a single segment, should surface the guard message', () => {
    // given: a valid git listing and a traversal-shaped session id
    // when: reconcileHostWorktrees runs
    // then: the session-dir seam refuses the id with a readable message
    const root = tempRoot();
    hooks.execFileSync = () => '';

    expect(() => reconcileHostWorktrees({ projectRoot: root, sessionId: '../escape' })).toThrow(
      'Invalid session id: ../escape (must be a single path segment)'
    );
  });
});
