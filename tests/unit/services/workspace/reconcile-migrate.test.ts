// tests/unit/services/workspace/reconcile-migrate.test.ts
//
// Migration helpers for `peaks workspace reconcile`: moves legacy top-level
// runtime state (`.session.json`, `.active-skill.json`, `sop-state/`) into
// `.peaks/_runtime/`, and moves per-session sub-agent state from the legacy
// `system/` dir into `.peaks/_sub_agents/<sid>/`. Both are idempotent,
// new-path-wins, and prune legacy directories only when empty.
//
// Dimensions covered:
//   - behavior:    move order, new-path-wins, leftover preservation, error reporting
//   - integration: real filesystem renames over temp project trees
// Omitted:
//   - render: no formatted output surface; results are structured objects
//   - a11y:   no human-visible text or exit codes in this module

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  migrateOldRuntimeState,
  migrateSubAgentState
} from '../../../../src/services/workspace/reconcile-migrate.js';

const fsHooks = vi.hoisted(() => ({
  throwRenameFor: new Set<string>(),
  throwCopyFor: new Set<string>(),
  throwRmFor: new Set<string>()
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (oldPath: string, newPath: string) => {
      if (fsHooks.throwRenameFor.has(oldPath)) {
        throw new Error('EXDEV: cross-device link not permitted');
      }
      return actual.renameSync(oldPath, newPath);
    },
    copyFileSync: (src: string, dest: string) => {
      if (fsHooks.throwCopyFor.has(src)) {
        throw new Error('EIO: copy failed');
      }
      return actual.copyFileSync(src, dest);
    },
    rmSync: (path: string, options?: Parameters<typeof actual.rmSync>[1]) => {
      if (fsHooks.throwRmFor.has(path)) {
        throw new Error('EPERM: rm failed');
      }
      return actual.rmSync(path, options);
    }
  };
});

const resetFsHooks = (): void => {
  fsHooks.throwRenameFor.clear();
  fsHooks.throwCopyFor.clear();
  fsHooks.throwRmFor.clear();
};

