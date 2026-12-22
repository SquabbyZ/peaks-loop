// tests/unit/services/artifacts/artifact-service.test.ts
//
// Coverage for artifact init planning, guided setup detection, environment
// probes (git, GH_TOKEN, SSH key) and the static status descriptor. Config
// lookups, git subprocess execution and homedir are mocked; SSH key fixtures
// live under os.tmpdir().
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';
import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({
  home: '',
  gitAvailable: true,
  workspace: null as WorkspaceConfig | null,
  gitCalls: [] as unknown[][],
  workspaceLookups: [] as string[]
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (...args: unknown[]) => {
      sandbox.gitCalls.push(args);
      if (!sandbox.gitAvailable) throw new Error('git unavailable');
      return Buffer.from('git version 2');
    }
  };
});
vi.mock('../../../../src/services/config/config-service.js', () => ({
  getWorkspaceConfigForPath: (path: string) => {
    sandbox.workspaceLookups.push(path);
    return sandbox.workspace;
  },
  getWorkspaceConfig: () => null,
  getWorkspaceConfigForCurrentPath: () => null
}));

import {
  createArtifactInitPlan,
  createGuidedArtifactSetup,
  getArtifactStatus
} from '../../../../src/services/artifacts/artifact-service.js';

declareDimensions('tests/unit/services/artifacts/artifact-service.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const githubRepo = { provider: 'github' as const, owner: 'acme', name: 'artifacts' };
const gitlabRepo = { provider: 'gitlab' as const, owner: 'acme', name: 'artifacts' };
const roots: string[] = [];
let savedHome: string | undefined;
let savedGhToken: string | undefined;

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-artifact-service-'));
  roots.push(root);
  return root;
}

