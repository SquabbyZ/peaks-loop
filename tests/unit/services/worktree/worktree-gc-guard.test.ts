// tests/unit/services/worktree/worktree-gc-guard.test.ts
//
// Behavior and filesystem-integration coverage for the managed skill junction
// guard: which peaks-* entries count as worktree references, how symlinks and
// marker-file fallbacks are resolved, and how outside targets are ignored.
//
// Dimensions covered:
//   - behavior:    filtering by name/marker/link type and containment checks
//   - integration: temp directories with real junctions/symlinks and markers
//   - render:      OMITTED — returns structured reference records, no rendered text
//   - a11y:        OMITTED — no user-visible message or exit code surface

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const fsHooks = vi.hoisted(() => ({ failLstat: false }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    lstatSync: (path: Parameters<typeof actual.lstatSync>[0]) => {
      if (fsHooks.failLstat) throw new Error('lstat unavailable');
      return actual.lstatSync(path);
    }
  };
});

import { findManagedSkillJunctionReferences } from '../../../../src/services/worktree/worktree-gc-guard.js';

declareDimensions(
  'tests/unit/services/worktree/worktree-gc-guard.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns structured junction reference records' },
    { dim: 'a11y', reason: 'no user-visible message, label or exit code' }
  ]
);

const roots: string[] = [];
const links: string[] = [];

function makeBase(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-gc-guard-'));
  roots.push(root);
  return root;
}

function makeLink(target: string, linkPath: string): void {
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  links.push(linkPath);
}

function writeMarker(linkPath: string, content: string): void {
  writeFileSync(`${linkPath}.peaks-managed`, content, 'utf8');
}

function removeLink(linkPath: string): void {
  try {
    rmdirSync(linkPath);
  } catch {
    try {
      unlinkSync(linkPath);
    } catch {
      // best effort; the parent temp root removal cleans up afterwards
    }
  }
}

