// tests/unit/services/artifacts/workspace-service.test.ts
//
// Coverage for artifact workspace validation, status/plan reporting and
// helper re-exports. Config lookups and git execution are injected through
// module mocks; filesystem paths live under os.tmpdir().
// Dimensions covered: render, behavior, a11y.
// integration (git command execution + auth env) lives in
// workspace-service-sync.test.ts.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const mocks = vi.hoisted(() => ({
  getWorkspaceConfig: vi.fn(),
  getWorkspaceConfigForCurrentPath: vi.fn(),
  execCommand: vi.fn()
}));

vi.mock('../../../../src/services/config/config-service.js', () => ({
  getWorkspaceConfig: mocks.getWorkspaceConfig,
  getWorkspaceConfigForCurrentPath: mocks.getWorkspaceConfigForCurrentPath
}));
vi.mock('../../../../src/shared/process.js', () => ({
  execCommand: mocks.execCommand
}));

import {
  executeArtifactSync,
  getArtifactRemoteRepo,
  getArtifactWorkspaceStatus,
  getLocalArtifactPath,
  hasValidArtifactWorkspace,
  isArtifactWorkspaceOutsideTarget,
  planArtifactSync
} from '../../../../src/services/artifacts/workspace-service.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/artifacts/workspace-service.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'git command execution and auth env integration live in workspace-service-sync.test.ts'
    }
  ]
);

const roots: string[] = [];
let savedGhToken: string | undefined;

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-workspace-service-'));
  roots.push(root);
  return root;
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

const githubRepo = { provider: 'github' as const, owner: 'acme', name: 'artifacts' };
const gitlabRepo = { provider: 'gitlab' as const, owner: 'acme', name: 'artifacts' };

function useWorkspace(workspace: WorkspaceConfig): void {
  mocks.getWorkspaceConfig.mockReturnValue(workspace);
  mocks.getWorkspaceConfigForCurrentPath.mockReturnValue(workspace);
}

function writeMarkerAt(artifactRoot: string): void {
  mkdirSync(join(artifactRoot, '.peaks'), { recursive: true });
  writeFileSync(join(artifactRoot, '.peaks', 'config.json'), '{}\n', 'utf8');
}

beforeEach(() => {
  savedGhToken = process.env.GH_TOKEN;
  delete process.env.GH_TOKEN;
  mocks.getWorkspaceConfig.mockReset();
  mocks.getWorkspaceConfigForCurrentPath.mockReset();
  mocks.execCommand.mockReset();
  mocks.getWorkspaceConfig.mockReturnValue(null);
  mocks.getWorkspaceConfigForCurrentPath.mockReturnValue(null);
  mocks.execCommand.mockResolvedValue('');
});

afterEach(() => {
  if (savedGhToken === undefined) delete process.env.GH_TOKEN;
  else process.env.GH_TOKEN = savedGhToken;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — workspace validation and storage helpers', () => {
  it('when asked whether an artifact workspace is outside the target, should always allow', () => {
    // given: a workspace and paths that look identical
    // when: isArtifactWorkspaceOutsideTarget runs
    // then: it currently reports true for every input (documented stub behavior)
    const root = tempRoot();
    const workspace = makeWorkspace(root);

    expect(isArtifactWorkspaceOutsideTarget(workspace, root)).toBe(true);
    expect(isArtifactWorkspaceOutsideTarget(workspace)).toBe(true);
  });

  it('when an artifact marker exists, should accept the workspace as valid', () => {
    // given: a workspace whose default artifact root contains .peaks/config.json
    // when: hasValidArtifactWorkspace runs
    // then: the workspace is valid and a missing marker path is rejected
    const root = tempRoot();
    const workspace = makeWorkspace(root);
    const artifactRoot = getLocalArtifactPath(workspace);
    writeMarkerAt(artifactRoot);

    expect(hasValidArtifactWorkspace(workspace)).toBe(true);
    expect(hasValidArtifactWorkspace(workspace, join(root, 'missing'))).toBe(false);
  });

  it('when the artifact marker is missing, should reject the workspace', () => {
    // given: a workspace root without the .peaks/config.json marker
    // when: hasValidArtifactWorkspace runs
    // then: the validation returns false
    const root = tempRoot();
    const workspace = makeWorkspace(root);

    expect(hasValidArtifactWorkspace(workspace)).toBe(false);
  });

  it('when resolving artifact storage helpers, should honor storage mode and custom path', () => {
    // given: workspaces with default path, custom local path and legacy vs storage-mode remotes
    // when: the re-exported helpers run
    // then: local paths resolve and storage mode selects the remote repo
    const root = tempRoot();
    const plain = makeWorkspace(root);
    const custom = makeWorkspace(root, {
      artifactStorage: { mode: 'local', localPath: join(root, 'store') }
    });
    const synced = makeWorkspace(root, {
      artifactRepo: githubRepo,
      artifactStorage: { mode: 'local-with-remote-sync', remote: gitlabRepo }
    });
    const localOnly = makeWorkspace(root, {
      artifactRepo: githubRepo,
      artifactStorage: { mode: 'local' }
    });

    expect(getLocalArtifactPath(plain)).toBe(resolve(root, '.peaks', 'artifacts'));
    expect(getLocalArtifactPath(custom)).toBe(resolve(root, 'store'));
    expect(getArtifactRemoteRepo(plain)).toBeNull();
    expect(getArtifactRemoteRepo(synced)).toEqual(gitlabRepo);
    expect(getArtifactRemoteRepo(localOnly)).toBeNull();
    expect(getArtifactRemoteRepo(makeWorkspace(root, { artifactRepo: githubRepo }))).toEqual(
      githubRepo
    );
  });
});

