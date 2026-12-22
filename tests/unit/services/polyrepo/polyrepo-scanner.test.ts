// tests/unit/services/polyrepo/polyrepo-scanner.test.ts
//
// Polyrepo child discovery: explicit child lists, automatic depth-1 discovery,
// sanitized ids, and refusal messages for missing or non-directory roots/children.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { scanPolyrepo } from '~/src/services/polyrepo/polyrepo-scanner.js';

declareDimensions('tests/unit/services/polyrepo/polyrepo-scanner.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ws = withTmpWorkspacePerTest('peaks-polyrepo-scanner-');

function makeDir(...parts: string[]): string {
  const dir = join(ws().path, ...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function makeGitDir(...parts: string[]): string {
  const dir = makeDir(...parts);
  mkdirSync(join(dir, '.git'), { recursive: true });
  return dir;
}

function makeGitFile(...parts: string[]): string {
  const dir = makeDir(...parts);
  writeFileSync(join(dir, '.git'), 'gitdir: ../real.git\n', 'utf8');
  return dir;
}

describe('(behavior) automatic and explicit discovery produce the expected children', () => {
  it('when auto-discovering, should keep only depth-1 directories with a .git entry', () => {
    // given: a root with git dirs, git files, a plain dir, dot dirs, a file and a nested repo
    // when: scanPolyrepo runs without explicit children
    // then: only the two direct git children are returned with their peaks scope
    makeGitDir('.hidden');
    makeGitDir('frontend');
    makeDir('frontend', '.peaks');
    makeGitFile('backend');
    makeDir('plain');
    writeFileSync(join(ws().path, 'note.txt'), 'text', 'utf8');
    makeGitDir('frontend', 'nested');
    const manifest = scanPolyrepo(ws().path);
    expect(manifest.children.map((child) => child.id).sort()).toEqual(['backend', 'frontend']);
    const frontend = manifest.children.find((child) => child.id === 'frontend');
    const backend = manifest.children.find((child) => child.id === 'backend');
    expect(frontend?.gitRoot).toBe(true);
    expect(frontend?.peaksScope).toBe('root+child');
    expect(frontend?.peaksInstalled).toBe(true);
    expect(backend?.gitRoot).toBe(true);
    expect(backend?.peaksScope).toBe('child-only');
    expect(backend?.peaksInstalled).toBe(false);
  });

  it('when explicit children are given, should use them instead of auto-discovery', () => {
    // given: a root with two named children, one a git repo with .peaks and one a plain dir
    // when: scanPolyrepo runs with explicit children including ./ prefix
    // then: both named children are returned and an unnamed repo is ignored
    makeGitDir('frontend');
    makeDir('frontend', '.peaks');
    makeGitDir('hidden-repo');
    makeDir('backend');
    const manifest = scanPolyrepo(ws().path, { explicitChildren: ['./frontend', 'backend'] });
    expect(manifest.children.map((child) => child.id)).toEqual(['frontend', 'backend']);
    expect(manifest.children[0]?.gitRoot).toBe(true);
    expect(manifest.children[0]?.peaksScope).toBe('root+child');
    expect(manifest.children[1]?.gitRoot).toBe(false);
    expect(manifest.children[1]?.peaksScope).toBe('child-only');
    expect(manifest.children[1]?.peaksInstalled).toBe(false);
  });

  it('when explicit children is an empty list, should fall back to auto-discovery', () => {
    // given: a root with one auto-discoverable git child
    // when: scanPolyrepo runs with an empty explicitChildren array
    // then: auto-discovery still returns the child
    makeGitDir('app');
    const manifest = scanPolyrepo(ws().path, { explicitChildren: [] });
    expect(manifest.children.map((child) => child.id)).toEqual(['app']);
  });

  it('when a child directory name needs sanitizing, should lowercase and dash-sanitize its id', () => {
    // given: a git child named with uppercase, spaces and punctuation
    // when: scanPolyrepo discovers it
    // then: the id is lowercased with invalid runs collapsed to dashes and edges trimmed
    makeGitDir('My App@1--');
    const manifest = scanPolyrepo(ws().path);
    expect(manifest.children[0]?.id).toBe('my-app-1');
  });

  it('when the root is missing, should throw a root-does-not-exist error', () => {
    // given: a path that does not exist
    // when: scanPolyrepo runs on it
    // then: the error names the resolved path
    const missing = join(ws().path, 'no-such-root');
    expect(() => scanPolyrepo(missing)).toThrow(
      `polyrepo root does not exist: ${resolve(missing)}`
    );
  });

  it('when the root is a file, should throw a root-is-not-a-directory error', () => {
    // given: a path pointing at a regular file
    // when: scanPolyrepo runs on it
    // then: the error names the resolved file path
    const file = join(ws().path, 'root.txt');
    writeFileSync(file, 'not a directory', 'utf8');
    expect(() => scanPolyrepo(file)).toThrow(`polyrepo root is not a directory: ${resolve(file)}`);
  });

  it('when an explicit child is missing, should throw with its resolved path', () => {
    // given: a root without the requested child
    // when: scanPolyrepo runs with explicitChildren
    // then: the error names the missing resolved path
    const manifest = () => scanPolyrepo(ws().path, { explicitChildren: ['ghost'] });
    expect(manifest).toThrow(
      `polyrepo child directory does not exist: ${join(ws().path, 'ghost')}`
    );
  });

  it('when an explicit child path is a file, should throw a not-a-directory error', () => {
    // given: a regular file named as an explicit child
    // when: scanPolyrepo runs with explicitChildren
    // then: the error names the resolved file path
    const file = join(ws().path, 'child.txt');
    writeFileSync(file, 'file', 'utf8');
    expect(() => scanPolyrepo(ws().path, { explicitChildren: ['child.txt'] })).toThrow(
      `polyrepo child path is not a directory: ${resolve(file)}`
    );
  });

  it('when scanPolyrepo runs with a relative root, should resolve it to an absolute root', () => {
    // given: the current working directory is the tmp workspace
    // when: scanPolyrepo is called with "."
    // then: root is the resolved absolute path
    const manifest = scanPolyrepo('.');
    expect(manifest.root).toBe(resolve(ws().path));
  });
});

describe('(integration) the scanner reads real directories and git markers', () => {
  it('when a child has a .git directory and a .peaks directory, should report both as present', () => {
    // given: a child with a real .git directory and a .peaks directory
    // when: scanPolyrepo runs
    // then: gitRoot and peaksInstalled are both true
    makeGitDir('service');
    makeDir('service', '.peaks');
    const child = scanPolyrepo(ws().path).children[0];
    expect(child?.path).toBe(resolve(join(ws().path, 'service')));
    expect(child?.gitRoot).toBe(true);
    expect(child?.peaksInstalled).toBe(true);
  });

  it('when a child has a .git file pointer, should count it as a git root', () => {
    // given: a child whose .git is a worktree-style file
    // when: scanPolyrepo runs
    // then: gitRoot is true and peaksScope is child-only
    makeGitFile('worktree');
    const child = scanPolyrepo(ws().path).children[0];
    expect(child?.gitRoot).toBe(true);
    expect(child?.peaksScope).toBe('child-only');
    expect(child?.peaksInstalled).toBe(false);
  });
});

describe('(render) the manifest shape is stable', () => {
  it('when scanPolyrepo returns, should emit version 1, absolute root and ISO detectedAt', () => {
    // given: a root with one child
    // when: scanPolyrepo returns the manifest
    // then: the manifest has the documented keys and timestamp format
    makeGitDir('web');
    const manifest = scanPolyrepo(ws().path);
    expect(Object.keys(manifest).sort()).toEqual(['children', 'detectedAt', 'root', 'version']);
    expect(manifest.version).toBe(1);
    expect(manifest.root).toBe(resolve(ws().path));
    expect(new Date(manifest.detectedAt).toISOString()).toBe(manifest.detectedAt);
    expect(manifest.children[0]?.path).toBe(resolve(join(ws().path, 'web')));
  });
});

describe('(a11y) discovery errors are readable to an operator', () => {
  it('when the root is missing, should include the resolved path in the message', () => {
    // given: a missing root path
    // when: scanPolyrepo throws
    // then: the human-readable message names the path
    const missing = join(ws().path, 'absent');
    let message = '';
    try {
      scanPolyrepo(missing);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('polyrepo root does not exist:');
    expect(message).toContain(resolve(missing));
  });
});