function writeSshKey(home: string, keyName: string): void {
  const sshDir = join(home, '.ssh');
  mkdirSync(sshDir, { recursive: true });
  writeFileSync(join(sshDir, keyName), 'private-key\n', 'utf8');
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
  savedHome = process.env.HOME;
  savedGhToken = process.env.GH_TOKEN;
  const root = tempRoot();
  sandbox.home = join(root, 'home');
  mkdirSync(sandbox.home, { recursive: true });
  process.env.HOME = sandbox.home;
  delete process.env.GH_TOKEN;
  sandbox.gitAvailable = true;
  sandbox.workspace = null;
  sandbox.gitCalls = [];
  sandbox.workspaceLookups = [];
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  if (savedGhToken === undefined) delete process.env.GH_TOKEN;
  else process.env.GH_TOKEN = savedGhToken;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — init plan and guided setup step selection', () => {
  it('when only provider and name are given, should plan a private remote-first dry-run', () => {
    // given: only provider and name supplied to the init plan builder
    // when: createArtifactInitPlan runs
    // then: defaults fill visibility, local path, dryRun and fixed actions
    const plan = createArtifactInitPlan({ provider: 'github', name: 'my-artifacts' });

    expect(plan).toEqual({
      provider: 'github',
      name: 'my-artifacts',
      visibility: 'private',
      localPath: '.peaks-artifacts',
      remoteFirst: true,
      dryRun: true,
      plannedActions: [
        'confirm creation of private github artifact repository',
        'verify authentication without storing tokens',
        'create or link remote artifact repository my-artifacts',
        'prepare local working copy at .peaks-artifacts',
        'write artifact repository creation report'
      ],
      tokenPolicy:
        'Use provider auth/CLI or environment tokens only; never write tokens to skills, artifacts, config, or reports.'
    });
  });

  it('when custom localPath and dryRun are given, should reflect them in fields and actions', () => {
    // given: a gitlab plan with a custom local path and dryRun disabled
    // when: createArtifactInitPlan runs
    // then: the custom path and flag appear in the plan and action list
    const customPath = join(tempRoot(), 'custom-artifacts');

    const plan = createArtifactInitPlan({
      provider: 'gitlab',
      name: 'team-repo',
      localPath: customPath,
      dryRun: false
    });

    expect(plan.provider).toBe('gitlab');
    expect(plan.name).toBe('team-repo');
    expect(plan.visibility).toBe('private');
    expect(plan.remoteFirst).toBe(true);
    expect(plan.localPath).toBe(customPath);
    expect(plan.dryRun).toBe(false);
    expect(plan.plannedActions[0]).toBe('confirm creation of private gitlab artifact repository');
    expect(plan.plannedActions[2]).toBe('create or link remote artifact repository team-repo');
    expect(plan.plannedActions[3]).toBe(`prepare local working copy at ${customPath}`);
  });

  it('when no workspace resolves, should report the configure step and local defaults', () => {
    // given: config lookup returning no workspace
    // when: createGuidedArtifactSetup runs
    // then: it reports detect, configure, nullable ids and the default local path
    const setup = createGuidedArtifactSetup();

    expect(setup).toEqual({
      step: 'detect',
      workspaceId: null,
      workspacePath: null,
      provider: null,
      repoOwner: null,
      repoName: null,
      localPath: '.peaks-artifacts',
      remoteUrl: null,
      validationResult: {
        workspaceExists: false,
        gitAvailable: true,
        ghTokenAvailable: false,
        sshKeyAvailable: false
      },
      nextStep: 'configure',
      guidance: [
        'Step 1: Detect current workspace and environment',
        '  - Workspace: not configured',
        '  - Git available: yes',
        '  - GH_TOKEN environment variable: not set',
        '  - SSH key for code push: not found',
        '',
        'Step 2: Configure artifact repository',
        '  - Optional for local-only storage',
        '  - Run: peaks artifacts init --provider github --name <repo> --dry-run',
        '  - Or add to workspace: peaks config workspace add --id <id> --provider github --repo-owner <owner> --repo-name <name>',
        '',
        'Step 3: Validate setup',
        '  - Run: peaks sc status',
        '  - Run: peaks artifacts workspace',
        '',
        'Step 4: Complete',
        '  - Local artifact storage is ready'
      ]
    });
    expect(sandbox.workspaceLookups).toEqual([process.cwd()]);
  });

  it('when a local-only workspace exists, should complete with the derived artifact path', () => {
    // given: a configured workspace with no remote artifact repository
    // when: createGuidedArtifactSetup runs
    // then: the step is complete, workspace fields resolve and local storage is ready
    const root = tempRoot();
    sandbox.workspace = makeWorkspace(root);

    const setup = createGuidedArtifactSetup();

    expect(setup.step).toBe('detect');
    expect(setup.workspaceId).toBe('ws-1');
    expect(setup.workspacePath).toBe(root);
    expect(setup.provider).toBeNull();
    expect(setup.repoOwner).toBeNull();
    expect(setup.repoName).toBeNull();
    expect(setup.localPath).toBe(resolve(root, '.peaks', 'artifacts'));
    expect(setup.remoteUrl).toBeNull();
    expect(setup.validationResult.workspaceExists).toBe(true);
    expect(setup.nextStep).toBe('complete');
    expect(setup.guidance[1]).toBe('  - Workspace: ws-1');
    expect(setup.guidance.at(-1)).toBe('  - Local artifact storage is ready');
  });

  it('when a workspace has a github remote repo, should choose the validate step and github URL', () => {
    // given: a workspace with a github artifact repo
    // when: createGuidedArtifactSetup runs
    // then: provider, owner, name, github remote URL and validate step are reported
    const root = tempRoot();
    sandbox.workspace = makeWorkspace(root, { artifactRepo: githubRepo });

    const setup = createGuidedArtifactSetup();

    expect(setup.provider).toBe('github');
    expect(setup.repoOwner).toBe('acme');
    expect(setup.repoName).toBe('artifacts');
    expect(setup.remoteUrl).toBe('https://github.com/acme/artifacts.git');
    expect(setup.localPath).toBe(resolve(root, '.peaks', 'artifacts'));
    expect(setup.nextStep).toBe('validate');
    expect(setup.guidance.at(-1)).toBe(
      '  - Artifact sync is ready when workspace has remote artifact storage configured'
    );
  });

  it('when a workspace uses remote-sync storage with gitlab, should honor custom path and gitlab URL', () => {
    // given: a workspace with local-with-remote-sync storage pointing at gitlab and a custom path
    // when: createGuidedArtifactSetup runs
    // then: the store path and gitlab remote URL are reported for the validate step
    const root = tempRoot();
    const customPath = join(root, 'custom-store');
    sandbox.workspace = makeWorkspace(root, {
      artifactStorage: {
        mode: 'local-with-remote-sync',
        localPath: customPath,
        remote: gitlabRepo
      }
    });

    const setup = createGuidedArtifactSetup();

    expect(setup.provider).toBe('gitlab');
    expect(setup.repoOwner).toBe('acme');
    expect(setup.repoName).toBe('artifacts');
    expect(setup.remoteUrl).toBe('https://gitlab.com/acme/artifacts.git');
    expect(setup.localPath).toBe(customPath);
    expect(setup.nextStep).toBe('validate');
  });
});