declareDimensions(
  'tests/unit/services/workspace/reconcile-migrate.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const SID = '2026-06-04-session-abc123';

describe('Scenario: behavior — migrateOldRuntimeState', () => {
  let root: string;

  const writeAt = (rel: string, content = 'x'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    resetFsHooks();
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-migrate-old-'));
  });

  afterEach(() => {
    resetFsHooks();
    rmSync(root, { recursive: true, force: true });
  });

  it('when no legacy runtime paths exist, should report nothing to migrate', () => {
    // given: a project with an empty .peaks tree
    // when: migrateOldRuntimeState runs
    // then: no files are reported and no errors are collected
    mkdirSync(join(root, '.peaks'), { recursive: true });

    expect(migrateOldRuntimeState(root)).toEqual({ migratedFiles: [], errors: [] });
  });

  it('when all legacy runtime paths exist, should move files and sop-state into _runtime', () => {
    // given: legacy session.json, active-skill.json, and a nested sop-state dir
    // when: migrateOldRuntimeState runs
    // then: each path is moved into _runtime and the old relative paths are reported
    writeAt('.peaks/.session.json', '{"session":1}');
    writeAt('.peaks/.active-skill.json', '{"skill":"peaks-code"}');
    writeAt('.peaks/sop-state/nested/deep.txt', 'deep');
    writeAt('.peaks/sop-state/root.txt', 'root');

    const result = migrateOldRuntimeState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([
      join('.peaks', '.session.json'),
      join('.peaks', '.active-skill.json'),
      join('.peaks', 'sop-state')
    ]);
    expect(existsSync(join(root, '.peaks', '.session.json'))).toBe(false);
    expect(existsSync(join(root, '.peaks', '.active-skill.json'))).toBe(false);
    expect(existsSync(join(root, '.peaks', 'sop-state'))).toBe(false);
    expect(readFileSync(join(root, '.peaks', '_runtime', 'session.json'), 'utf8')).toBe(
      '{"session":1}'
    );
    expect(readFileSync(join(root, '.peaks', '_runtime', 'active-skill.json'), 'utf8')).toBe(
      '{"skill":"peaks-code"}'
    );
    expect(
      readFileSync(join(root, '.peaks', '_runtime', 'sop-state', 'nested', 'deep.txt'), 'utf8')
    ).toBe('deep');
    expect(readFileSync(join(root, '.peaks', '_runtime', 'sop-state', 'root.txt'), 'utf8')).toBe(
      'root'
    );
  });

  it('when run a second time after migration, should be idempotent with an empty result', () => {
    // given: a tree already migrated by a first call
    // when: migrateOldRuntimeState runs again
    // then: the second call reports no migrated files and no errors
    writeAt('.peaks/.session.json', '{}');
    const first = migrateOldRuntimeState(root);
    const second = migrateOldRuntimeState(root);

    expect(first.migratedFiles).toHaveLength(1);
    expect(second).toEqual({ migratedFiles: [], errors: [] });
  });

  it('when both legacy and canonical paths exist, should delete stale legacy paths and keep canonical', () => {
    // given: legacy and canonical copies of session.json and sop-state with different content
    // when: migrateOldRuntimeState runs
    // then: the legacy copies are removed and the canonical content is untouched
    const oldSession = writeAt('.peaks/.session.json', 'old');
    const newSession = writeAt('.peaks/_runtime/session.json', 'new');
    const oldDir = writeAt('.peaks/sop-state/old.txt', 'old dir');
    const newDirFile = writeAt('.peaks/_runtime/sop-state/new.txt', 'new dir');

    const result = migrateOldRuntimeState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([]);
    expect(existsSync(oldSession)).toBe(false);
    expect(existsSync(oldDir)).toBe(false);
    expect(readFileSync(newSession, 'utf8')).toBe('new');
    expect(readFileSync(newDirFile, 'utf8')).toBe('new dir');
  });

  it('when the _runtime path is occupied by a file, should collect an error and keep the legacy file', () => {
    // given: a legacy session.json while .peaks/_runtime exists as a regular file
    // when: migrateOldRuntimeState runs
    // then: the mkdir failure is collected in errors and the legacy file remains
    const legacy = writeAt('.peaks/.session.json', '{}');
    writeAt('.peaks/_runtime', 'not a directory');

    const result = migrateOldRuntimeState(root);

    expect(result.migratedFiles).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.path).toBe('.session.json');
    expect(result.errors[0]?.message.length).toBeGreaterThan(0);
    expect(existsSync(legacy)).toBe(true);
  });

  it('when rename fails for a legacy file, should fall back to copy plus unlink', () => {
    // given: a legacy session.json and a renameSync that throws EXDEV
    // when: migrateOldRuntimeState runs
    // then: the fallback copies to _runtime and unlinks the source
    const legacy = writeAt('.peaks/.session.json', '{"fallback":true}');
    const target = join(root, '.peaks', '_runtime', 'session.json');
    fsHooks.throwRenameFor.add(legacy);

    const result = migrateOldRuntimeState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([join('.peaks', '.session.json')]);
    expect(existsSync(legacy)).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('{"fallback":true}');
  });

  it('when rename fails for sop-state, should recursively copy the directory and remove the legacy tree', () => {
    // given: a nested sop-state dir and a renameSync that throws EXDEV
    // when: migrateOldRuntimeState runs
    // then: nested files are copied recursively and the old directory is removed
    writeAt('.peaks/sop-state/root.txt', 'root');
    writeAt('.peaks/sop-state/nested/deep.txt', 'deep');
    const legacyDir = join(root, '.peaks', 'sop-state');
    fsHooks.throwRenameFor.add(legacyDir);

    const result = migrateOldRuntimeState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([join('.peaks', 'sop-state')]);
    expect(existsSync(legacyDir)).toBe(false);
    expect(readFileSync(join(root, '.peaks', '_runtime', 'sop-state', 'root.txt'), 'utf8')).toBe(
      'root'
    );
    expect(
      readFileSync(join(root, '.peaks', '_runtime', 'sop-state', 'nested', 'deep.txt'), 'utf8')
    ).toBe('deep');
  });

  it('when removing a stale legacy file fails, should report the cleanup error and keep the file', () => {
    // given: both old and new session.json exist and rmSync throws EPERM
    // when: migrateOldRuntimeState runs
    // then: the stale-removal error is collected and the new path still wins
    const legacy = writeAt('.peaks/.session.json', 'old');
    const canonical = writeAt('.peaks/_runtime/session.json', 'new');
    fsHooks.throwRmFor.add(legacy);

    const result = migrateOldRuntimeState(root);

    expect(result.migratedFiles).toEqual([]);
    expect(result.errors).toEqual([
      {
        path: '.session.json',
        message: 'Could not remove stale legacy file after migration: EPERM: rm failed'
      }
    ]);
    expect(existsSync(legacy)).toBe(true);
    expect(readFileSync(canonical, 'utf8')).toBe('new');
  });

  it('when both rename and copy fallback fail, should collect an error and leave the legacy file', () => {
    // given: a legacy session.json where renameSync and copyFileSync both throw
    // when: migrateOldRuntimeState runs
    // then: the copy error is collected and the legacy file remains in place
    const legacy = writeAt('.peaks/.session.json', '{}');
    fsHooks.throwRenameFor.add(legacy);
    fsHooks.throwCopyFor.add(legacy);

    const result = migrateOldRuntimeState(root);

    expect(result.migratedFiles).toEqual([]);
    expect(result.errors).toEqual([{ path: '.session.json', message: 'EIO: copy failed' }]);
    expect(existsSync(legacy)).toBe(true);
    expect(existsSync(join(root, '.peaks', '_runtime', 'session.json'))).toBe(false);
  });
});