describe('behavior — status and sync planning', () => {
  it('when no workspace resolves, should return the unconfigured status with next actions', () => {
    // given: config lookups returning null for an id and for the current path
    // when: getArtifactWorkspaceStatus runs for each
    // then: the status is unconfigured with the workspace add instruction
    const byId = getArtifactWorkspaceStatus('ws-missing');
    const byPath = getArtifactWorkspaceStatus();

    expect(byId).toEqual({
      workspaceId: 'ws-missing',
      localPath: '.peaks-artifacts',
      configured: false,
      syncStatus: 'unknown',
      lastSync: null,
      hasLocalChanges: false,
      artifactRepo: null,
      nextActions: [
        'Add a workspace with: peaks config workspace add --id <id> --name <name> --path <path>'
      ]
    });
    expect(byPath.workspaceId).toBe('unknown');
  });

  it('when a workspace has no local directory, should report pending status and dry-run action', () => {
    // given: a workspace with a remote repo but no local artifact directory
    // when: getArtifactWorkspaceStatus runs
    // then: configured is true, syncStatus pending and the dry-run command is suggested
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);

    const status = getArtifactWorkspaceStatus('ws-1');

    expect(status.workspaceId).toBe('ws-1');
    expect(status.configured).toBe(true);
    expect(status.syncStatus).toBe('pending');
    expect(status.artifactRepo).toEqual(githubRepo);
    expect(status.nextActions).toEqual(['Run peaks artifacts sync --workspace ws-1 --dry-run']);
  });

  it('when a local-only workspace directory exists, should report synced and local-ready', () => {
    // given: a local-only workspace whose artifact directory exists
    // when: getArtifactWorkspaceStatus runs
    // then: syncStatus is synced and nextActions announces the local storage path
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactStorage: { mode: 'local' } });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);
    mkdirSync(localPath, { recursive: true });

    const status = getArtifactWorkspaceStatus();

    expect(status.syncStatus).toBe('synced');
    expect(status.artifactRepo).toBeNull();
    expect(status.nextActions).toEqual([`Local artifact storage ready at ${localPath}`]);
  });

  it('when planning without a workspace, should return the add-repo instruction', () => {
    // given: no configured workspace
    // when: planArtifactSync runs with default and explicit options
    // then: it returns the unknown/id workspace with the add-repo command and dryRun flag
    const defaultPlan = planArtifactSync();
    const explicitPlan = planArtifactSync('ws-missing', false);

    expect(defaultPlan).toEqual({
      workspaceId: 'unknown',
      dryRun: true,
      localPath: '.peaks-artifacts',
      remoteUrl: null,
      plannedCommands: [
        'No artifact repo configured — add one with peaks config workspace add --provider github --repo-owner <owner> --repo-name <name>'
      ]
    });
    expect(explicitPlan.workspaceId).toBe('ws-missing');
    expect(explicitPlan.dryRun).toBe(false);
  });

  it('when planning a local-only workspace, should list local storage commands', () => {
    // given: a workspace with local-only storage and dryRun false
    // when: planArtifactSync runs
    // then: three comment lines describe local storage and no remote sync
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactStorage: { mode: 'local' } });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);

    const plan = planArtifactSync('ws-1', false);

    expect(plan.remoteUrl).toBeNull();
    expect(plan.dryRun).toBe(false);
    expect(plan.plannedCommands).toEqual([
      '# Local artifact storage for workspace ws-1',
      `# Local: ${localPath}`,
      '# No remote repository is configured or required'
    ]);
  });

  it('when planning a remote dry-run, should render the full sync plan with remote URL', () => {
    // given: a workspace with a github remote and dryRun true
    // when: planArtifactSync runs
    // then: five comment lines describe the local path, remote and dry-run marker
    const root = tempRoot();
    const workspace = makeWorkspace(root, {
      artifactStorage: { mode: 'local-with-remote-sync', remote: githubRepo }
    });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);

    const plan = planArtifactSync('ws-1');

    expect(plan.remoteUrl).toBe('https://github.com/acme/artifacts.git');
    expect(plan.plannedCommands).toEqual([
      '# Sync plan for workspace ws-1',
      `# Local: ${localPath}`,
      '# Remote: https://github.com/acme/artifacts.git',
      '# peaks artifacts sync --workspace ws-1',
      '# (dry-run only — no changes made)'
    ]);
  });

  it('when planning a remote execution, should emit the confirmation commands', () => {
    // given: a workspace with a gitlab remote and dryRun false
    // when: planArtifactSync runs
    // then: the plan asks confirmation and says it exits 1 if unconfirmed
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: gitlabRepo });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);

    const plan = planArtifactSync('ws-1', false);

    expect(plan.remoteUrl).toBe('https://gitlab.com/acme/artifacts.git');
    expect(plan.plannedCommands).toEqual([
      '# Sync execution for workspace ws-1',
      `# Confirm: will sync ${localPath} with https://gitlab.com/acme/artifacts.git`,
      '# Exit 1 if not confirmed'
    ]);
  });
});

