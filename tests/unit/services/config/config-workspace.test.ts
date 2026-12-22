// tests/unit/services/config/config-workspace.test.ts
//
// Behavior coverage for the layered workspace registry (user + project
// config.json layers), workspace add/remove/current mutation, path-to-
// workspace resolution, and artifact-workspace marker creation.
// All home and cwd paths are redirected under per-test temp directories: the
// `node:os` homedir mock returns a temp home and `process.cwd` is stubbed to
// a temp project carrying a valid `.peaks/config.json` marker.
//
// Dimensions covered: behavior (merge/mutation/validation), integration
// (real temp config files, markers, path resolution), a11y (unsafe-id error
// text).
// Omitted: render (returns structured config objects, no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '', cwd: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import {
  addWorkspace,
  ensureWorkspaceConfigForCurrentPath,
  ensureWorkspaceConfigForPath,
  getCurrentWorkspaceConfig,
  getWorkspaceConfig,
  getWorkspaceConfigForCurrentPath,
  getWorkspaceConfigForPath,
  removeWorkspace,
  setCurrentWorkspace
} from '../../../../src/services/config/config-workspace.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/config/config-workspace.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns structured workspace objects, not rendered output' }]
);

let home: string;
let projectDir: string;
let userConfigPath: string;
let projectConfigPath: string;
let cleanupDirs: string[];

function workspace(overrides: Partial<WorkspaceConfig> = {}): WorkspaceConfig {
  return {
    workspaceId: 'ws-1',
    name: 'Main',
    rootPath: '/tmp/ws',
    installedCapabilityIds: ['cap-a'],
    ...overrides
  };
}

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(path, JSON.stringify(data, null, 2), 'utf8');
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function writeUserConfig(data: unknown): void {
  writeJson(userConfigPath, data);
}

function writeProjectConfig(data: unknown): void {
  writeJson(projectConfigPath, data);
}

beforeEach(() => {
  cleanupDirs = [];
  home = mkdtempSync(join(tmpdir(), 'peaks-cfgws-home-'));
  sandbox.home = home;
  mkdirSync(join(home, '.peaks'), { recursive: true });
  userConfigPath = join(home, '.peaks', 'config.json');
  projectDir = mkdtempSync(join(tmpdir(), 'peaks-cfgws-project-'));
  cleanupDirs.push(projectDir);
  mkdirSync(join(projectDir, '.peaks'), { recursive: true });
  projectConfigPath = join(projectDir, '.peaks', 'config.json');
  writeJson(projectConfigPath, {});
  sandbox.cwd = projectDir;
  vi.spyOn(process, 'cwd').mockImplementation(() => sandbox.cwd);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});