afterEach(() => {
  fsHooks.failLstat = false;
  while (links.length > 0) {
    removeLink(links.pop() as string);
  }
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('integration — junction discovery', () => {
  it('when peaks-* junctions point inside the worktree, should return only those inside references', () => {
    // given: a skill root with inside, outside, sibling-prefix and self junctions plus distractors
    // when: findManagedSkillJunctionReferences scans the skill root
    // then: only the inside and self references are returned
    const base = makeBase();
    const worktree = join(base, 'worktree');
    const target = join(worktree, 'skills', 'peaks-code');
    const outside = join(base, 'outside');
    const sibling = join(base, 'worktree-sibling');
    mkdirSync(target, { recursive: true });
    mkdirSync(outside, { recursive: true });
    mkdirSync(sibling, { recursive: true });

    const skillRoot = join(base, 'installed-skills');
    mkdirSync(skillRoot, { recursive: true });
    makeLink(target, join(skillRoot, 'peaks-code'));
    writeMarker(join(skillRoot, 'peaks-code'), target);
    makeLink(outside, join(skillRoot, 'peaks-outside'));
    writeMarker(join(skillRoot, 'peaks-outside'), outside);
    makeLink(sibling, join(skillRoot, 'peaks-sibling'));
    writeMarker(join(skillRoot, 'peaks-sibling'), sibling);
    makeLink(worktree, join(skillRoot, 'peaks-root'));
    writeMarker(join(skillRoot, 'peaks-root'), worktree);

    // distractors: wrong prefix, plain directory, missing marker, standalone marker file
    mkdirSync(join(skillRoot, 'other-skill'));
    const plain = join(skillRoot, 'peaks-plain');
    mkdirSync(plain);
    writeMarker(plain, target);
    mkdirSync(join(skillRoot, 'peaks-nomarker'));
    writeFileSync(join(skillRoot, 'peaks-standalone.peaks-managed'), target, 'utf8');

    const refs = findManagedSkillJunctionReferences({
      worktreePath: worktree,
      skillRoots: [skillRoot]
    });
    expect(refs.map((r) => basename(r.junctionPath)).sort()).toEqual(['peaks-code', 'peaks-root']);
    const codeRef = refs.find((r) => basename(r.junctionPath) === 'peaks-code');
    expect(codeRef).toEqual({
      junctionPath: resolve(skillRoot, 'peaks-code'),
      target: resolve(target)
    });
    const rootRef = refs.find((r) => basename(r.junctionPath) === 'peaks-root');
    expect(rootRef?.target).toBe(resolve(worktree));
  });
});

describe('behavior — marker fallback and edge cases', () => {
  it('when lstat fails for marked entries, should fall back to trimmed marker targets inside the worktree', () => {
    // given: marked entries whose lstat throws, with inside, empty and outside marker targets
    // when: findManagedSkillJunctionReferences scans the skill root
    // then: only the trimmed inside target becomes a reference
    const base = makeBase();
    const worktree = join(base, 'worktree');
    const inside = join(worktree, 'nested', 'peaks-a');
    mkdirSync(inside, { recursive: true });
    const skillRoot = join(base, 'skills');
    for (const name of ['peaks-gone', 'peaks-empty', 'peaks-outside']) {
      mkdirSync(join(skillRoot, name), { recursive: true });
    }
    writeMarker(join(skillRoot, 'peaks-gone'), `  ${inside}\n`);
    writeMarker(join(skillRoot, 'peaks-empty'), '   \n');
    writeMarker(join(skillRoot, 'peaks-outside'), join(base, 'not-in-worktree'));
    fsHooks.failLstat = true;

    const refs = findManagedSkillJunctionReferences({
      worktreePath: worktree,
      skillRoots: [skillRoot]
    });
    expect(refs).toEqual([
      {
        junctionPath: resolve(skillRoot, 'peaks-gone'),
        target: inside
      }
    ]);
  });

  it('when a marker belongs to a plain directory, should not treat the directory as a link', () => {
    // given: a real peaks-* directory with a matching marker file pointing inside the worktree
    // when: findManagedSkillJunctionReferences inspects it
    // then: it is skipped because lstat reports it is not a symbolic link
    const base = makeBase();
    const worktree = join(base, 'worktree');
    const target = join(worktree, 'peaks-plain');
    mkdirSync(target, { recursive: true });
    const skillRoot = join(base, 'skills');
    const plain = join(skillRoot, 'peaks-plain');
    mkdirSync(plain, { recursive: true });
    writeMarker(plain, target);

    const refs = findManagedSkillJunctionReferences({
      worktreePath: worktree,
      skillRoots: [skillRoot]
    });
    expect(refs).toEqual([]);
  });

  it('when a skill root does not exist, should skip it and still scan later roots', () => {
    // given: a missing skill root followed by a root containing a managed junction inside the worktree
    // when: findManagedSkillJunctionReferences scans both roots
    // then: the missing root is ignored and the existing root yields its reference
    const base = makeBase();
    const worktree = join(base, 'worktree');
    const target = join(worktree, 'peaks-b');
    mkdirSync(target, { recursive: true });
    const skillRoot = join(base, 'skills');
    makeLink(target, join(skillRoot, 'peaks-b'));
    writeMarker(join(skillRoot, 'peaks-b'), target);

    const refs = findManagedSkillJunctionReferences({
      worktreePath: worktree,
      skillRoots: [join(base, 'missing-root'), skillRoot]
    });
    expect(refs).toHaveLength(1);
    expect(refs[0]?.junctionPath).toBe(resolve(skillRoot, 'peaks-b'));
  });

  it('when the worktree path casing differs, should compare normalized paths case-insensitively', () => {
    // given: a managed junction whose target resolves under the worktree path
    // when: the caller supplies the worktree path in upper case
    // then: the reference is still recognized as inside the worktree
    const base = makeBase();
    const worktree = join(base, 'worktree');
    const target = join(worktree, 'peaks-c');
    mkdirSync(target, { recursive: true });
    const skillRoot = join(base, 'skills');
    makeLink(target, join(skillRoot, 'peaks-c'));
    writeMarker(join(skillRoot, 'peaks-c'), target);

    const refs = findManagedSkillJunctionReferences({
      worktreePath: worktree.toUpperCase(),
      skillRoots: [skillRoot]
    });
    expect(refs).toHaveLength(1);
    expect(refs[0]?.target).toBe(resolve(target));
  });
});