describe('render — status descriptor and envelope shapes', () => {
  it('when status is queried, should return the static remote-first descriptor', () => {
    // given: the artifact status function with no external state
    // when: getArtifactStatus runs
    // then: the exact remote-first descriptor and next action return
    expect(getArtifactStatus()).toEqual({
      mode: 'remote-first',
      supportedProviders: ['github', 'gitlab'],
      localPath: '.peaks-artifacts',
      configured: false,
      nextActions: ['Run peaks artifacts init --provider gitlab --name <repo> --dry-run']
    });
  });

  it('when envelopes are returned, should expose only their documented keys', () => {
    // given: an init plan and a guided setup
    // when: both builders run
    // then: their top-level and validation keys match the documented shapes
    const plan = createArtifactInitPlan({ provider: 'github', name: 'shape' });
    const setup = createGuidedArtifactSetup();

    expect(Object.keys(plan).sort()).toEqual([
      'dryRun',
      'localPath',
      'name',
      'plannedActions',
      'provider',
      'remoteFirst',
      'tokenPolicy',
      'visibility'
    ]);
    expect(Object.keys(setup).sort()).toEqual([
      'guidance',
      'localPath',
      'nextStep',
      'provider',
      'remoteUrl',
      'repoName',
      'repoOwner',
      'step',
      'validationResult',
      'workspaceId',
      'workspacePath'
    ]);
    expect(Object.keys(setup.validationResult).sort()).toEqual([
      'ghTokenAvailable',
      'gitAvailable',
      'sshKeyAvailable',
      'workspaceExists'
    ]);
  });
});

