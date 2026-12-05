// tests/unit/scan/is-git-work-tree.test.ts
//
// F38 (rid 2026-12-06-governance-batch-3): `isGitWorkTree` is independent of
// git's ENGLISH stderr. It forces `LC_ALL=C` / `LANG=C` on the probe, so a
// localized git still reports "not a git repository" in the language the
// classifier reads, and it keeps the three-valued contract:
//
//   true   — a real work tree
//   false  — a directory that is not a repository at all (no `.git` marker)
//   null   — git could not answer: missing binary, or a corrupt repository
//            (a `.git` marker exists, so "not a repository" is not a verdict
//            about an absent one — it is fail-closed)
//
// The corrupt arm is the one F38 adds: the same exit status and sentence as an
// absent repository, disambiguated by the marker walk.
//
// Dimensions: behavior (three return values), integration (real git, real
// temp repositories), render (no output is rendered), a11y (the skip warning
// stays a named sentence, never a silent pass).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { isGitWorkTree } from '../../../src/services/scan/file-size-baseline.js';

declareDimensions(
  'tests/unit/scan/is-git-work-tree.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the probe returns a value; it prints and writes nothing' },
    {
      dim: 'a11y',
      reason:
        'the caller-side warning text is pinned by rd-transition-gates-no-git; this file exercises only the probe value'
    }
  ]
);

let roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

/** A real repository with one commit, so `HEAD` resolves. */
function makeRepo(): string {
  const root = makeTempDir('peaks-f38-repo-');
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  execFileSync(
    'git',
    [
      '-C',
      root,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init'
    ],
    { stdio: 'ignore', windowsHide: true }
  );
  return root;
}

/** A directory that carries a `.git` marker but is not a usable repository:
 *  git exits non-zero with the same "not a git repository" sentence an absent
 *  repository produces. */
function makeCorruptRepo(): string {
  const root = makeTempDir('peaks-f38-corrupt-');
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, '.git', 'HEAD'), 'not a valid ref\n', 'utf8');
  return root;
}

describe('(behavior) the probe answers only the repository question', () => {
  it('should return false for a directory with no .git marker anywhere above it', () => {
    // given: a bare temp directory (outside every repository)
    // when: the probe runs
    // then: it is false, the "not a repository" answer
    const plain = makeTempDir('peaks-f38-plain-');

    expect(isGitWorkTree(plain)).toBe(false);
  });

  it('should return true for a real work tree and its subdirectory', () => {
    // given: a real repository and a nested directory
    // when: the probe runs in both
    // then: both are inside the work tree
    const repo = makeRepo();
    const nested = join(repo, 'src', 'deep');
    mkdirSync(nested, { recursive: true });

    expect(isGitWorkTree(repo)).toBe(true);
    expect(isGitWorkTree(nested)).toBe(true);
  });

  it('should return null for a corrupt repository (fail-closed)', () => {
    // given: a `.git` marker that git cannot read
    // when: the probe runs
    // then: null, not false — an unreadable repository is not an absent one
    expect(isGitWorkTree(makeCorruptRepo())).toBe(null);
  });

  it('should stay correct while a non-English locale is set in the environment', () => {
    // given: ambient locale variables that would localize git's message
    // when: the probe runs against an absent repository and a real one
    // then: the forced C locale keeps the answers false / true
    const previous = { LC_ALL: process.env['LC_ALL'], LANG: process.env['LANG'] };
    process.env['LC_ALL'] = 'zh_CN.UTF-8';
    process.env['LANG'] = 'zh_CN.UTF-8';
    try {
      const plain = makeTempDir('peaks-f38-locale-');
      const repo = makeRepo();

      expect(isGitWorkTree(plain)).toBe(false);
      expect(isGitWorkTree(repo)).toBe(true);
    } finally {
      if (previous.LC_ALL === undefined) delete process.env['LC_ALL'];
      else process.env['LC_ALL'] = previous.LC_ALL;
      if (previous.LANG === undefined) delete process.env['LANG'];
      else process.env['LANG'] = previous.LANG;
    }
  });
});

describe('(integration) the marker walk decides false vs null, not the sentence', () => {
  it('should return null when an ancestor carries the unusable .git marker', () => {
    // given: a project directory nested under a corrupt repository
    // when: the probe runs on the child
    // then: git sees the ancestor marker and the probe stays fail-closed
    const parent = makeCorruptRepo();
    const child = join(parent, 'project');
    mkdirSync(child, { recursive: true });

    expect(isGitWorkTree(child)).toBe(null);
  });
});