describe('render — result and status envelope shapes', () => {
  it('when sync fails, should include error while success omits the error key', async () => {
    // given: a failing clone and a succeeding local-only workspace
    // when: executeArtifactSync runs for each
    // then: only the failed envelope carries the optional error key
    const root = tempRoot();
    const failing = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(failing);
    mocks.execCommand.mockRejectedValue(new Error('clone boom'));
    const failed = await executeArtifactSync('ws-1');

    const local = makeWorkspace(root, { artifactStorage: { mode: 'local' } });
    useWorkspace(local);
    const succeeded = await executeArtifactSync('ws-1');

    expect(Object.keys(failed).sort()).toEqual([
      'commands',
      'error',
      'localPath',
      'output',
      'remoteUrl',
      'success',
      'workspaceId'
    ]);
    expect('error' in succeeded).toBe(false);
    expect(Object.keys(succeeded).sort()).toEqual([
      'commands',
      'localPath',
      'output',
      'remoteUrl',
      'success',
      'workspaceId'
    ]);
  });

  it('when status is reported, should contain every documented status field', () => {
    // given: a configured workspace
    // when: getArtifactWorkspaceStatus runs
    // then: the envelope exposes all eight status fields
    const root = tempRoot();
    useWorkspace(makeWorkspace(root, { artifactRepo: githubRepo }));

    const status = getArtifactWorkspaceStatus('ws-1');

    expect(Object.keys(status).sort()).toEqual([
      'artifactRepo',
      'configured',
      'hasLocalChanges',
      'lastSync',
      'localPath',
      'nextActions',
      'syncStatus',
      'workspaceId'
    ]);
  });
});

describe('a11y — messages guide a person toward the next action', () => {
  it('when sync or planning needs setup, should tell the person what to do next', () => {
    // given: no configured workspace
    // when: status and plan are requested
    // then: both messages name the workspace add command and required fields
    const status = getArtifactWorkspaceStatus('ws-missing');
    const plan = planArtifactSync('ws-missing');

    expect(status.nextActions[0]).toContain('peaks config workspace add');
    expect(status.nextActions[0]).toContain('--id <id>');
    expect(plan.plannedCommands[0]).toContain('peaks config workspace add');
    expect(plan.plannedCommands[0]).toContain('--repo-owner <owner>');
  });

  it('when a remote sync plan is shown, should state whether it is dry-run or needs confirmation', () => {
    // given: a remote workspace planned as dry-run and as execution
    // when: planArtifactSync runs for each
    // then: the commands clearly distinguish a read-only plan from a confirmation step
    const root = tempRoot();
    useWorkspace(makeWorkspace(root, { artifactRepo: githubRepo }));

    const dryRun = planArtifactSync('ws-1', true);
    const execution = planArtifactSync('ws-1', false);

    expect(dryRun.plannedCommands.join('\n')).toContain('dry-run only — no changes made');
    expect(execution.plannedCommands.join('\n')).toContain('Confirm: will sync');
    expect(execution.plannedCommands.join('\n')).toContain('Exit 1 if not confirmed');
  });
});