describe('integration — environment and subprocess probes', () => {
  it('when git is missing while GH_TOKEN and an SSH key exist, should report each probe accurately', () => {
    // given: a throwing git probe, a whitespace GH_TOKEN and an ed25519 SSH key
    // when: createGuidedArtifactSetup runs before and after setting a real token
    // then: git and ssh are detected, the blank token is absent and the real one present
    sandbox.gitAvailable = false;
    process.env.GH_TOKEN = '   ';
    writeSshKey(sandbox.home, 'id_ed25519');

    const blankToken = createGuidedArtifactSetup();

    expect(blankToken.validationResult).toEqual({
      workspaceExists: false,
      gitAvailable: false,
      ghTokenAvailable: false,
      sshKeyAvailable: true
    });
    expect(blankToken.guidance[2]).toBe('  - Git available: no');
    expect(blankToken.guidance[3]).toBe('  - GH_TOKEN environment variable: not set');
    expect(blankToken.guidance[4]).toBe('  - SSH key for code push: available');
    expect(sandbox.gitCalls[0]).toEqual(['git', ['--version'], { windowsHide: true }]);

    process.env.GH_TOKEN = 'ghp_test_token';
    const withToken = createGuidedArtifactSetup();

    expect(withToken.validationResult.ghTokenAvailable).toBe(true);
    expect(withToken.guidance[3]).toBe('  - GH_TOKEN environment variable: available');
  });

  it('when HOME is unset, should fall back to homedir for the SSH key probe', () => {
    // given: HOME removed and a mocked homedir holding an id_rsa key
    // when: createGuidedArtifactSetup runs
    // then: the homedir fallback finds the key and reports ssh available
    const altHome = join(tempRoot(), 'alt-home');
    mkdirSync(altHome, { recursive: true });
    writeSshKey(altHome, 'id_rsa');
    sandbox.home = altHome;
    delete process.env.HOME;

    const setup = createGuidedArtifactSetup();

    expect(setup.validationResult.sshKeyAvailable).toBe(true);
    expect(setup.guidance[4]).toBe('  - SSH key for code push: available');
  });

  it('when no SSH key file is present, should report ssh as not found', () => {
    // given: a home directory with no .ssh key files
    // when: createGuidedArtifactSetup runs
    // then: sshKeyAvailable is false and guidance says not found
    const setup = createGuidedArtifactSetup();

    expect(setup.validationResult.sshKeyAvailable).toBe(false);
    expect(setup.guidance[4]).toBe('  - SSH key for code push: not found');
  });
});

describe('a11y — guidance walks a person through setup in plain lines', () => {
  it('when setup is unconfigured, should name each step and its command', () => {
    // given: no configured workspace
    // when: createGuidedArtifactSetup runs
    // then: guidance names the configure, validate and complete steps and commands
    const setup = createGuidedArtifactSetup();
    const text = setup.guidance.join('\n');

    expect(setup.nextStep).toBe('configure');
    expect(text).toContain('Step 1: Detect current workspace and environment');
    expect(text).toContain('Workspace: not configured');
    expect(text).toContain('Step 2: Configure artifact repository');
    expect(text).toContain('peaks artifacts init --provider github --name <repo> --dry-run');
    expect(text).toContain('peaks config workspace add --id <id>');
    expect(text).toContain('Step 3: Validate setup');
    expect(text).toContain('peaks sc status');
    expect(text).toContain('peaks artifacts workspace');
    expect(text).toContain('Step 4: Complete');
    expect(text).toContain('Local artifact storage is ready');
  });

  it('when setup reaches step four, should state whether sync or local storage is ready', () => {
    // given: a local-only workspace and a workspace with a github remote
    // when: createGuidedArtifactSetup runs for each
    // then: the final line distinguishes local storage readiness from sync readiness
    sandbox.workspace = makeWorkspace(tempRoot());
    const local = createGuidedArtifactSetup();

    sandbox.workspace = makeWorkspace(tempRoot(), { artifactRepo: githubRepo });
    const remote = createGuidedArtifactSetup();

    expect(local.nextStep).toBe('complete');
    expect(local.guidance.at(-1)).toBe('  - Local artifact storage is ready');
    expect(remote.nextStep).toBe('validate');
    expect(remote.guidance.at(-1)).toBe(
      '  - Artifact sync is ready when workspace has remote artifact storage configured'
    );
  });

  it('when environment probes fail, should plainly state no git and not found SSH key', () => {
    // given: git unavailable and neither GH_TOKEN nor SSH keys present
    // when: createGuidedArtifactSetup runs
    // then: every missing probe is phrased as no, not set or not found
    sandbox.gitAvailable = false;

    const setup = createGuidedArtifactSetup();

    expect(setup.guidance[2]).toBe('  - Git available: no');
    expect(setup.guidance[3]).toBe('  - GH_TOKEN environment variable: not set');
    expect(setup.guidance[4]).toBe('  - SSH key for code push: not found');
  });
});
