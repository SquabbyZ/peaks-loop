// tests/unit/services/scan/orphan-diff.test.ts
//
// Behavior and git-integration coverage for the orphan-diff helpers: parsing
// `git diff --name-status` output into added/removed/modified buckets, the
// baseRef argument, failure tolerance and the changed-file set used by
// working-tree-scoped scans.
//
// Dimensions covered:
//   - behavior:    status bucketing, malformed-line skipping, scope selection
//   - integration: real git repositories under os.tmpdir() plus non-repo dirs
//   - render:      OMITTED — returns structured buckets/sets, no formatted text
//   - a11y:        OMITTED — no user-visible message or exit-code surface

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const childHooks = vi.hoisted(() => ({
  override: null as null | { status: number | null; stdout?: string },
  calls: [] as Array<{
    command: string;
    args: string[];
    options: Record<string, unknown> | undefined;
  }>
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: (command: string, args: string[], options?: Record<string, unknown>) => {
      childHooks.calls.push({ command, args, options });
      if (childHooks.override !== null) return childHooks.override;
      return actual.spawnSync(command, args, options as never);
    }
  };
});

import { changedFileSet, diffVsHead } from '../../../../src/services/scan/orphan-diff.js';

declareDimensions(
  'tests/unit/services/scan/orphan-diff.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns structured diff buckets and a Set, no rendered output' },
    { dim: 'a11y', reason: 'no user-visible message, label or exit code' }
  ]
);

const roots: string[] = [];

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', windowsHide: true });
}

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-orphan-diff-'));
  roots.push(root);
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  return root;
}

function makeNonRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-orphan-diff-nogit-'));
  roots.push(root);
  return root;
}

function commitAll(root: string, message: string): void {
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', message);
}

beforeEach(() => {
  childHooks.override = null;
  childHooks.calls.length = 0;
});

afterEach(() => {
  childHooks.override = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — name-status parsing', () => {
  it('when git reports A/D/M/R/C and unknown statuses, should bucket only known codes', () => {
    // given: a mocked git output covering every mapped status plus unknown codes
    // when: diffVsHead parses the output
    // then: files land in the matching bucket and unknown or typechange codes are ignored
    childHooks.override = {
      status: 0,
      stdout: [
        'A\tadded.ts',
        'D\tremoved.ts',
        'M\tmodified.ts',
        'R100\told.ts\tnew.ts',
        'C75\tsrc.ts\tdest.ts',
        'X\tweird.ts',
        'T\ttypechange.ts',
        ''
      ].join('\n')
    };
    const buckets = diffVsHead('/tmp/ignored');
    expect(buckets.added).toEqual(['added.ts']);
    expect(buckets.removed).toEqual(['removed.ts']);
    expect(buckets.modified).toEqual(['modified.ts', 'old.ts', 'src.ts']);
  });

  it('when output contains malformed lines, should skip them and preserve paths with spaces', () => {
    // given: git output with empty lines, a missing tab, an empty path and spaced paths
    // when: diffVsHead parses the lines
    // then: malformed lines are dropped and paths with spaces are kept intact
    childHooks.override = {
      status: 0,
      stdout: [
        '',
        'Mmissingtab',
        'M\t',
        'M\t\tother',
        'A\tsrc/my file.ts',
        'R100\told name.ts\tnew name.ts'
      ].join('\n')
    };
    const buckets = diffVsHead('/tmp/ignored');
    expect(buckets.added).toEqual(['src/my file.ts']);
    expect(buckets.modified).toEqual(['old name.ts']);
    expect(buckets.removed).toEqual([]);
  });

  it('when git exits non-zero or produces no stdout, should return empty buckets', () => {
    // given: a failing git invocation and a successful invocation with empty stdout
    // when: diffVsHead runs against each mocked result
    // then: both return empty buckets
    childHooks.override = { status: 1, stdout: 'A\tignored.ts\n' };
    expect(diffVsHead('/tmp/ignored')).toEqual({ added: [], removed: [], modified: [] });
    childHooks.override = { status: 0, stdout: '' };
    expect(diffVsHead('/tmp/ignored')).toEqual({ added: [], removed: [], modified: [] });
  });

  it('when a baseRef is supplied or omitted, should build the matching git diff argv', () => {
    // given: a mocked successful empty diff
    // when: diffVsHead runs with and without a baseRef
    // then: the baseRef replaces HEAD and the spawn options pin cwd, timeout and windowsHide
    childHooks.override = { status: 0, stdout: '' };
    diffVsHead('/work/root');
    diffVsHead('/work/root', 'origin/main');
    expect(childHooks.calls).toHaveLength(2);
    expect(childHooks.calls[0]).toEqual({
      command: 'git',
      args: ['diff', '--name-status', 'HEAD'],
      options: {
        cwd: '/work/root',
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true
      }
    });
    expect(childHooks.calls[1]?.args).toEqual(['diff', '--name-status', 'origin/main']);
  });

  it('when changedFileSet scope is all, should return the supplied files without spawning git', () => {
    // given: a file list and scope all
    // when: changedFileSet computes the changed set
    // then: every supplied file is returned and git is never invoked
    const set = changedFileSet({
      files: ['a.ts', 'src/b.ts'],
      scope: 'all',
      baseRef: undefined,
      projectRoot: '/does/not/exist'
    });
    expect([...set]).toEqual(['a.ts', 'src/b.ts']);
    expect(childHooks.calls).toHaveLength(0);
  });

  it('when changedFileSet scope is git-diff, should combine added and modified but exclude removed', () => {
    // given: a mocked diff with added, removed and modified files
    // when: changedFileSet runs under git-diff scope
    // then: the set contains added plus modified only
    childHooks.override = {
      status: 0,
      stdout: 'A\ta.ts\nD\tgone.ts\nM\tm.ts\nR100\told.ts\tnew.ts\n'
    };
    const set = changedFileSet({
      files: ['ignored.ts'],
      scope: 'git-diff',
      baseRef: 'main',
      projectRoot: '/work'
    });
    expect([...set].sort()).toEqual(['a.ts', 'm.ts', 'old.ts']);
    expect(childHooks.calls[0]?.args).toEqual(['diff', '--name-status', 'main']);
  });
});

