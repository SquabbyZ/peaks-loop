// A configured reviewer must see the slice, not the workspace's dirty paperwork.
// These arms build a real scratch repository: a dirty `.peaks/**` file must not
// spend the diff budget, exclusions are named, and an empty scoped diff is said.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GIT_DIFF_MAX_BYTES,
  readGitSlice,
  scopeWorkingTreeDiff
} from '../../../../src/services/reviewer/reviewer-context-git.js';
import { createScratchGitRepo, type ScratchGitRepo } from '../../_setup/scratch-git-repo.js';

let repo: ScratchGitRepo | undefined;

afterEach(() => {
  repo?.dispose();
  repo = undefined;
});

function scratch(): ScratchGitRepo {
  repo = createScratchGitRepo('reviewer-git-');
  return repo;
}

function runGit(target: ScratchGitRepo, args: string[]): void {
  const result = spawnSync('git', ['-C', target.path, ...args], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      `reviewer-git fixture: git ${args.join(' ')} failed: ` +
        `${result.error?.message ?? ''} ${String(result.stderr ?? '').trim()}`
    );
  }
}

function writeAt(target: ScratchGitRepo, relative: string, body: string | Buffer): void {
  const path = join(target.path, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function commitBase(target: ScratchGitRepo, files: Record<string, string | Buffer>): void {
  for (const [relative, body] of Object.entries(files)) writeAt(target, relative, body);
  runGit(target, ['add', '--all', '--force']);
  runGit(target, ['commit', '--quiet', '-m', 'base']);
}

function diffBlock(path: string, body: string): string {
  return (
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n` +
    `@@ -1 +1 @@\n-${body}\n+${body}\n`
  );
}

describe('readGitSlice — the diff is scoped to the review', () => {
  it('when .peaks/** is dirty, should keep the src/** hunk inside the diff', () => {
    // Given: a repo whose .peaks edit is larger than the whole diff cap
    // When:  the reviewer's git slice is read
    // Then:  the paperwork is excluded and the src hunk starts at byte 0
    const target = scratch();
    commitBase(target, {
      'src/real.ts': 'export const before = false;\n',
      '.peaks/PROJECT.md': 'paperwork\n'
    });
    writeAt(target, '.peaks/PROJECT.md', `paperwork\n${'P'.repeat(5_000)}\n`);
    writeAt(target, 'src/real.ts', 'export const before = true;\n');

    const slice = readGitSlice(target.path);
    const diff = slice.diff ?? '';
    const firstSrc = diff.indexOf('diff --git a/src/real.ts');

    expect(slice.diffState).toBe('ok');
    expect(firstSrc).toBe(0);
    expect(diff).toContain('+export const before = true;');
    expect(diff).not.toContain('PROJECT.md');
    expect(slice.diffExcluded?.files).toContain('.peaks/PROJECT.md');
    expect(slice.diffExcluded?.bytes ?? 0).toBeGreaterThan(5_000);
  });

  it('when excluded paths are dirty, should report each path and its bytes', () => {
    // Given: a repo with dirty lockfile, generated, cache and binary paths
    // When:  the reviewer's git slice is read
    // Then:  every exclusion is named and none reaches the diff body
    const target = scratch();
    commitBase(target, {
      'src/keep.ts': 'export const keep = 1;\n',
      'pnpm-lock.yaml': 'lockfileVersion: 1\n',
      'dist/bundle.js': 'console.log("old");\n',
      '.stryker-tmp/state.json': '{"old":true}\n',
      '.playwright-mcp/session.json': '{"old":true}\n',
      'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])
    });
    const excludedPaths = [
      'pnpm-lock.yaml',
      'dist/bundle.js',
      '.stryker-tmp/state.json',
      '.playwright-mcp/session.json',
      'logo.png'
    ];
    writeAt(target, 'src/keep.ts', 'export const keep = 2;\n');
    writeAt(target, 'pnpm-lock.yaml', 'lockfileVersion: 2\n');
    writeAt(target, 'dist/bundle.js', 'console.log("new");\n');
    writeAt(target, '.stryker-tmp/state.json', '{"old":false}\n');
    writeAt(target, '.playwright-mcp/session.json', '{"old":false}\n');
    writeAt(target, 'logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x02]));

    const slice = readGitSlice(target.path);
    const diff = slice.diff ?? '';

    expect(diff).toContain('src/keep.ts');
    for (const path of excludedPaths) {
      expect(slice.diffExcluded?.files).toContain(path);
      expect(diff).not.toContain(path);
    }
    expect(slice.diffExcluded?.files).not.toContain('src/keep.ts');
    expect(slice.diffExcluded?.bytes ?? 0).toBeGreaterThan(0);
    expect(slice.diffState).toBe('ok');
  });

  it('when only excluded paths are dirty, should name the diff scoped-empty', () => {
    // Given: a repo whose only working-tree change is under .peaks/
    // When:  the reviewer's git slice is read
    // Then:  the empty diff is named scoped-empty and the path is reported
    const target = scratch();
    commitBase(target, { '.peaks/PROJECT.md': 'paperwork\n', 'src/stable.ts': 'stable\n' });
    writeAt(target, '.peaks/PROJECT.md', 'paperwork changed\n');

    const slice = readGitSlice(target.path);

    expect(slice.diff).toBe('');
    expect(slice.diffState).toBe('scoped-empty');
    expect(slice.diffExcluded?.files).toContain('.peaks/PROJECT.md');
    expect(slice.diffOmitted?.files).toEqual([]);
  });
});

describe('scopeWorkingTreeDiff — the budget is deterministic and reported', () => {
  it('when reviewable blocks overflow, should bound and report the omitted file', () => {
    // Given: a synthetic diff whose two source blocks exceed the 2048-byte cap
    // When:  it is scoped twice
    // Then:  both runs agree, stay under the cap, and name the omitted bytes
    const raw = `${diffBlock('src/a.ts', 'a'.repeat(700))}${diffBlock('src/b.ts', 'b'.repeat(700))}`;
    const first = scopeWorkingTreeDiff(raw, true);
    const second = scopeWorkingTreeDiff(raw, true);

    expect(first).toEqual(second);
    expect(Buffer.byteLength(first.diff, 'utf8')).toBeLessThanOrEqual(GIT_DIFF_MAX_BYTES);
    expect(first.omitted.files).toEqual(['src/b.ts']);
    expect(first.omitted.bytes).toBeGreaterThan(0);
    expect(first.diff).toContain('[diff bounded:');
    expect(first.excluded.files).toEqual([]);
  });
});
