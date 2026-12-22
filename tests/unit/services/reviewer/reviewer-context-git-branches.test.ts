// tests/unit/services/reviewer/reviewer-context-git-branches.test.ts
//
// Branch coverage for the reviewer git slice: diff-block parsing, exclusion
// and binary partition, the 2048-byte deterministic bound, diff/meta render
// helpers, and every spawn failure shape (injected through a mocked spawnSync).
//
// Dimensions:
//   - behavior:    pure scoping / bounding / render helpers and error mapping
//   - render:      gitDiffBody and gitDiffMeta output
//   - integration: mocked child_process boundary for readGitSlice failure arms
//   - a11y:        OMITTED (no human-facing surface of its own)

import { describe, expect, it, beforeEach, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type SpawnResult = {
  error?: unknown;
  status?: number | null;
  stdout?: unknown;
  stderr?: unknown;
};

const control = vi.hoisted(() => ({
  next: null as null | ((args: readonly string[]) => SpawnResult),
  calls: [] as string[][]
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: (command: string, args: readonly string[]) => {
      control.calls.push([...args]);
      if (control.next !== null) return control.next(args);
      return actual.spawnSync(command, args);
    }
  };
});

import {
  GIT_DIFF_MAX_BYTES,
  SCOPED_EMPTY_DIFF_BODY,
  gitDiffBody,
  gitDiffMeta,
  isExcludedReviewPath,
  readGitSlice,
  scopeWorkingTreeDiff,
  type GitSlice
} from '../../../../src/services/reviewer/reviewer-context-git.js';

declareDimensions(
  'tests/unit/services/reviewer/reviewer-context-git-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no human-facing surface: structured fields and messages only' }]
);

beforeEach(() => {
  control.next = null;
  control.calls = [];
});

function slice(overrides: Partial<GitSlice> = {}): GitSlice {
  return {
    changedFiles: null,
    changedFilesReason: null,
    diff: null,
    diffReason: null,
    ...overrides
  };
}

