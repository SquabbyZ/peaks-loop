// tests/unit/services/artifacts/workspace-service-sync.test.ts
//
// Coverage for executeArtifactSync clone/fetch/pull flows, auth env plumbing
// and secret redaction. Config lookups and git execution are module mocks;
// filesystem paths live under os.tmpdir().
// Dimensions covered: behavior, integration, a11y.
// render (result envelope shape) is covered by workspace-service.test.ts.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  getLocalArtifactPath
} from '../../../../src/services/artifacts/workspace-service.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/artifacts/workspace-service-sync.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'sync result envelope shape assertions live in workspace-service.test.ts'
    }
  ]
);

const roots: string[] = [];
let savedGhToken: string | undefined;

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-workspace-sync-'));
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

describe('behavior — executeArtifactSync', () => {
  it('when no workspace resolves, should return the missing-workspace result', async () => {
    // given: config lookups returning null for both an id and the current path
    // when: executeArtifactSync runs for each
    // then: the result reports the id or unknown, a missing-workspace error and no side effects
    const byId = await executeArtifactSync('ws-missing');
    const byPath = await executeArtifactSync();

    expect(byId).toEqual({
      workspaceId: 'ws-missing',
      success: false,
      localPath: '.peaks-artifacts',
      remoteUrl: null,
      commands: [],
      output: [],
      error: 'Workspace not found'
    });
    expect(byPath.workspaceId).toBe('unknown');
    expect(mocks.execCommand).not.toHaveBeenCalled();
  });

  it('when the workspace is local-only, should succeed without running git', async () => {
    // given: a workspace with no remote repo and local storage mode
    // when: executeArtifactSync runs
    // then: it reports local storage configured and runs no command
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactStorage: { mode: 'local' } });
    useWorkspace(workspace);

    const result = await executeArtifactSync('ws-1');

    expect(result.success).toBe(true);
    expect(result.remoteUrl).toBeNull();
    expect(result.commands).toEqual([]);
    expect(result.output).toEqual(['Local artifact storage is configured']);
    expect(mocks.getWorkspaceConfig).toHaveBeenCalledWith('ws-1');
    expect(mocks.execCommand).not.toHaveBeenCalled();
  });

  it('when the remote repo is configured and no local clone exists, should clone it', async () => {
    // given: a github remote workspace whose artifact directory does not exist yet
    // when: executeArtifactSync runs with a succeeding git command
    // then: it clones into the local path and reports the clone output
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);

    const result = await executeArtifactSync();

    expect(mocks.getWorkspaceConfigForCurrentPath).toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.remoteUrl).toBe('https://github.com/acme/artifacts.git');
    expect(result.localPath).toBe(localPath);
    expect(result.commands).toEqual([
      `git clone https://github.com/acme/artifacts.git "${localPath}"`
    ]);
    expect(result.output).toEqual([`Cloned artifact repository to ${localPath}`]);
    expect('error' in result).toBe(false);
    expect(mocks.execCommand).toHaveBeenCalledWith(
      'git',
      ['clone', 'https://github.com/acme/artifacts.git', localPath],
      { env: undefined }
    );
  });

  it('when clone fails, should redact secrets and return a failure result', async () => {
    // given: a failing git clone whose error message contains a tokenized URL
    // when: executeArtifactSync runs
    // then: the result fails with a redacted Clone failed message and empty output
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mocks.execCommand.mockRejectedValue(
      new Error('fatal https://x-access-token:secret123@github.com/acme/artifacts')
    );

    const result = await executeArtifactSync('ws-1');

    expect(result.success).toBe(false);
    expect(result.output).toEqual([]);
    expect(result.commands).toHaveLength(1);
    expect(result.error).toContain('Clone failed:');
    expect(result.error).toContain('https://x-access-token:***@github.com');
    expect(result.error).not.toContain('secret123');
  });

  it('when clone fails with a non-Error rejection, should stringify the failure', async () => {
    // given: a clone rejection that is a plain string
    // when: executeArtifactSync runs
    // then: the error message embeds the stringified rejection
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mocks.execCommand.mockRejectedValue('plain clone failure');

    const result = await executeArtifactSync('ws-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Clone failed: plain clone failure');
  });

  it('when a local clone exists, should fetch and pull main successfully', async () => {
    // given: a gitlab workspace whose local artifact directory already exists
    // when: executeArtifactSync runs with succeeding git commands
    // then: both fetch and pull run with cwd set and both outputs are reported
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: gitlabRepo });
    useWorkspace(workspace);
    const localPath = getLocalArtifactPath(workspace);
    mkdirSync(localPath, { recursive: true });

    const result = await executeArtifactSync('ws-1');

    expect(result.success).toBe(true);
    expect(result.remoteUrl).toBe('https://gitlab.com/acme/artifacts.git');
    expect(result.commands).toEqual([
      `cd "${localPath}" && git fetch origin`,
      `cd "${localPath}" && git pull origin main`
    ]);
    expect(result.output).toEqual(['Fetched latest from remote', 'Pulled latest changes']);
    expect(mocks.execCommand).toHaveBeenNthCalledWith(1, 'git', ['fetch', 'origin'], {
      cwd: localPath,
      env: undefined
    });
    expect(mocks.execCommand).toHaveBeenNthCalledWith(2, 'git', ['pull', 'origin', 'main'], {
      cwd: localPath,
      env: undefined
    });
  });

  it('when fetch fails on an existing clone, should return Sync failed with empty output', async () => {
    // given: an existing clone directory and a rejecting fetch command
    // when: executeArtifactSync runs
    // then: the failure stops before pull and reports no output
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mkdirSync(getLocalArtifactPath(workspace), { recursive: true });
    mocks.execCommand.mockRejectedValue(new Error('fetch boom'));

    const result = await executeArtifactSync();

    expect(result.success).toBe(false);
    expect(result.error).toBe('Sync failed: fetch boom');
    expect(result.output).toEqual([]);
    expect(mocks.execCommand).toHaveBeenCalledTimes(1);
  });

  it('when fetch fails with a non-Error rejection, should stringify the failure', async () => {
    // given: an existing clone directory and a fetch rejecting with a plain string
    // when: executeArtifactSync runs
    // then: the Sync failed message embeds the stringified rejection
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mkdirSync(getLocalArtifactPath(workspace), { recursive: true });
    mocks.execCommand.mockRejectedValue('plain fetch failure');

    const result = await executeArtifactSync();

    expect(result.success).toBe(false);
    expect(result.error).toBe('Sync failed: plain fetch failure');
  });

  it('when pull fails after fetch, should keep the fetch output', async () => {
    // given: a fetch that succeeds followed by a rejecting pull
    // when: executeArtifactSync runs
    // then: the error is reported while Fetched latest from remote remains in output
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mkdirSync(getLocalArtifactPath(workspace), { recursive: true });
    mocks.execCommand.mockResolvedValueOnce('').mockRejectedValueOnce(new Error('pull boom'));

    const result = await executeArtifactSync();

    expect(result.success).toBe(false);
    expect(result.error).toBe('Sync failed: pull boom');
    expect(result.output).toEqual(['Fetched latest from remote']);
  });

  it('when GH_TOKEN is set for a github repo, should pass basic auth env and redact it', async () => {
    // given: GH_TOKEN set and a github remote whose clone fails with the token echoed
    // when: executeArtifactSync runs
    // then: the env carries base64 basic auth and the failure redacts both token forms
    const token = 'ghp_test_token_value';
    process.env.GH_TOKEN = token;
    const encoded = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mocks.execCommand.mockRejectedValue(new Error(`bad authorization ${token} ${encoded}`));

    const result = await executeArtifactSync('ws-1');

    const options = mocks.execCommand.mock.calls[0]?.[2] as { env?: NodeJS.ProcessEnv };
    expect(options.env?.GIT_CONFIG_COUNT).toBe('1');
    expect(options.env?.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraheader');
    expect(options.env?.GIT_CONFIG_VALUE_0).toBe(`AUTHORIZATION: basic ${encoded}`);
    expect(result.error).toContain('***');
    expect(result.error).not.toContain(token);
    expect(result.error).not.toContain(encoded);
  });

  it('when a gitlab repo has GH_TOKEN set, should not pass the github auth env', async () => {
    // given: GH_TOKEN set but the remote is gitlab
    // when: executeArtifactSync runs a clone
    // then: the git command receives an undefined env
    process.env.GH_TOKEN = 'ghp_unused';
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: gitlabRepo });
    useWorkspace(workspace);

    await executeArtifactSync('ws-1');

    expect(mocks.execCommand).toHaveBeenCalledWith('git', expect.arrayContaining(['clone']), {
      env: undefined
    });
  });
});

describe('a11y — sync failure messages name the failed phase', () => {
  it('when clone or sync fails, should prefix the error with the failed phase', async () => {
    // given: a failing clone and a workspace with a missing local dir for clone failure
    // when: executeArtifactSync runs
    // then: the message tells a person whether clone or sync failed
    const root = tempRoot();
    const workspace = makeWorkspace(root, { artifactRepo: githubRepo });
    useWorkspace(workspace);
    mocks.execCommand.mockRejectedValueOnce(new Error('network down'));
    const cloneFailure = await executeArtifactSync('ws-1');

    mkdirSync(getLocalArtifactPath(workspace), { recursive: true });
    mocks.execCommand.mockRejectedValueOnce(new Error('fetch down'));
    const syncFailure = await executeArtifactSync('ws-1');

    expect(cloneFailure.error).toBe('Clone failed: network down');
    expect(syncFailure.error).toBe('Sync failed: fetch down');
  });
});
