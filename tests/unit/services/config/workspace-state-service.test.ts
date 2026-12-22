// tests/unit/services/config/workspace-state-service.test.ts
//
// Behavior coverage for the `~/.peaks/workspaces.json` sidecar owner:
// sanitization of untrusted sidecar JSON, current-workspace pointer updates,
// workspace add/replace/remove semantics, and path-to-workspace resolution.
// Every filesystem path is redirected under a per-test temp directory by the
// `node:os` homedir mock so no real user home state is ever touched.
//
// Dimensions covered: behavior (CRUD + resolution semantics), integration
// (real temp home + sidecar file round-trip), a11y (the unsafe-id error text
// guiding the caller).
// Omitted: render (structured workspace objects, no rendered output).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import {
  addWorkspace,
  ensureWorkspaceConfigForCurrentPath,
  ensureWorkspaceConfigForPath,
  getCurrentWorkspace,
  getCurrentWorkspaceConfig,
  getWorkspaceConfig,
  getWorkspaceConfigForCurrentPath,
  getWorkspaceConfigForPath,
  getWorkspaces,
  removeWorkspace,
  setCurrentWorkspace
} from '../../../../src/services/config/workspace-state-service.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/config/workspace-state-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns structured workspace objects, not rendered output' }]
);

let home: string;
let sidecarPath: string;
let extraRoots: string[];

function workspace(overrides: Partial<WorkspaceConfig> = {}): WorkspaceConfig {
  return {
    workspaceId: 'ws-1',
    name: 'Main',
    rootPath: '/tmp/ws',
    installedCapabilityIds: ['cap-a'],
    ...overrides
  };
}

function writeSidecarRaw(content: unknown): void {
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
  writeFileSync(sidecarPath, text, 'utf8');
}

function readSidecarRaw(): Record<string, unknown> {
  return JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
}

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  extraRoots.push(dir);
  return dir;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'peaks-ws-state-home-'));
  sandbox.home = home;
  sidecarPath = join(home, '.peaks', 'workspaces.json');
  mkdirSync(join(home, '.peaks'), { recursive: true });
  extraRoots = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
  for (const dir of extraRoots) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});