describe('behavior — layered workspace reads', () => {
  it('when no config layers declare workspaces, should return empty defaults', () => {
    // given: valid empty user and project configs
    // when: workspace lookups run
    // then: every lookup yields null
    expect(getWorkspaceConfig('ws-1')).toBeNull();
    expect(getCurrentWorkspaceConfig()).toBeNull();
    expect(getWorkspaceConfigForPath(projectDir)).toBeNull();
    expect(getWorkspaceConfigForCurrentPath()).toBeNull();
  });
  it('when the user layer declares workspaces and a current pointer, should resolve them', () => {
    // given: a user config with one workspace selected as current
    // when: workspace and current lookups run
    // then: the workspace is returned and the projectRoot argument is ignored
    writeUserConfig({ currentWorkspace: 'u1', workspaces: [workspace({ workspaceId: 'u1' })] });
    expect(getWorkspaceConfig('u1')).toEqual(workspace({ workspaceId: 'u1' }));
    expect(getWorkspaceConfig('u1', '/ignored/project')).toEqual(workspace({ workspaceId: 'u1' }));
    expect(getCurrentWorkspaceConfig()).toEqual(workspace({ workspaceId: 'u1' }));
  });
  it('when the project layer carries a workspace, should merge both layers with project winning duplicates', () => {
    // given: user layer declaring u1/u2 and project layer overriding u1 plus adding p1
    // when: lookups run
    // then: project values win on duplicate ids, both unique ids resolve, and project current wins
    writeUserConfig({
      currentWorkspace: 'u2',
      workspaces: [
        workspace({ workspaceId: 'u1', name: 'User u1' }),
        workspace({ workspaceId: 'u2', name: 'User u2' })
      ]
    });
    writeProjectConfig({
      currentWorkspace: 'p1',
      workspaces: [
        workspace({ workspaceId: 'u1', name: 'Project u1' }),
        workspace({ workspaceId: 'p1', name: 'Project p1' })
      ]
    });
    expect(getWorkspaceConfig('u1')?.name).toBe('Project u1');
    expect(getWorkspaceConfig('u2')?.name).toBe('User u2');
    expect(getWorkspaceConfig('p1')?.name).toBe('Project p1');
    expect(getCurrentWorkspaceConfig()?.workspaceId).toBe('p1');
  });
  it('when the project layer has no current pointer, should fall back to the user pointer', () => {
    // given: user currentWorkspace u1 and an empty project config
    // when: the current workspace config is resolved
    // then: the merged workspace matching the user pointer is returned
    writeUserConfig({ currentWorkspace: 'u1', workspaces: [workspace({ workspaceId: 'u1' })] });
    expect(getCurrentWorkspaceConfig()?.workspaceId).toBe('u1');
  });
  it('when the current pointer names an unknown workspace, should return null', () => {
    // given: a currentWorkspace pointer with no matching entry
    // when: the current workspace config is resolved
    // then: null is returned
    writeUserConfig({ currentWorkspace: 'ghost', workspaces: [workspace({ workspaceId: 'u1' })] });
    expect(getCurrentWorkspaceConfig()).toBeNull();
  });
  it('when a layer config file is a non-record JSON value, should treat it as empty', () => {
    // given: a user config file containing a JSON array
    // when: lookups run and then a workspace is added
    // then: lookups miss and a later add still writes a proper object config
    writeFileSync(userConfigPath, '[]', 'utf8');
    expect(getWorkspaceConfig('ws-1')).toBeNull();
    addWorkspace(workspace({ workspaceId: 'ws-added' }));
    expect(readJson(userConfigPath)).toEqual({
      workspaces: [workspace({ workspaceId: 'ws-added' })]
    });
  });
  it('when raw workspace entries are malformed, should coerce and drop invalid entries', () => {
    // given: user config with a malformed entry next to a valid workspace
    // when: lookups run
    // then: only the valid workspace is returned
    writeUserConfig({
      currentWorkspace: 'ws-ok',
      workspaces: [
        { workspaceId: '..', name: 'Bad', rootPath: '/r', installedCapabilityIds: [] },
        workspace({ workspaceId: 'ws-ok' })
      ]
    });
    expect(getCurrentWorkspaceConfig()).toEqual(workspace({ workspaceId: 'ws-ok' }));
  });
});
describe('behavior — addWorkspace', () => {
  it('when workspace ids are unsafe, should throw the documented validation error', () => {
    // given: unsafe ids covering characters, traversal, and trailing dots
    // when: addWorkspace is called on each
    // then: every call throws the same descriptive error and no file is written
    for (const workspaceId of ['..', 'bad space', 'ws.', 'ws..1', '-lead', '.hidden']) {
      expect(() => addWorkspace(workspace({ workspaceId }))).toThrow(
        'Workspace id must only contain letters, numbers, dots, underscores, or hyphens and must not contain path traversal'
      );
    }
    expect(existsSync(userConfigPath)).toBe(false);
  });
  it('when a new workspace is added to the user layer, should append and preserve other config keys', () => {
    // given: a user config carrying an unrelated key
    // when: a new workspace is added
    // then: the key is preserved and the workspace is appended
    writeUserConfig({ model: 'sonnet' });
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    expect(readJson(userConfigPath)).toEqual({
      model: 'sonnet',
      workspaces: [workspace({ workspaceId: 'ws-1' })]
    });
    expect(getWorkspaceConfig('ws-1')).toEqual(workspace({ workspaceId: 'ws-1' }));
  });
  it('when an existing workspace id is added again, should replace it in place', () => {
    // given: two stored user workspaces
    // when: the first id is added with a new name
    // then: order is preserved and no duplicate is created
    addWorkspace(workspace({ workspaceId: 'ws-1', name: 'First' }));
    addWorkspace(workspace({ workspaceId: 'ws-2', name: 'Second' }));
    addWorkspace(workspace({ workspaceId: 'ws-1', name: 'Updated' }));
    expect(getWorkspaceConfig('ws-1')?.name).toBe('Updated');
    expect(getWorkspaceConfig('ws-2')?.name).toBe('Second');
    expect(readJson(userConfigPath).workspaces).toEqual([
      workspace({ workspaceId: 'ws-1', name: 'Updated' }),
      workspace({ workspaceId: 'ws-2', name: 'Second' })
    ]);
  });
  it('when the project config holds malformed JSON, should recover by writing fresh workspace data', () => {
    // given: a project config marker whose content is not valid JSON
    // when: a workspace is added to the project layer
    // then: the malformed content collapses to an empty object and a valid workspace config is written
    writeFileSync(projectConfigPath, '{not valid json', 'utf8');
    addWorkspace(workspace({ workspaceId: 'recovered-ws' }), 'project');
    expect(readJson(projectConfigPath)).toEqual({
      workspaces: [workspace({ workspaceId: 'recovered-ws' })]
    });
    expect(getWorkspaceConfig('recovered-ws')).toEqual(workspace({ workspaceId: 'recovered-ws' }));
  });
  it('when a workspace is added to the project layer, should write only the project config', () => {
    // given: project config seeded with an existing key and empty user config
    // when: a workspace is added with layer project
    // then: project config carries the workspace and existing key while user config is untouched
    writeProjectConfig({ version: '5.1.33' });
    addWorkspace(workspace({ workspaceId: 'proj-ws' }), 'project');
    expect(readJson(projectConfigPath)).toEqual({
      version: '5.1.33',
      workspaces: [workspace({ workspaceId: 'proj-ws' })]
    });
    expect(existsSync(userConfigPath)).toBe(false);
    expect(getWorkspaceConfig('proj-ws')).toEqual(workspace({ workspaceId: 'proj-ws' }));
  });
});
describe('behavior — removeWorkspace and setCurrentWorkspace', () => {
  it('when removing with unsafe or unknown ids, should return false and leave state intact', () => {
    // given: one stored workspace
    // when: removeWorkspace is called with unsafe and missing ids
    // then: each returns false and the workspace remains
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    expect(removeWorkspace('..')).toBe(false);
    expect(removeWorkspace('ghost')).toBe(false);
    expect(getWorkspaceConfig('ws-1')).toEqual(workspace({ workspaceId: 'ws-1' }));
  });
  it('when removing a non-current workspace, should keep the current pointer unchanged', () => {
    // given: two user workspaces with the first selected as current
    // when: the second is removed
    // then: the pointer remains the first workspace
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2' }));
    expect(setCurrentWorkspace('ws-1', 'user')).toBe(true);
    expect(removeWorkspace('ws-2', 'user')).toBe(true);
    expect(readJson(userConfigPath).currentWorkspace).toBe('ws-1');
  });
  it('when removing the current workspace, should promote the first remaining then clear to null', () => {
    // given: two workspaces with the first selected as current
    // when: the current one is removed and then the last one is removed
    // then: the pointer promotes to the second and finally becomes null
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2' }));
    expect(setCurrentWorkspace('ws-1')).toBe(true);
    expect(removeWorkspace('ws-1')).toBe(true);
    expect(readJson(userConfigPath).currentWorkspace).toBe('ws-2');
    expect(removeWorkspace('ws-2')).toBe(true);
    expect(readJson(userConfigPath).currentWorkspace).toBeNull();
  });
  it('when removing the only workspace with no current pointer, should leave currentWorkspace null', () => {
    // given: one stored workspace with no current selection
    // when: it is removed
    // then: the config stores an empty list and a null current pointer
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    expect(removeWorkspace('ws-1')).toBe(true);
    expect(readJson(userConfigPath)).toEqual({ workspaces: [], currentWorkspace: null });
  });
  it('when removing from the project layer, should affect only that layer', () => {
    // given: the same workspace id stored in both user and project layers
    // when: the project-layer copy is removed
    // then: only the project layer loses the entry
    addWorkspace(workspace({ workspaceId: 'shared', name: 'User' }), 'user');
    addWorkspace(workspace({ workspaceId: 'shared', name: 'Project' }), 'project');
    expect(removeWorkspace('shared', 'project')).toBe(true);
    expect(readJson(projectConfigPath).workspaces).toEqual([]);
    expect(getWorkspaceConfig('shared')?.name).toBe('User');
  });
  it('when setting currentWorkspace to an unsafe or missing id, should return false without writing', () => {
    // given: one stored workspace and a config without a current pointer
    // when: an unsafe id and an unknown id are selected
    // then: both return false and currentWorkspace is not written
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    expect(setCurrentWorkspace('..')).toBe(false);
    expect(setCurrentWorkspace('ghost')).toBe(false);
    expect(readJson(userConfigPath).currentWorkspace).toBeUndefined();
  });
  it('when setting currentWorkspace to an existing id, should persist it in the chosen layer', () => {
    // given: a user workspace and a project workspace
    // when: each is selected in its own layer
    // then: the current pointer is written to that layer and project precedence applies
    addWorkspace(workspace({ workspaceId: 'user-ws' }), 'user');
    addWorkspace(workspace({ workspaceId: 'project-ws' }), 'project');
    expect(setCurrentWorkspace('user-ws', 'user')).toBe(true);
    expect(readJson(userConfigPath).currentWorkspace).toBe('user-ws');
    expect(getCurrentWorkspaceConfig()?.workspaceId).toBe('user-ws');
    expect(setCurrentWorkspace('project-ws', 'project')).toBe(true);
    expect(readJson(projectConfigPath).currentWorkspace).toBe('project-ws');
    expect(getCurrentWorkspaceConfig()?.workspaceId).toBe('project-ws');
  });
});
describe('integration — path resolution and artifact marker', () => {
  it('when nested workspace roots exist, should pick the longest matching root and honour the default cwd', () => {
    // given: two nested root pairs registered in opposite orders, all on disk
    // when: paths are resolved, including the default process.cwd() argument
    // then: the deepest containing root wins regardless of order and non-matching paths yield null
    const outerA = makeDir('peaks-cfgws-outer-a-');
    const innerA = mkdtempSync(join(outerA, 'inner-'));
    addWorkspace(workspace({ workspaceId: 'outer-a', rootPath: outerA }));
    addWorkspace(workspace({ workspaceId: 'inner-a', rootPath: innerA }));
    const outerB = makeDir('peaks-cfgws-outer-b-');
    const innerB = mkdtempSync(join(outerB, 'inner-'));
    addWorkspace(workspace({ workspaceId: 'inner-b', rootPath: innerB }));
    addWorkspace(workspace({ workspaceId: 'outer-b', rootPath: outerB }));
    expect(getWorkspaceConfigForPath(join(innerA, 'src', 'a.ts'))?.workspaceId).toBe('inner-a');
    expect(getWorkspaceConfigForPath(join(innerB, 'src', 'a.ts'))?.workspaceId).toBe('inner-b');
    expect(getWorkspaceConfigForPath(join(outerA, 'file.ts'))?.workspaceId).toBe('outer-a');
    expect(getWorkspaceConfigForPath(join(makeDir('peaks-cfgws-other-'), 'a.ts'))).toBeNull();
    const outer = outerA;
    const inner = innerA;
    sandbox.cwd = join(inner, 'src');
    expect(getWorkspaceConfigForPath()?.workspaceId).toBe('inner-a');
    expect(getWorkspaceConfigForCurrentPath()?.workspaceId).toBe('inner-a');
  });
  it('when a workspace root is relative or missing on disk, should ignore it during path resolution', () => {
    // given: one relative root and one absolute root that does not exist
    // when: paths under each are resolved
    // then: neither matches and the result is null
    const missingRoot = join(makeDir('peaks-cfgws-missing-'), 'gone');
    addWorkspace(workspace({ workspaceId: 'relative', rootPath: 'relative/ws' }));
    addWorkspace(workspace({ workspaceId: 'missing', rootPath: missingRoot }));
    expect(getWorkspaceConfigForPath(join(missingRoot, 'a.ts'))).toBeNull();
    expect(getWorkspaceConfigForPath('relative/ws/a.ts')).toBeNull();
  });
  it('when the path does not exist at all, should return null from ensureWorkspaceConfigForPath', () => {
    // given: a path under a fresh temp directory that was never created
    // when: ensureWorkspaceConfigForPath runs
    // then: the missing root short-circuits to null
    const fresh = makeDir('peaks-cfgws-fresh-');
    expect(ensureWorkspaceConfigForPath(join(fresh, 'missing'))).toBeNull();
  });
  it('when no user workspace contains the path, should return null from ensureWorkspaceConfigForPath', () => {
    // given: a workspace rooted elsewhere and an unrelated existing directory
    // when: ensureWorkspaceConfigForPath is called on the unrelated directory
    // then: no workspace matches and no artifact marker is created
    addWorkspace(workspace({ workspaceId: 'other', rootPath: makeDir('peaks-cfgws-root-') }));
    const unrelated = makeDir('peaks-cfgws-unrelated-');
    expect(ensureWorkspaceConfigForPath(unrelated)).toBeNull();
    expect(existsSync(join(unrelated, '.peaks'))).toBe(false);
  });
  it('when ensureWorkspaceConfigForPath matches a user workspace, should create the default artifact marker', () => {
    // given: a user workspace whose root exists and has no artifact marker
    // when: ensureWorkspaceConfigForPath is called with the root
    // then: the workspace is returned and the marker file is created with an empty object
    const root = makeDir('peaks-cfgws-ensure-');
    addWorkspace(workspace({ workspaceId: 'ensure-ws', rootPath: root }));
    expect(ensureWorkspaceConfigForPath(root)).toEqual(
      workspace({ workspaceId: 'ensure-ws', rootPath: root })
    );
    const markerPath = join(root, '.peaks', 'artifacts', '.peaks', 'config.json');
    expect(existsSync(markerPath)).toBe(true);
    expect(readFileSync(markerPath, 'utf8')).toBe('{}\n');
  });
  it('when a workspace declares an artifactStorage localPath, should create the marker there', () => {
    // given: a workspace with a custom artifact localPath that does not exist yet
    // when: ensureWorkspaceConfigForPath runs
    // then: the marker is created under the custom artifact root
    const root = makeDir('peaks-cfgws-custom-root-');
    const artifactRoot = join(makeDir('peaks-cfgws-artifacts-'), 'nested-artifacts');
    addWorkspace(
      workspace({
        workspaceId: 'custom-ws',
        rootPath: root,
        artifactStorage: { mode: 'local', localPath: artifactRoot }
      })
    );
    expect(ensureWorkspaceConfigForPath(root)?.workspaceId).toBe('custom-ws');
    expect(readFileSync(join(artifactRoot, '.peaks', 'config.json'), 'utf8')).toBe('{}\n');
  });
  it('when the artifact marker already exists, should leave its content untouched', () => {
    // given: an existing artifact marker with custom content
    // when: ensureWorkspaceConfigForPath runs again
    // then: the existing marker content is preserved
    const root = makeDir('peaks-cfgws-existing-marker-');
    const peaksDir = join(root, '.peaks', 'artifacts', '.peaks');
    mkdirSync(peaksDir, { recursive: true });
    const markerPath = join(peaksDir, 'config.json');
    writeFileSync(markerPath, '{"existing":true}\n', 'utf8');
    addWorkspace(workspace({ workspaceId: 'existing-ws', rootPath: root }));
    expect(ensureWorkspaceConfigForPath(root)?.workspaceId).toBe('existing-ws');
    expect(readFileSync(markerPath, 'utf8')).toBe('{"existing":true}\n');
  });
  it('when a workspace exists only in the project layer, should not match ensure or current-path queries', () => {
    // given: a workspace registered only in the project layer
    // when: ensureWorkspaceConfigForPath and ensureWorkspaceConfigForCurrentPath run against its root
    // then: the user-layer lookup misses and no marker is created
    const root = makeDir('peaks-cfgws-project-only-');
    addWorkspace(workspace({ workspaceId: 'proj-only', rootPath: root }), 'project');
    sandbox.cwd = root;
    expect(ensureWorkspaceConfigForPath(root)).toBeNull();
    expect(ensureWorkspaceConfigForCurrentPath()).toBeNull();
    expect(existsSync(join(root, '.peaks', 'artifacts'))).toBe(false);
    sandbox.cwd = projectDir;
    expect(getWorkspaceConfigForPath(root)?.workspaceId).toBe('proj-only');
  });
  it('when the current working directory sits inside a user workspace, should ensure its marker', () => {
    // given: a user workspace rooted at the directory returned by process.cwd()
    // when: ensureWorkspaceConfigForCurrentPath runs
    // then: the workspace is returned and its marker exists
    const root = makeDir('peaks-cfgws-cwd-');
    addWorkspace(workspace({ workspaceId: 'cwd-ws', rootPath: root }));
    sandbox.cwd = root;
    expect(ensureWorkspaceConfigForCurrentPath()?.workspaceId).toBe('cwd-ws');
    expect(existsSync(join(root, '.peaks', 'artifacts', '.peaks', 'config.json'))).toBe(true);
  });
});
describe('a11y — validation message', () => {
  it('when an unsafe workspace id is rejected, should explain the allowed characters and traversal rule', () => {
    // given: a workspace id containing a slash
    // when: addWorkspace throws
    // then: the error names the allowed characters and path traversal rule
    let message = '';
    try {
      addWorkspace(workspace({ workspaceId: 'bad/id' }));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('letters, numbers, dots, underscores, or hyphens');
    expect(message).toContain('path traversal');
  });
});
