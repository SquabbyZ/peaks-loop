// tests/unit/services/design/audit/audit-walk-branches.test.ts
//
// Edge branches of the bounded source walk: skipped directories, extension
// case-insensitivity, paths that escape the app, unreadable directories, the
// maxFiles bound and the options defaults.
//
// Dimensions:
//   - behavior:    sorted app-relative file lists and gap reporting
//   - render:      the exact gap line and result array shape
//   - integration: walks real temp trees
//   - a11y:        OMITTED — gaps are machine path lines, not a human surface

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import {
  DEFAULT_MAX_WALK_FILES,
  walkFiles
} from '../../../../../src/services/design/audit/audit-walk.js';

declareDimensions(
  'tests/unit/services/design/audit/audit-walk-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'gap lines are machine paths, not a human-facing surface' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

const canSymlink = ((): boolean => {
  const probe = mkdtempSync(join(tmpdir(), 'peaks-walk-symlink-'));
  try {
    writeFileSync(join(probe, 'target.txt'), 'x', 'utf8');
    symlinkSync(join(probe, 'target.txt'), join(probe, 'link.txt'), 'file');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-audit-walk-'));
  roots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body, 'utf8');
  }
  return root;
}

describe('Scenario: integration — the walk lists wanted files only', () => {
  it('when a tree mixes extensions and skipped directories, should return only wanted sorted files', () => {
    // given: wanted and unwanted files beside every skipped directory family
    // when: the root is walked with the .tsx extension
    // then: only the wanted files appear, app-relative and sorted
    const root = makeRoot({
      'files/a.tsx': 'a',
      'files/b.TSX': 'b',
      'files/c.txt': 'c',
      'node_modules/x.tsx': 'x',
      '.git/y.tsx': 'y',
      'dist/z.tsx': 'z',
      'build/w.tsx': 'w',
      'coverage/v.tsx': 'v',
      '.next/u.tsx': 'u',
      'out/t.tsx': 't'
    });
    expect(walkFiles(root, '.', new Set(['.tsx']))).toEqual(['files/a.tsx', 'files/b.TSX']);
  });

  it('when a file name starts with two dots, should drop it as escaping the app path', () => {
    // given: a hidden-style file whose relative path begins with two dots
    // when: the tree is walked
    // then: only the normal file is recorded
    const root = makeRoot({ '..weird.tsx': 'w', 'ok.tsx': 'ok' });
    expect(walkFiles(root, '.', new Set(['.tsx']))).toEqual(['ok.tsx']);
  });

  it.skipIf(!canSymlink)(
    'when a directory contains a symlink entry, should skip it without treating it as a file',
    () => {
      // given: a real file and a symlink beside it
      // when: the tree is walked
      // then: only the real file is listed
      const root = makeRoot({ 'files/real.tsx': 'real' });
      symlinkSync(join(root, 'files', 'real.tsx'), join(root, 'files', 'link.tsx'), 'file');
      expect(walkFiles(root, 'files', new Set(['.tsx']))).toEqual(['files/real.tsx']);
    }
  );
});

describe('Scenario: behavior — missing and escaping roots yield nothing', () => {
  it('when the root is missing or outside the app root, should return an empty list', () => {
    // given: a temp app root and two unusable start paths
    // when: each path is walked
    // then: every call returns an empty list
    const root = makeRoot({ 'files/a.tsx': 'a' });
    expect(walkFiles(root, 'missing', new Set(['.tsx']))).toEqual([]);
    expect(walkFiles(root, '../outside', new Set(['.tsx']))).toEqual([]);
  });

  it('when the start path is a regular file, should report it as an unreadable directory', () => {
    // given: a start path that exists but is a file, not a directory
    // when: it is walked with a gap sink
    // then: the catch path records one unreadable-directory gap
    const root = makeRoot({ 'plain.txt': 'x' });
    const gaps: string[] = [];
    const result = walkFiles(root, 'plain.txt', new Set(['.tsx']), { gaps });
    expect(result).toEqual([]);
    expect(gaps).toEqual(['plain.txt (unreadable directory)']);
  });
});

describe('Scenario: behavior — the maxFiles bound stops the walk and reports it', () => {
  it('when maxFiles is smaller than the matching file count, should keep a prefix and add a gap', () => {
    // given: two matching files and a one-file bound
    // when: the tree is walked
    // then: one file survives and the gap names the bound
    const root = makeRoot({ 'files/a.tsx': 'a', 'files/b.tsx': 'b' });
    const gaps: string[] = [];
    const result = walkFiles(root, 'files', new Set(['.tsx']), { gaps, maxFiles: 1 });
    expect(result).toHaveLength(1);
    expect(gaps).toEqual(['files (walk stopped at its 1-file bound)']);
  });

  it('when maxFiles is zero, should stop before recording any file', () => {
    // given: a matching file and a zero-file bound
    // when: the tree is walked
    // then: nothing is recorded and the zero bound is named
    const root = makeRoot({ 'files/a.tsx': 'a' });
    const gaps: string[] = [];
    const result = walkFiles(root, 'files', new Set(['.tsx']), { gaps, maxFiles: 0 });
    expect(result).toEqual([]);
    expect(gaps).toEqual(['files (walk stopped at its 0-file bound)']);
  });

  it('when no options are supplied, should use the default bound and no gap sink', () => {
    // given: a nested file and no options
    // when: the root is walked
    // then: the default bound is exposed and the nested file is returned
    const root = makeRoot({ 'src/nested/page.tsx': 'p' });
    expect(DEFAULT_MAX_WALK_FILES).toBe(20000);
    expect(walkFiles(root, '.', new Set(['.tsx']))).toEqual(['src/nested/page.tsx']);
  });
});