describe('Scenario: integration — migrateSubAgentState', () => {
  let root: string;

  const writeAt = (rel: string, content = 'x'): string => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    return abs;
  };

  beforeEach(() => {
    resetFsHooks();
    root = mkdtempSync(join(tmpdir(), 'peaks-reconcile-migrate-sub-'));
  });

  afterEach(() => {
    resetFsHooks();
    rmSync(root, { recursive: true, force: true });
  });

  it('when a legacy session has both system state files, should migrate them and remove the empty system dir', () => {
    // given: a legacy top-level session dir with both sub-agent state files
    // when: migrateSubAgentState runs
    // then: both files move into _sub_agents and the emptied system dir is removed
    writeAt(`.peaks/${SID}/system/subagent-progress.json`, '{"progress":1}');
    writeAt(`.peaks/${SID}/system/progress-spawn.json`, '{"spawn":1}');

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([
      join('.peaks', SID, 'system', 'subagent-progress.json'),
      join('.peaks', SID, 'system', 'progress-spawn.json')
    ]);
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'subagent-progress.json'), 'utf8')
    ).toBe('{"progress":1}');
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'progress-spawn.json'), 'utf8')
    ).toBe('{"spawn":1}');
    expect(existsSync(join(root, '.peaks', SID, 'system'))).toBe(false);
  });

  it('when a canonical _runtime session has one system state file, should migrate it and report its old relative path', () => {
    // given: a canonical session under _runtime with only subagent-progress.json
    // when: migrateSubAgentState runs
    // then: the file moves into _sub_agents and the reported path includes _runtime
    writeAt(`.peaks/_runtime/${SID}/system/subagent-progress.json`, '{"progress":2}');

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([
      join('.peaks', '_runtime', SID, 'system', 'subagent-progress.json')
    ]);
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'subagent-progress.json'), 'utf8')
    ).toBe('{"progress":2}');
    expect(existsSync(join(root, '.peaks', '_runtime', SID, 'system'))).toBe(false);
  });

  it('when the canonical sub-agent file already exists, should delete the stale legacy file and keep the new one', () => {
    // given: both a legacy and canonical subagent-progress.json
    // when: migrateSubAgentState runs
    // then: new content wins, the stale legacy file is removed, and nothing is reported as moved
    const oldFile = writeAt(`.peaks/${SID}/system/subagent-progress.json`, 'old');
    const newFile = writeAt(`.peaks/_sub_agents/${SID}/subagent-progress.json`, '{"fresh":true}');

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([]);
    expect(existsSync(oldFile)).toBe(false);
    expect(readFileSync(newFile, 'utf8')).toBe('{"fresh":true}');
    expect(existsSync(join(root, '.peaks', SID, 'system'))).toBe(false);
  });

  it('when the legacy system dir holds an unrelated file, should migrate known files but keep the directory', () => {
    // given: a legacy system dir with one known state file and one unrelated file
    // when: migrateSubAgentState runs
    // then: only the known file moves and the leftover file keeps the system dir in place
    writeAt(`.peaks/${SID}/system/progress-spawn.json`, '{"spawn":3}');
    const leftover = writeAt(`.peaks/${SID}/system/keep.txt`, 'unrelated');

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([join('.peaks', SID, 'system', 'progress-spawn.json')]);
    expect(existsSync(leftover)).toBe(true);
    expect(existsSync(join(root, '.peaks', SID, 'system'))).toBe(true);
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'progress-spawn.json'), 'utf8')
    ).toBe('{"spawn":3}');
  });

  it('when a session has no system dir, should leave it untouched and report nothing', () => {
    // given: a discovered session with only a top-level artifact file
    // when: migrateSubAgentState runs
    // then: no files are moved and no _sub_agents dir is created for the session
    writeAt(`.peaks/${SID}/notes.md`, 'hello');

    const result = migrateSubAgentState(root);

    expect(result).toEqual({ migratedFiles: [], errors: [] });
    expect(existsSync(join(root, '.peaks', '_sub_agents', SID))).toBe(false);
  });

  it('when rename fails for a sub-agent file, should fall back to copy plus unlink', () => {
    // given: a legacy system state file and a renameSync that throws EXDEV
    // when: migrateSubAgentState runs
    // then: the fallback copies into _sub_agents, unlinks the source, and removes system
    const oldFile = writeAt(`.peaks/${SID}/system/subagent-progress.json`, '{"progress":4}');
    fsHooks.throwRenameFor.add(oldFile);

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([]);
    expect(result.migratedFiles).toEqual([join('.peaks', SID, 'system', 'subagent-progress.json')]);
    expect(existsSync(oldFile)).toBe(false);
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'subagent-progress.json'), 'utf8')
    ).toBe('{"progress":4}');
    expect(existsSync(join(root, '.peaks', SID, 'system'))).toBe(false);
  });

  it('when a sub-agent copy fallback fails, should collect an error and still migrate the other file', () => {
    // given: two legacy state files where the first fails both rename and copy
    // when: migrateSubAgentState runs
    // then: one error is reported, the second file migrates, and system keeps the failed file
    const failed = writeAt(`.peaks/${SID}/system/subagent-progress.json`, '{"progress":5}');
    const ok = writeAt(`.peaks/${SID}/system/progress-spawn.json`, '{"spawn":5}');
    fsHooks.throwRenameFor.add(failed);
    fsHooks.throwRenameFor.add(ok);
    fsHooks.throwCopyFor.add(failed);

    const result = migrateSubAgentState(root);

    expect(result.errors).toEqual([{ path: failed, message: 'EIO: copy failed' }]);
    expect(result.migratedFiles).toEqual([join('.peaks', SID, 'system', 'progress-spawn.json')]);
    expect(existsSync(failed)).toBe(true);
    expect(existsSync(join(root, '.peaks', SID, 'system'))).toBe(true);
    expect(
      readFileSync(join(root, '.peaks', '_sub_agents', SID, 'progress-spawn.json'), 'utf8')
    ).toBe('{"spawn":5}');
    expect(existsSync(join(root, '.peaks', '_sub_agents', SID, 'subagent-progress.json'))).toBe(
      false
    );
  });
});