describe('behavior — reading and sanitizing the workspaces sidecar', () => {
  it('when no sidecar exists, should return empty defaults', () => {
    // given: a fresh temp home with no workspaces.json
    // when: workspace state is queried
    // then: the list is empty, the current pointer is null, and lookups miss
    expect(getWorkspaces()).toEqual([]);
    expect(getCurrentWorkspace()).toBeNull();
    expect(getCurrentWorkspaceConfig()).toBeNull();
    expect(getWorkspaceConfig('ws-1')).toBeNull();
  });
  it('when the sidecar holds valid workspaces, should return sanitized entries and the current pointer', () => {
    // given: a sidecar with valid workspaces carrying artifact repo and storage
    // when: workspaces are listed
    // then: every field survives and extra fields are stripped
    writeSidecarRaw({
      version: '2.0.0',
      currentWorkspace: 'ws-1',
      workspaces: [
        {
          ...workspace({ workspaceId: 'ws-1' }),
          artifactRepo: { provider: 'github', owner: 'org', name: 'repo' },
          artifactStorage: {
            mode: 'local-with-remote-sync',
            localPath: '/var/artifacts',
            remote: { provider: 'gitlab', owner: 'team', name: 'proj' }
          },
          ignoredExtra: 'dropped'
        }
      ]
    });
    expect(getWorkspaces()).toEqual([
      {
        ...workspace({ workspaceId: 'ws-1' }),
        artifactRepo: { provider: 'github', owner: 'org', name: 'repo' },
        artifactStorage: {
          mode: 'local-with-remote-sync',
          localPath: '/var/artifacts',
          remote: { provider: 'gitlab', owner: 'team', name: 'proj' }
        }
      }
    ]);
    expect(getCurrentWorkspace()).toBe('ws-1');
    expect(getCurrentWorkspaceConfig()).toEqual(expect.objectContaining({ workspaceId: 'ws-1' }));
  });
  it('when the sidecar JSON is invalid or not an object, should fall back to empty defaults', () => {
    // given: malformed JSON, a JSON null, and a JSON array written directly
    // when: workspaces are queried after each
    // then: each malformed shape yields an empty list and null pointer
    writeSidecarRaw('not valid json {');
    expect(getWorkspaces()).toEqual([]);
    expect(getCurrentWorkspace()).toBeNull();
    writeSidecarRaw('null');
    expect(getWorkspaces()).toEqual([]);
    writeSidecarRaw('[]');
    expect(getWorkspaces()).toEqual([]);
    expect(getCurrentWorkspace()).toBeNull();
  });
  it('when the sidecar version or current pointer has a wrong type, should fall back safely', () => {
    // given: a sidecar without version and with a numeric currentWorkspace
    // when: workspaces and pointer are queried
    // then: the list is preserved while the pointer becomes null
    writeSidecarRaw({ currentWorkspace: 42, workspaces: [workspace()] });
    expect(getWorkspaces()).toHaveLength(1);
    expect(getCurrentWorkspace()).toBeNull();
    // given: a sidecar with a string version and a current pointer not in the list
    // when: the current workspace config is resolved
    // then: it returns null
    writeSidecarRaw({ version: '1.0.0', currentWorkspace: 'ghost', workspaces: [workspace()] });
    expect(getCurrentWorkspace()).toBe('ghost');
    expect(getCurrentWorkspaceConfig()).toBeNull();
  });
  it('when workspaces entries violate the schema, should filter invalid entries and keep valid neighbours', () => {
    // given: malformed entries alongside one valid workspace
    // when: workspaces are listed
    // then: only the valid entry survives
    writeSidecarRaw({
      workspaces: [
        null,
        'not-an-object',
        7,
        [],
        { name: 'No id', rootPath: '/r', installedCapabilityIds: [] },
        { workspaceId: 42, name: 'Bad id', rootPath: '/r', installedCapabilityIds: [] },
        {
          workspaceId: 'bad space',
          name: 'Bad segment',
          rootPath: '/r',
          installedCapabilityIds: []
        },
        { workspaceId: 'ws..1', name: 'Dot dot', rootPath: '/r', installedCapabilityIds: [] },
        { workspaceId: 'ws.', name: 'Trailing dot', rootPath: '/r', installedCapabilityIds: [] },
        { workspaceId: 'ws-1', name: 9, rootPath: '/r', installedCapabilityIds: [] },
        { workspaceId: 'ws-1', name: 'No root', rootPath: null, installedCapabilityIds: [] },
        { workspaceId: 'ws-1', name: 'No caps', rootPath: '/r' },
        { workspaceId: 'ws-1', name: 'Caps string', rootPath: '/r', installedCapabilityIds: 'cap' },
        {
          workspaceId: 'ws-1',
          name: 'Caps non-string',
          rootPath: '/r',
          installedCapabilityIds: [1]
        },
        workspace({ workspaceId: 'ws-ok' })
      ]
    });
    expect(getWorkspaces()).toEqual([workspace({ workspaceId: 'ws-ok' })]);
  });
  it('when a workspaces field is not an array, should treat it as an empty list', () => {
    // given: a sidecar whose workspaces value is an object
    // when: workspaces are listed
    // then: the sanitizer discards it and returns an empty list
    writeSidecarRaw({ workspaces: { workspaceId: 'ws-1' } });
    expect(getWorkspaces()).toEqual([]);
  });
  it('when artifact remotes are valid, should keep them; when invalid, should drop only the remote', () => {
    // given: valid github/gitlab remotes and a list of invalid remote shapes
    // when: workspaces are listed
    // then: valid remotes survive while invalid ones are omitted with workspace intact
    writeSidecarRaw({
      workspaces: [
        {
          ...workspace({ workspaceId: 'gh' }),
          artifactRepo: { provider: 'github', owner: 'org', name: 'repo' }
        },
        {
          ...workspace({ workspaceId: 'gl' }),
          artifactRepo: { provider: 'gitlab', owner: 'team', name: 'proj' }
        }
      ]
    });
    expect(getWorkspaces().map((w) => w.artifactRepo)).toEqual([
      { provider: 'github', owner: 'org', name: 'repo' },
      { provider: 'gitlab', owner: 'team', name: 'proj' }
    ]);
    const badRemotes: unknown[] = [
      'org/repo',
      null,
      { provider: 'bitbucket', owner: 'org', name: 'repo' },
      { provider: 'github', owner: 42, name: 'repo' },
      { provider: 'github', owner: 'org', name: null },
      { provider: 'github', owner: '..', name: 'repo' },
      { provider: 'github', owner: 'org', name: 'bad.' }
    ];
    writeSidecarRaw({
      workspaces: badRemotes.map((artifactRepo, index) => ({
        ...workspace({ workspaceId: `ws-${index}` }),
        artifactRepo
      }))
    });
    const listed = getWorkspaces();
    expect(listed).toHaveLength(badRemotes.length);
    for (const entry of listed) {
      expect(entry).not.toHaveProperty('artifactRepo');
    }
  });
  it('when artifact storage is local, should preserve the mode and only a string localPath', () => {
    // given: local storage with a string localPath and with a non-string localPath
    // when: workspaces are listed
    // then: localPath is kept only in the string case
    writeSidecarRaw({
      workspaces: [
        {
          ...workspace({ workspaceId: 'with-path' }),
          artifactStorage: { mode: 'local', localPath: '/var/artifacts' }
        },
        {
          ...workspace({ workspaceId: 'without-path' }),
          artifactStorage: { mode: 'local', localPath: 5 }
        }
      ]
    });
    expect(getWorkspaces()).toEqual([
      {
        ...workspace({ workspaceId: 'with-path' }),
        artifactStorage: { mode: 'local', localPath: '/var/artifacts' }
      },
      {
        ...workspace({ workspaceId: 'without-path' }),
        artifactStorage: { mode: 'local' }
      }
    ]);
  });
  it('when artifact storage is malformed, should drop the storage section only', () => {
    // given: non-record storage, unknown mode, sync without a remote, and sync with a bad remote
    // when: workspaces are listed
    // then: each workspace survives without an artifactStorage key
    const badStorages: unknown[] = [
      'local',
      null,
      { mode: 'smb' },
      { mode: 'local-with-remote-sync' },
      { mode: 'local-with-remote-sync', localPath: 3 },
      {
        mode: 'local-with-remote-sync',
        remote: { provider: 'github', owner: '..', name: 'repo' }
      }
    ];
    writeSidecarRaw({
      workspaces: badStorages.map((artifactStorage, index) => ({
        ...workspace({ workspaceId: `ws-${index}` }),
        artifactStorage
      }))
    });
    const listed = getWorkspaces();
    expect(listed).toHaveLength(badStorages.length);
    for (const entry of listed) {
      expect(entry).not.toHaveProperty('artifactStorage');
    }
  });
});
describe('behavior — mutating workspace state', () => {
  it('when a new workspace is added, should persist it with the schema version and null pointer', () => {
    // given: an empty sidecar
    // when: a workspace is added
    // then: it is readable and the file carries version 2.0.0
    addWorkspace(workspace());
    expect(getWorkspaces()).toEqual([workspace()]);
    expect(readSidecarRaw()).toEqual({
      version: '2.0.0',
      workspaces: [workspace()],
      currentWorkspace: null
    });
  });
  it('when an existing workspace id is added again, should replace it in place without duplicating', () => {
    // given: two workspaces already stored
    // when: the first workspace id is added with updated fields
    // then: order is preserved, the entry is replaced, and the list length is unchanged
    addWorkspace(workspace({ workspaceId: 'ws-1', name: 'First' }));
    addWorkspace(workspace({ workspaceId: 'ws-2', name: 'Second' }));
    addWorkspace(workspace({ workspaceId: 'ws-1', name: 'Updated' }));
    expect(getWorkspaces()).toEqual([
      workspace({ workspaceId: 'ws-1', name: 'Updated' }),
      workspace({ workspaceId: 'ws-2', name: 'Second' })
    ]);
  });
  it('when a workspace id is unsafe, should throw a descriptive validation error', () => {
    // given: ids with spaces, traversal, trailing dots, or leading punctuation
    // when: addWorkspace is called
    // then: each throws the documented workspace-id message
    const unsafeIds = ['', '..', 'ws..1', 'ws.', 'bad space', '-lead', 'a/b', '.hidden'];
    for (const workspaceId of unsafeIds) {
      expect(() => addWorkspace(workspace({ workspaceId }))).toThrow(
        'Workspace id must only contain letters, numbers, dots, underscores, or hyphens and must not contain path traversal'
      );
    }
    expect(getWorkspaces()).toEqual([]);
  });
  it('when setting the current workspace to null, should clear the pointer', () => {
    // given: a stored workspace selected as current
    // when: setCurrentWorkspace(null) is called
    // then: it returns true and the pointer is cleared on disk
    addWorkspace(workspace());
    expect(setCurrentWorkspace('ws-1')).toBe(true);
    expect(getCurrentWorkspace()).toBe('ws-1');
    expect(setCurrentWorkspace(null)).toBe(true);
    expect(getCurrentWorkspace()).toBeNull();
    expect(readSidecarRaw().currentWorkspace).toBeNull();
  });
  it('when setting the current workspace to an existing id, should persist the selection', () => {
    // given: two stored workspaces
    // when: the second is selected as current
    // then: it returns true and the pointer resolves to that workspace
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2', name: 'Second' }));
    expect(setCurrentWorkspace('ws-2')).toBe(true);
    expect(getCurrentWorkspace()).toBe('ws-2');
    expect(getCurrentWorkspaceConfig()).toEqual(workspace({ workspaceId: 'ws-2', name: 'Second' }));
  });
  it('when setting the current workspace to an unsafe or missing id, should return false and leave state intact', () => {
    // given: one stored workspace selected as current
    // when: an unsafe id and an unknown id are selected
    // then: both return false and the existing selection is unchanged
    addWorkspace(workspace());
    expect(setCurrentWorkspace('ws-1')).toBe(true);
    expect(setCurrentWorkspace('..')).toBe(false);
    expect(setCurrentWorkspace('ghost')).toBe(false);
    expect(getCurrentWorkspace()).toBe('ws-1');
  });
  it('when removing a workspace with an unsafe or missing id, should return false', () => {
    // given: one stored workspace
    // when: removeWorkspace is called with unsafe and unknown ids
    // then: both return false and the stored workspace remains
    addWorkspace(workspace());
    expect(removeWorkspace('..')).toBe(false);
    expect(removeWorkspace('ghost')).toBe(false);
    expect(getWorkspaces()).toHaveLength(1);
  });
  it('when removing a non-current workspace, should keep the current pointer unchanged', () => {
    // given: two workspaces with the first selected as current
    // when: the second is removed
    // then: it returns true and the current pointer still names the first
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2' }));
    expect(setCurrentWorkspace('ws-1')).toBe(true);
    expect(removeWorkspace('ws-2')).toBe(true);
    expect(getWorkspaces()).toEqual([workspace({ workspaceId: 'ws-1' })]);
    expect(getCurrentWorkspace()).toBe('ws-1');
  });
  it('when removing the current workspace, should promote the first remaining workspace then clear to null', () => {
    // given: three workspaces with the first selected as current
    // when: the current workspace is removed repeatedly until none remain
    // then: the pointer promotes to the next workspace and finally becomes null
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2' }));
    addWorkspace(workspace({ workspaceId: 'ws-3' }));
    expect(setCurrentWorkspace('ws-1')).toBe(true);
    expect(removeWorkspace('ws-1')).toBe(true);
    expect(getCurrentWorkspace()).toBe('ws-2');
    expect(getWorkspaces().map((w) => w.workspaceId)).toEqual(['ws-2', 'ws-3']);
    expect(removeWorkspace('ws-2')).toBe(true);
    expect(getCurrentWorkspace()).toBe('ws-3');
    expect(removeWorkspace('ws-3')).toBe(true);
    expect(getCurrentWorkspace()).toBeNull();
    expect(getWorkspaces()).toEqual([]);
  });
  it('when a workspace is looked up by id, should return the matching config or null', () => {
    // given: two stored workspaces
    // when: getWorkspaceConfig is called with an existing and unknown id
    // then: the match is returned and the unknown id yields null
    addWorkspace(workspace({ workspaceId: 'ws-1' }));
    addWorkspace(workspace({ workspaceId: 'ws-2', name: 'Second' }));
    expect(getWorkspaceConfig('ws-2')).toEqual(workspace({ workspaceId: 'ws-2', name: 'Second' }));
    expect(getWorkspaceConfig('missing')).toBeNull();
  });
});
describe('integration — path resolution against the filesystem', () => {
  it('when a path is inside nested workspace roots, should pick the longest matching root', () => {
    // given: two nested root pairs registered in opposite orders, all existing
    // when: paths inside the nested and outer roots are resolved
    // then: the deepest containing workspace wins regardless of order and an unrelated path yields null
    const outerA = makeDir('peaks-ws-outer-a-');
    const innerA = mkdtempSync(join(outerA, 'inner-'));
    addWorkspace(workspace({ workspaceId: 'outer-a', rootPath: outerA }));
    addWorkspace(workspace({ workspaceId: 'inner-a', rootPath: innerA }));
    const outerB = makeDir('peaks-ws-outer-b-');
    const innerB = mkdtempSync(join(outerB, 'inner-'));
    addWorkspace(workspace({ workspaceId: 'inner-b', rootPath: innerB }));
    addWorkspace(workspace({ workspaceId: 'outer-b', rootPath: outerB }));
    expect(getWorkspaceConfigForPath(join(innerA, 'src', 'file.ts'))?.workspaceId).toBe('inner-a');
    expect(getWorkspaceConfigForPath(join(innerB, 'src', 'file.ts'))?.workspaceId).toBe('inner-b');
    expect(getWorkspaceConfigForPath(join(outerA, 'file.ts'))?.workspaceId).toBe('outer-a');
    expect(getWorkspaceConfigForPath(join(makeDir('peaks-ws-other-'), 'file.ts'))).toBeNull();
  });
  it('when workspace roots are relative or missing on disk, should ignore them', () => {
    // given: one relative root and one absolute root that does not exist
    // when: a path is resolved
    // then: neither root matches and the result is null
    const missingRoot = join(makeDir('peaks-ws-missing-parent-'), 'does-not-exist');
    addWorkspace(workspace({ workspaceId: 'relative', rootPath: 'relative/ws' }));
    addWorkspace(workspace({ workspaceId: 'missing', rootPath: missingRoot }));
    expect(getWorkspaceConfigForPath(join(missingRoot, 'file.ts'))).toBeNull();
    expect(getWorkspaceConfigForPath('relative/ws/file.ts')).toBeNull();
  });
  it('when no workspace root contains the path, should return null from ensureWorkspaceConfigForPath', () => {
    // given: a stored workspace whose root is elsewhere
    // when: ensureWorkspaceConfigForPath is given an unrelated existing directory
    // then: the original lookup returns null
    addWorkspace(workspace({ workspaceId: 'ws-1', rootPath: makeDir('peaks-ws-root-') }));
    const unrelated = makeDir('peaks-ws-unrelated-');
    expect(ensureWorkspaceConfigForPath(unrelated)).toBeNull();
    expect(getWorkspaceConfigForPath(unrelated)).toBeNull();
  });
  it('when queried for the current working directory, should resolve against process.cwd()', () => {
    // given: a workspace rooted at the directory returned by process.cwd()
    // when: getWorkspaceConfigForCurrentPath and ensureWorkspaceConfigForCurrentPath run
    // then: both resolve the matching workspace
    const cwd = makeDir('peaks-ws-cwd-');
    addWorkspace(workspace({ workspaceId: 'cwd-ws', rootPath: cwd }));
    vi.spyOn(process, 'cwd').mockReturnValue(join(cwd, 'src'));
    expect(getWorkspaceConfigForCurrentPath()?.workspaceId).toBe('cwd-ws');
    expect(ensureWorkspaceConfigForCurrentPath()?.workspaceId).toBe('cwd-ws');
    expect(ensureWorkspaceConfigForPath(join(cwd, 'src'))?.workspaceId).toBe('cwd-ws');
  });
  it('when ensureWorkspaceConfigForPath receives a path inside a registered root, should return the workspace', () => {
    // given: an existing registered workspace root
    // when: ensureWorkspaceConfigForPath is called with that root path
    // then: the workspace config is returned unchanged
    const root = makeDir('peaks-ws-ensure-');
    addWorkspace(workspace({ workspaceId: 'ensure-ws', rootPath: root }));
    expect(ensureWorkspaceConfigForPath(root)).toEqual(
      workspace({ workspaceId: 'ensure-ws', rootPath: root })
    );
  });
});
describe('a11y — validation message', () => {
  it('when an unsafe workspace id is rejected, should explain the allowed characters and traversal rule', () => {
    // given: an empty workspace id
    // when: addWorkspace throws
    // then: the error names allowed characters and path traversal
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