describe('integration — real git repositories', () => {
  it('when a repository has working-tree changes, should bucket added, removed and modified files', () => {
    // given: a committed repo with one uncommitted add, delete and modification
    // when: diffVsHead inspects the working tree against HEAD
    // then: each change lands in its bucket and modified files appear in the changed set
    const root = makeRepo();
    writeFileSync(join(root, 'a.ts'), 'a\n', 'utf8');
    writeFileSync(join(root, 'b.ts'), 'b\n', 'utf8');
    commitAll(root, 'init');
    writeFileSync(join(root, 'a.ts'), 'a2\n', 'utf8');
    unlinkSync(join(root, 'b.ts'));
    writeFileSync(join(root, 'c.ts'), 'c\n', 'utf8');
    git(root, 'add', 'c.ts');

    const buckets = diffVsHead(root);
    expect(buckets.added).toEqual(['c.ts']);
    expect(buckets.removed).toEqual(['b.ts']);
    expect(buckets.modified).toEqual(['a.ts']);

    const changed = changedFileSet({
      files: ['ignored.ts'],
      scope: 'working-tree',
      baseRef: undefined,
      projectRoot: root
    });
    expect([...changed].sort()).toEqual(['a.ts', 'c.ts']);
  });

  it('when a baseRef is given in a real repo, should diff against that ref and return empty on a clean tree', () => {
    // given: two commits where the second modifies a.ts and adds b.ts
    // when: diffVsHead runs against HEAD and against HEAD~1
    // then: HEAD sees no changes while HEAD~1 sees the second commit's changes
    const root = makeRepo();
    writeFileSync(join(root, 'a.ts'), 'a\n', 'utf8');
    commitAll(root, 'first');
    writeFileSync(join(root, 'a.ts'), 'a2\n', 'utf8');
    writeFileSync(join(root, 'b.ts'), 'b\n', 'utf8');
    commitAll(root, 'second');

    expect(diffVsHead(root)).toEqual({ added: [], removed: [], modified: [] });
    const vsBase = diffVsHead(root, 'HEAD~1');
    expect(vsBase.added).toEqual(['b.ts']);
    expect(vsBase.modified).toEqual(['a.ts']);
    expect(vsBase.removed).toEqual([]);
  });

  it('when the project root is not a git repo or the ref is unknown, should return empty buckets', () => {
    // given: a non-repository temp directory and a repo with an unknown base ref
    // when: diffVsHead runs in each
    // then: git failure produces empty buckets without throwing
    const nonRepo = makeNonRepo();
    expect(diffVsHead(nonRepo)).toEqual({ added: [], removed: [], modified: [] });

    const repo = makeRepo();
    writeFileSync(join(repo, 'a.ts'), 'a\n', 'utf8');
    commitAll(repo, 'init');
    expect(diffVsHead(repo, 'no-such-ref')).toEqual({ added: [], removed: [], modified: [] });
  });
});
