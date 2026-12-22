// tests/unit/services/scan/size-baseline-edges.test.ts
//
// Deterministic edge coverage for the git baseline module with mocked child
// process and fs: copy/rename/type/deletion name-status entries, malformed
// entries without paths, non-Error git failures, isGitWorkTree's three-way
// answer (including error:null, missing stderr and ancestor .git markers) and
// readBaseLineCount's cat-file/show arms.
//
// Dimensions: behavior (parsed values), integration (mocked subprocess/fs
// seams), render (error envelope), a11y (refusal detail).

import { dirname, join, resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type SpawnShape = {
  readonly status: number | null;
  readonly stdout?: string | null | undefined;
  readonly stderr?: string | null | undefined;
  readonly error?: unknown;
};

const sandbox = vi.hoisted(() => ({
  execHandler: (_args: readonly string[]): Buffer | string => Buffer.from(''),
  spawnHandler: (_binary: string, _args: readonly string[]): SpawnShape => ({
    status: 0,
    stdout: '',
    stderr: '',
    error: undefined
  }),
  existing: new Set<string>()
}));

vi.mock('node:child_process', () => ({
  execFileSync: (_command: string, args: readonly string[]) => sandbox.execHandler(args),
  spawnSync: (binary: string, args: readonly string[]) => sandbox.spawnHandler(binary, args)
}));

vi.mock('node:fs', () => ({
  existsSync: (path: string) => sandbox.existing.has(path)
}));

import {
  GitReadFailedError,
  isGitWorkTree,
  readBaseLineCount,
  readGitChangeSet
} from '../../../../src/services/scan/file-size-baseline.js';

declareDimensions('tests/unit/services/scan/size-baseline-edges.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

function diffAndUntracked(diff: string, untracked = ''): (args: readonly string[]) => Buffer {
  return (args) => Buffer.from(args.includes('diff') ? diff : untracked, 'utf8');
}

beforeEach(() => {
  sandbox.existing.clear();
  sandbox.execHandler = () => Buffer.from('');
  sandbox.spawnHandler = () => ({ status: 0, stdout: '', stderr: '', error: undefined });
});

describe('(behavior) name-status entries are classified by status letter', () => {
  it('when rename, copy, delete, type-change, modify and add entries appear, should classify each', () => {
    // given: a diff stream with R, C, D, T, M and A entries plus an untracked file and empty NUL slots
    // when: readGitChangeSet parses it
    // then: only R/A/M targets are measurable, R keeps its source and C records its source mapping
    const diff = [
      'R100',
      'src/oldr.ts',
      'src/newr.ts',
      'C100',
      'src/from.ts',
      'src/copy.ts',
      'D',
      'src/gone.ts',
      'T',
      'src/type.ts',
      'M',
      'src/mod.ts',
      'A',
      'src/added.ts',
      ''
    ].join('\0');
    sandbox.execHandler = diffAndUntracked(diff, 'src/untracked.ts\0\0');
    const changeSet = readGitChangeSet('/project', 'HEAD');
    expect([...changeSet.changedPaths].sort()).toEqual([
      'src/added.ts',
      'src/copy.ts',
      'src/gone.ts',
      'src/mod.ts',
      'src/newr.ts',
      'src/oldr.ts',
      'src/type.ts',
      'src/untracked.ts'
    ]);
    expect([...changeSet.changedFiles.paths].sort()).toEqual([
      'src/added.ts',
      'src/copy.ts',
      'src/mod.ts',
      'src/newr.ts',
      'src/untracked.ts'
    ]);
    expect(changeSet.changedFiles.baselinePathFor('src/newr.ts')).toBe('src/oldr.ts');
    expect(changeSet.changedFiles.baselinePathFor('src/copy.ts')).toBe('src/from.ts');
    expect(changeSet.changedFiles.baselinePathFor('src/mod.ts')).toBe('src/mod.ts');
  });

  it('when rename or status entries lack path fields, should skip those malformed entries safely', () => {
    // given: streams with a rename missing target, a rename missing source and a modify missing path
    // when: readGitChangeSet parses each
    // then: every malformed stream yields an empty change set without throwing
    for (const diff of ['R100\0', 'R100\0src/only.ts\0', 'M\0']) {
      sandbox.execHandler = diffAndUntracked(diff);
      const changeSet = readGitChangeSet('/project', 'HEAD');
      expect(changeSet.changedPaths).toEqual([]);
      expect(changeSet.changedFiles.paths).toEqual([]);
    }
  });
});

describe('(integration) git failures name the failing read and detail', () => {
  it('when git throws an Error with multiple lines, should keep the first line as detail', () => {
    // given: execFileSync throwing a multiline Error on the diff read
    // when: readGitChangeSet runs
    // then: the GitReadFailedError detail is the first line only
    sandbox.execHandler = () => {
      throw new Error('fatal: first line\nsecond line');
    };
    let caught: unknown;
    try {
      readGitChangeSet('/project', 'HEAD');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GitReadFailedError);
    expect((caught as GitReadFailedError).message).toContain('(fatal: first line)');
    expect((caught as GitReadFailedError).message).not.toContain('second line');
  });

  it('when git throws a non-Error from the untracked read, should stringify it into the refusal', () => {
    // given: a successful empty diff followed by an untracked read throwing a raw string
    // when: readGitChangeSet runs
    // then: the refusal names the ls-files command and stringifies the failure
    sandbox.execHandler = (args) => {
      if (args.includes('ls-files')) throw 'raw git failure';
      return Buffer.from('');
    };
    let caught: unknown;
    try {
      readGitChangeSet('/project', 'HEAD');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GitReadFailedError);
    const message = (caught as GitReadFailedError).message;
    expect(message).toContain('git ls-files --others --exclude-standard -z');
    expect(message).toContain('(raw git failure)');
  });
});

describe('(behavior) isGitWorkTree distinguishes true, false and null', () => {
  it('when the probe returns an error or a non-zero answer, should fail closed as null', () => {
    // given: a spawn error, a non-repository sentence, an unrelated failure and a missing stderr
    // when: isGitWorkTree runs each
    // then: errors and unrelated failures are null
    sandbox.spawnHandler = () => ({ status: null, error: new Error('ENOENT') });
    expect(isGitWorkTree('/project')).toBeNull();
    const nested = resolve('/project', 'nested');
    sandbox.existing.add(join(dirname(nested), '.git'));
    sandbox.spawnHandler = () => ({
      status: 128,
      stderr: 'fatal: not a git repository (or any of the parent directories): .git'
    });
    expect(isGitWorkTree(nested)).toBeNull();
    sandbox.spawnHandler = () => ({ status: 128, stderr: 'fatal: some other problem' });
    expect(isGitWorkTree('/project')).toBeNull();
    sandbox.spawnHandler = () => ({ status: 128, stderr: undefined });
    expect(isGitWorkTree('/project')).toBeNull();
  });

  it('when the probe answers zero, should read stdout with a null-safe fallback', () => {
    // given: status 0 with true, false, null and undefined stdout and error null
    // when: isGitWorkTree runs each
    // then: only the exact true text is a work tree
    sandbox.spawnHandler = () => ({ status: 0, stdout: 'true\n', stderr: '', error: null });
    expect(isGitWorkTree('/project')).toBe(true);
    sandbox.spawnHandler = () => ({ status: 0, stdout: 'false\n', stderr: '', error: null });
    expect(isGitWorkTree('/project')).toBe(false);
    sandbox.spawnHandler = () => ({ status: 0, stdout: null, stderr: '', error: null });
    expect(isGitWorkTree('/project')).toBe(false);
    sandbox.spawnHandler = () => ({ status: 0, stderr: '' });
    expect(isGitWorkTree('/project')).toBe(false);
  });

  it('when no marker exists up to the filesystem root, should answer false for the repository sentence', () => {
    // given: a deep path with no .git in existence and git reporting not-a-repository
    // when: isGitWorkTree runs and hasGitMarker walks to the root
    // then: it returns false rather than null
    const start = resolve('/peaks-no-marker-anywhere/deep/project');
    sandbox.existing.clear();
    sandbox.spawnHandler = () => ({
      status: 128,
      stderr: 'fatal: not a git repository (or any of the parent directories): .git'
    });
    expect(isGitWorkTree(start)).toBe(false);
    sandbox.existing.add(join(dirname(start), '.git'));
    expect(isGitWorkTree(start)).toBeNull();
  });
});

describe('(behavior) readBaseLineCount uses cat-file to probe and show to count', () => {
  it('when cat-file exits zero, should count lines from the shown blob', () => {
    // given: cat-file succeeds and show returns a two-line file
    // when: readBaseLineCount runs
    // then: it returns the split-newline count and calls show with ref:file
    const shown: string[] = [];
    sandbox.spawnHandler = () => ({ status: 0, stdout: '', stderr: '' });
    sandbox.execHandler = (args) => {
      shown.push(args.join(' '));
      return 'a\nb\n';
    };
    expect(readBaseLineCount('/project', 'HEAD', 'src/file.ts')).toBe(3);
    expect(shown[0]).toContain('show HEAD:src/file.ts');
  });

  it('when cat-file exits non-zero or is killed, should return null without reading show', () => {
    // given: cat-file exiting 1 and cat-file status null
    // when: readBaseLineCount runs
    // then: both return null and execFileSync is never called
    let showCalls = 0;
    sandbox.execHandler = () => {
      showCalls += 1;
      return 'never\n';
    };
    sandbox.spawnHandler = () => ({ status: 1, stdout: '', stderr: '' });
    expect(readBaseLineCount('/project', 'HEAD', 'src/file.ts')).toBeNull();
    sandbox.spawnHandler = () => ({ status: null, stdout: '', stderr: '' });
    expect(readBaseLineCount('/project', 'HEAD', 'src/file.ts')).toBeNull();
    expect(showCalls).toBe(0);
  });
});
