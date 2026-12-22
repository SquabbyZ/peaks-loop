// tests/unit/services/scan/size-baseline.test.ts
//
// The git side of the diff-scoped file-size scan against a real temporary
// repository: rename/deleted/modified/untracked enumeration, baseline path for
// renames, `only` restriction in POSIX spelling, readChangedFiles wrapper,
// base-line counts at HEAD and the fail-closed GitReadFailedError.
//
// Dimensions: behavior (change-set values), integration (real git repo),
// render (error envelope), a11y (refusal message).
// All four dimensions are covered.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../../_setup/subprocess-timeouts.js';
import {
  GitReadFailedError,
  readBaseLineCount,
  readChangedFiles,
  readGitChangeSet
} from '../../../../src/services/scan/file-size-baseline.js';

declareDimensions('tests/unit/services/scan/size-baseline.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

let repo = '';

function git(args: readonly string[]): void {
  execFileSync('git', [...args], { cwd: repo, stdio: 'pipe', windowsHide: true });
}

function writeFile(relativePath: string, content: string): void {
  const absolute = join(repo, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, 'utf8');
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'peaks-file-size-baseline-'));
  git(['init', '-q']);
  writeFile('src/old.ts', 'a\nb\n');
  writeFile('src/keep.ts', 'keep\n');
  writeFile('src/del.ts', 'del\n');
  git(['add', '-A']);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'base']);
  git(['mv', 'src/old.ts', 'src/new.ts']);
  writeFile('src/keep.ts', 'keep changed\n');
  rmSync(join(repo, 'src/del.ts'));
  writeFile('src/untracked.ts', 'new\n');
}, SUBPROCESS_TEST_TIMEOUT_MS);

afterAll(() => {
  try {
    rmSync(repo, { recursive: true, force: true });
  } catch {
    // Windows may hold .git briefly; the tmp directory is reapable.
  }
});

describe('(behavior) readGitChangeSet enumerates renames, deletions and untracked files', () => {
  it('when the working tree changed, should split changedPaths from measurable paths and map rename baselines', () => {
    // given: a committed repo with a rename, a modification, a deletion and an untracked file
    // when: readGitChangeSet runs against HEAD
    // then: deletions stay in changedPaths, only measurable paths are measured and rename sources are mapped
    const changeSet = readGitChangeSet(repo, 'HEAD');
    expect([...changeSet.changedPaths].sort()).toEqual([
      'src/del.ts',
      'src/keep.ts',
      'src/new.ts',
      'src/old.ts',
      'src/untracked.ts'
    ]);
    expect([...changeSet.changedFiles.paths].sort()).toEqual([
      'src/keep.ts',
      'src/new.ts',
      'src/untracked.ts'
    ]);
    expect(changeSet.changedFiles.baselinePathFor('src/new.ts')).toBe('src/old.ts');
    expect(changeSet.changedFiles.baselinePathFor('src/keep.ts')).toBe('src/keep.ts');
  });

  it('when only paths are supplied, should intersect in POSIX spelling and keep changedPaths whole', () => {
    // given: a caller list mixing Windows separators, an unchanged name and an absent name
    // when: readGitChangeSet runs with that list
    // then: only matching measurable paths remain and changedPaths still has the full set
    const changeSet = readGitChangeSet(repo, 'HEAD', [
      'src\\new.ts',
      'src/keep.ts',
      'src/missing.ts'
    ]);
    expect([...changeSet.changedFiles.paths].sort()).toEqual(['src/keep.ts', 'src/new.ts']);
    expect(changeSet.changedPaths).toContain('src/del.ts');
    expect(changeSet.changedPaths).toContain('src/untracked.ts');
    const empty = readGitChangeSet(repo, 'HEAD', []);
    expect(empty.changedFiles.paths).toEqual([]);
  });

  it('when readChangedFiles is called, should return the same measurable subset as readGitChangeSet', () => {
    // given: the same repo read through both entry points
    // when: readChangedFiles and readGitChangeSet run
    // then: their changedFiles agree on paths and baseline mapping
    const wrapper = readChangedFiles(repo, 'HEAD');
    const full = readGitChangeSet(repo, 'HEAD').changedFiles;
    expect([...wrapper.paths].sort()).toEqual([...full.paths].sort());
    expect(wrapper.baselinePathFor('src/new.ts')).toBe('src/old.ts');
  });
});

describe('(behavior) readBaseLineCount reads the base version or returns null', () => {
  it('when the file exists at base, should return its raw-line count', () => {
    // given: src/old.ts committed at HEAD with two lines and a trailing newline
    // when: readBaseLineCount reads it
    // then: the split-newline count is three
    expect(readBaseLineCount(repo, 'HEAD', 'src/old.ts')).toBe(3);
  });

  it('when the path or ref does not exist at base, should return null', () => {
    // given: the renamed target, an untracked file and an unresolvable ref
    // when: readBaseLineCount reads each
    // then: all return null rather than a zero count
    expect(readBaseLineCount(repo, 'HEAD', 'src/new.ts')).toBeNull();
    expect(readBaseLineCount(repo, 'HEAD', 'src/untracked.ts')).toBeNull();
    expect(readBaseLineCount(repo, 'v9.9.9-nope', 'src/old.ts')).toBeNull();
  });
});

describe('(integration) git read failures are refused rather than read as empty', () => {
  it('when the base ref cannot be resolved, should throw GitReadFailedError naming the command and root', () => {
    // given: a repository and an unresolvable baseRef
    // when: readGitChangeSet runs
    // then: it throws GitReadFailedError with the command, root and baseRef guidance
    let caught: unknown;
    try {
      readGitChangeSet(repo, 'v9.9.9-nope');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GitReadFailedError);
    const typed = caught as GitReadFailedError;
    expect(typed.name).toBe('GitReadFailedError');
    expect(typed.code).toBe('FILE_SIZE_GIT_READ_FAILED');
    expect(typed.message).toContain(
      'File-size scan refused: `git diff --name-status --relative -z --end-of-options v9.9.9-nope`'
    );
    expect(typed.message).toContain(`could not be read from git in ${repo}`);
    expect(typed.message).toContain('baseRef');
  });
});

describe('(render) GitReadFailedError carries its code, name and message shape', () => {
  it('when constructed directly, should expose the code, name and detail in the message', () => {
    // given: a what/root/detail triple
    // when: GitReadFailedError is constructed
    // then: the error code, name and full sentence are available to readers
    const error = new GitReadFailedError('`git x`', '/project', 'fatal: bad object');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('FILE_SIZE_GIT_READ_FAILED');
    expect(error.name).toBe('GitReadFailedError');
    expect(error.message).toBe(
      'File-size scan refused: `git x` could not be read from git in /project (fatal: bad object). ' +
        'A git failure is not "nothing changed"; fix the ref/path, or pass a `baseRef` that resolves.'
    );
  });
});