function rawBlock(path: string, body: string): string {
  return (
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n` +
    `@@ -1 +1 @@\n-${body}\n+${body}\n`
  );
}

function exactBlock(path: string, bytes: number): string {
  const head = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-`;
  const tail = '\n+x\n';
  const fill = bytes - Buffer.byteLength(head + tail, 'utf8');
  return `${head}${'x'.repeat(fill)}${tail}`;
}

describe('(behavior) git slice render helpers', () => {
  it('when gitDiffBody sees a null diff, should return null', () => {
    // given: a slice whose diff could not be read
    // when: gitDiffBody is called
    // then: it returns null rather than inventing a body
    expect(gitDiffBody(slice({ diff: null }))).toBeNull();
  });

  it('when gitDiffBody sees a non-empty diff, should return it verbatim', () => {
    // given: a slice carrying a diff body
    // when: gitDiffBody is called
    // then: the body is returned unchanged
    expect(gitDiffBody(slice({ diff: '+changed\n' }))).toBe('+changed\n');
  });

  it('when gitDiffBody sees an empty diff, should distinguish scoped-empty from no diff', () => {
    // given: two empty diffs, one scoped-empty and one ordinary
    // when: gitDiffBody is called for each
    // then: the scoped case names the scope and the ordinary case names the empty diff
    expect(gitDiffBody(slice({ diff: '', diffState: 'scoped-empty' }))).toBe(
      SCOPED_EMPTY_DIFF_BODY
    );
    expect(gitDiffBody(slice({ diff: '', diffState: 'ok' }))).toBe('(no tracked-file diff)');
    expect(gitDiffBody(slice({ diff: '' }))).toBe('(no tracked-file diff)');
  });

  it('when gitDiffMeta sees a null diff, should return undefined', () => {
    // given: a slice whose diff is absent
    // when: gitDiffMeta is called
    // then: no metadata object is produced
    expect(gitDiffMeta(slice({ diff: null }))).toBeUndefined();
  });

  it('when gitDiffMeta sees a diff with no omissions, should report ok with empty defaults', () => {
    // given: a slice whose diff succeeded but carries no state or omissions
    // when: gitDiffMeta is called
    // then: the metadata defaults to ok, empty lists and zero bytes
    expect(gitDiffMeta(slice({ diff: '+x' }))).toEqual({
      state: 'ok',
      excluded: [],
      excludedBytes: 0,
      omitted: [],
      omittedBytes: 0
    });
  });

  it('when gitDiffMeta sees a scoped diff with exclusions and omissions, should surface them', () => {
    // given: a slice naming excluded and omitted paths with their bytes
    // when: gitDiffMeta is called
    // then: every populated field is copied into the metadata
    const meta = gitDiffMeta(
      slice({
        diff: '',
        diffState: 'scoped-empty',
        diffExcluded: { files: ['.peaks/a.md'], bytes: 12 },
        diffOmitted: { files: ['src/b.ts'], bytes: 34 }
      })
    );

    expect(meta).toEqual({
      state: 'scoped-empty',
      excluded: ['.peaks/a.md'],
      excludedBytes: 12,
      omitted: ['src/b.ts'],
      omittedBytes: 34
    });
  });

  it('when a path matches generated or paperwork families, should be excluded from review', () => {
    // given: paths from every excluded family plus ordinary source paths
    // when: isExcludedReviewPath is called for each
    // then: the excluded families are true and the source paths are false
    const excluded = [
      '.peaks/PROJECT.md',
      'dist/bundle.js',
      'packages/app/dist/out.js',
      '.stryker-tmp/state.json',
      'nested/.playwright-mcp/session.json',
      'pnpm-lock.yaml',
      'sub/package-lock.json',
      'bun.lock',
      'bun.lockb',
      'npm-shrinkwrap.json',
      'Cargo.lock',
      'go.sum'
    ];
    for (const path of excluded) {
      expect(isExcludedReviewPath(path)).toBe(true);
    }
    expect(isExcludedReviewPath('src/app.ts')).toBe(false);
    expect(isExcludedReviewPath('.peaksx/readme.md')).toBe(false);
    expect(isExcludedReviewPath('distribution/x.ts')).toBe(false);
  });
});

describe('(behavior) diff partitioning and bounds', () => {
  it('when the diff is empty and the tree is clean, should return an ok empty scope', () => {
    // given: an empty raw diff and a clean tree
    // when: scopeWorkingTreeDiff is called
    // then: the diff is empty with state ok and no omissions
    const scoped = scopeWorkingTreeDiff('', false);

    expect(scoped.diff).toBe('');
    expect(scoped.state).toBe('ok');
    expect(scoped.excluded).toEqual({ files: [], bytes: 0 });
    expect(scoped.omitted).toEqual({ files: [], bytes: 0 });
  });

  it('when blocks are malformed, binary, deleted or oddly prefixed, should partition and name them', () => {
    // given: a raw diff carrying unparseable, binary, deleted, prefixed and quoted-path blocks
    // when: scopeWorkingTreeDiff is called
    // then: unparseable and binary blocks are excluded with names and kept blocks carry files
    const raw = [
      'garbage without a header\n',
      'diff --git a/logo.png b/logo.png\nBinary files a/logo.png and b/logo.png differ\n',
      'diff --git a/other.bin b/other.bin\nGIT binary patch\n',
      'diff --git a/img.png b/img.png\nBinary files a/img.png and b/img.png differ\n',
      'diff --git a/removed.ts b/removed.ts\n--- a/removed.ts\n+++ /dev/null\n@@ -1 +1 @@\n-old\n',
      '+++ c/src/wrong.ts\n',
      'diff --git a/header-only.ts b/header-only.ts\n',
      'diff --git "a/sp ace.ts" "b/sp ace.ts"\n--- "a/sp ace.ts"\n+++ "b/sp ace.ts"\n@@ -1 +1 @@\n-a\n+b\n'
    ].join('');
    const scoped = scopeWorkingTreeDiff(raw, true);

    expect(scoped.diff).toContain('removed.ts');
    expect(scoped.diff).toContain('header-only.ts');
    expect(scoped.diff).toContain('sp ace.ts');
    expect(scoped.excluded.files).toContain('(unparsed diff header)');
    expect(scoped.excluded.files).toContain('logo.png');
    expect(scoped.excluded.files).toContain('img.png');
    expect(scoped.excluded.bytes).toBeGreaterThan(0);
    expect(scoped.excluded.files).not.toContain('removed.ts');
  });

  it('when a single block overflows the budget, should keep its utf8-safe prefix and omit the rest', () => {
    // given: two blocks that fit and a third whose byte cut lands inside a multibyte char
    // when: scopeWorkingTreeDiff is called
    // then: the cut is valid UTF-8, the omitted file is named and the output stays bounded
    const blockA = exactBlock('src/a.ts', 200);
    const blockB = exactBlock('src/b.ts', 1100);
    const room = GIT_DIFF_MAX_BYTES - 96 - Buffer.byteLength(blockA + blockB, 'utf8');
    const path = 'src/c.ts';
    const head = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-`;
    const pad = room - 1 - Buffer.byteLength(head, 'utf8');
    const blockC = `${head}${'x'.repeat(pad)}é${'y'.repeat(400)}\n+z\n`;
    const scoped = scopeWorkingTreeDiff(`${blockA}${blockB}${blockC}`, true);

    expect(scoped.diff).toContain('src/a.ts');
    expect(scoped.diff).toContain('src/b.ts');
    expect(scoped.diff).not.toContain('é');
    expect(scoped.diff).toContain('[diff bounded:');
    expect(Buffer.byteLength(scoped.diff, 'utf8')).toBeLessThanOrEqual(GIT_DIFF_MAX_BYTES);
    expect(scoped.omitted.files).toEqual(['src/c.ts']);
    expect(scoped.omitted.bytes).toBeGreaterThan(400);
  });

  it('when the kept blocks exactly fill the body budget, should omit the next block whole', () => {
    // given: one block exactly filling the body budget and a second block after it
    // when: scopeWorkingTreeDiff is called
    // then: no partial prefix is taken and only the second block is omitted
    const blockA = exactBlock('src/a.ts', GIT_DIFF_MAX_BYTES - 96);
    const blockB = exactBlock('src/b.ts', 200);
    const scoped = scopeWorkingTreeDiff(`${blockA}${blockB}`, true);

    expect(scoped.diff).toContain('src/a.ts');
    expect(scoped.diff).not.toContain('src/b.ts');
    expect(scoped.diff).toContain('[diff bounded:');
    expect(scoped.omitted.files).toEqual(['src/b.ts']);
    expect(scoped.omitted.bytes).toBe(200);
  });
});

describe('(integration) readGitSlice failure arms', () => {
  it('when status spawn fails with an Error, should surface its message on both fields', () => {
    // given: spawnSync returns an Error for the status read
    // when: readGitSlice is called
    // then: both changedFiles and diff are null with the error message as reason
    control.next = () => ({ error: new Error('spawn ENOENT') });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFiles).toBeNull();
    expect(result.changedFilesReason).toBe('spawn ENOENT');
    expect(result.diff).toBeNull();
    expect(result.diffReason).toBe('spawn ENOENT');
    expect(gitDiffBody(result)).toBeNull();
    expect(control.calls).toEqual([['status', '--porcelain']]);
  });

  it('when status spawn fails with a non-Error, should stringify the cause', () => {
    // given: spawnSync returns a plain string as its error value
    // when: readGitSlice is called
    // then: the reason carries the stringified error
    control.next = () => ({ error: 'plain failure' });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFilesReason).toBe('plain failure');
    expect(result.diffReason).toBe('plain failure');
  });

  it('when status exits non-zero with stderr, should trim stderr into the reason', () => {
    // given: git status exits 2 with padded stderr
    // when: readGitSlice is called
    // then: the trimmed stderr is the reason
    control.next = () => ({ status: 2, stdout: '', stderr: '  fatal: bad repo \n' });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFilesReason).toBe('fatal: bad repo');
    expect(result.diffReason).toBe('fatal: bad repo');
  });

  it('when status exits non-zero without stderr, should name the exit status', () => {
    // given: git status exits 1 with blank stderr
    // when: readGitSlice is called
    // then: the reason falls back to the exit status text
    control.next = () => ({ status: 1, stdout: '', stderr: '   \n' });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFilesReason).toBe('git exited 1');
  });

  it('when status succeeds but diff fails, should keep the changed files and name the diff reason', () => {
    // given: status succeeds with porcelain output and diff exits non-zero
    // when: readGitSlice is called
    // then: changedFiles is kept while diff is null with the diff failure reason
    control.next = (args) =>
      args[0] === 'status'
        ? { status: 0, stdout: ' M src/a.ts\n', stderr: '' }
        : { status: 128, stdout: '', stderr: 'diff is broken\n' };
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFiles).toBe(' M src/a.ts\n');
    expect(result.changedFilesReason).toBeNull();
    expect(result.diff).toBeNull();
    expect(result.diffReason).toBe('diff is broken');
    expect(control.calls).toEqual([
      ['status', '--porcelain'],
      ['diff', '--no-color', '--no-ext-diff']
    ]);
  });

  it('when status exits non-zero with non-string stderr, should name the exit status', () => {
    // given: git status exits 1 and reports a non-string stderr value
    // when: readGitSlice is called
    // then: the reason falls back to the exit status text
    control.next = () => ({ status: 2, stdout: '', stderr: 42 });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFilesReason).toBe('git exited 2');
  });

  it('when both commands succeed with non-string stdout, should treat the output as empty', () => {
    // given: status and diff return non-string stdout values
    // when: readGitSlice is called
    // then: both reads fall back to empty strings and the state is ok
    control.next = () => ({ status: 0, stdout: 42, stderr: '' });
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFiles).toBe('');
    expect(result.diff).toBe('');
    expect(result.diffState).toBe('ok');
    expect(result.diffExcluded).toEqual({ files: [], bytes: 0 });
  });

  it('when both commands succeed with a dirty paperwork-only tree, should scope it empty', () => {
    // given: status reports a dirty .peaks file and diff returns its block
    // when: readGitSlice is called
    // then: the diff is scoped-empty and the excluded path is named
    const paperwork = rawBlock('.peaks/PROJECT.md', 'paperwork');
    control.next = (args) =>
      args[0] === 'status'
        ? { status: 0, stdout: ' M .peaks/PROJECT.md\n', stderr: '' }
        : { status: 0, stdout: paperwork, stderr: '' };
    const result = readGitSlice('/definitely/missing');
    expect(result.changedFiles).toBe(' M .peaks/PROJECT.md\n');
    expect(result.diff).toBe('');
    expect(result.diffState).toBe('scoped-empty');
    expect(result.diffExcluded?.files).toEqual(['.peaks/PROJECT.md']);
    expect(result.diffOmitted).toEqual({ files: [], bytes: 0 });
  });
});
