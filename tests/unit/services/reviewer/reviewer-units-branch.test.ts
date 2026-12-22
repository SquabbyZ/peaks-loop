// tests/unit/services/reviewer/reviewer-units-branch.test.ts
//
// Branch coverage for the deterministic reviewer-unit manifest builder:
// status-line parsing (renames/quotes/backslashes/directories/exclusions),
// line measurement (numstat, file fallback, git failures), template/group
// classification, unit splitting/overCap, and manifest writing guards.
//
// Dimensions covered:
//   - behavior:    parsing, grouping, splitting, refusals
//   - render:      manifest JSON shape and written file
//   - integration: temp filesystem and scratch git repository reads
//   - a11y:        refusal messages for bad rid/session id

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createScratchGitRepo, type ScratchGitRepo } from '../../_setup/scratch-git-repo.js';
import {
  buildReviewerManifest,
  writeReviewerManifest,
  type ReviewerManifest
} from '../../../../src/services/reviewer/reviewer-units.js';

declareDimensions('tests/unit/services/reviewer/reviewer-units-branch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let repo: ScratchGitRepo | undefined;

function makeRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function scratch(): ScratchGitRepo {
  repo = createScratchGitRepo('reviewer-units-git-');
  return repo;
}

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${String(result.stderr ?? '')}`);
  }
}

type Deps = NonNullable<Parameters<typeof buildReviewerManifest>[1]>;

function statusDeps(status: string | null, reason: string | null = null): Deps {
  return {
    gitReader: () => ({
      changedFiles: status,
      changedFilesReason: reason,
      diff: null,
      diffReason: null
    })
  };
}

function fixedLines(entries: Record<string, number>): Deps {
  return { lineCounter: () => new Map(Object.entries(entries)) };
}

afterEach(() => {
  repo?.dispose();
  repo = undefined;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('buildReviewerManifest — refusals and status parsing', () => {
  it('when rid is invalid, should refuse before reading git', () => {
    // given: a rid containing a slash
    // when:  the manifest is built
    // then:  the refusal names the invalid rid and returns no manifest
    const outcome = buildReviewerManifest(
      { projectRoot: makeRoot('ru-rid-'), rid: 'bad/rid' },
      statusDeps(' M src/a.ts')
    );
    expect(outcome).toEqual({
      ok: false,
      errors: ['invalid rid: bad/rid'],
      manifest: null
    });
  });

  it('when git status cannot be read, should surface the reason or unknown', () => {
    // given: gitReader outcomes with a reason and with null reason
    // when:  the manifest is built for each
    // then:  the error message carries the reason and falls back to unknown
    const root = makeRoot('ru-status-');
    const withReason = buildReviewerManifest(
      { projectRoot: root, rid: 'r1' },
      statusDeps(null, 'fatal: not a repository')
    );
    expect(withReason.ok).toBe(false);
    expect(withReason.errors).toEqual(['working tree could not be read: fatal: not a repository']);
    const noReason = buildReviewerManifest(
      { projectRoot: root, rid: 'r1' },
      statusDeps(null, null)
    );
    expect(noReason.errors).toEqual(['working tree could not be read: unknown']);
  });

  it('when status lines contain malformed, renamed, quoted, directory and excluded paths, should classify them', () => {
    // given: porcelain lines exercising every parseStatusLine branch
    // when:  the manifest is built
    // then:  valid paths are reviewable and directory/excluded entries are named
    const status = [
      'x',
      '    ',
      ' M src\\win.ts',
      ' M "src/q.ts"',
      'R  old.ts -> src/new.ts',
      ' M "src/one-sided.ts',
      '?? docs/',
      ' M .peaks/PROJECT.md'
    ].join('\n');
    const outcome = buildReviewerManifest(
      { projectRoot: makeRoot('ru-parse-'), rid: 'r1' },
      { ...statusDeps(status), ...fixedLines({}) }
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    expect(outcome.manifest.reviewableCount).toBe(4);
    const files = outcome.manifest.units.flatMap((unit) => unit.files);
    expect(files).toContain('src/win.ts');
    expect(files).toContain('src/q.ts');
    expect(files).toContain('src/new.ts');
    expect(files).toContain('"src/one-sided.ts');
    expect(outcome.manifest.excluded).toEqual([
      { path: 'docs/', reason: 'directory' },
      { path: '.peaks/PROJECT.md', reason: 'excluded-path' }
    ]);
  });
});

describe('buildReviewerManifest — templates, grouping and splitting', () => {
  it('when paths match each template family, should assign the expected template with maxFiles 1', () => {
    // given: one status line per template family
    // when:  the manifest is built with maxFiles 1
    // then:  each file lands in its own unit with the matching template
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['tests/unit/foo.test.ts', 'test-file'],
      ['src/plain.spec.ts', 'test-file'],
      ['src/cli/commands/tool.ts', 'cli-command'],
      ['src/extra-command.ts', 'cli-command'],
      ['skills/demo/SKILL.md', 'docs-skill'],
      ['docs/readme.md', 'docs-skill'],
      ['README.md', 'docs-skill'],
      ['src/db/schema.ts', 'config-schema'],
      ['src/auth/login.ts', 'security-sensitive'],
      ['src/queue/worker.ts', 'concurrency-io'],
      ['src/plain/logic.ts', 'typescript-logic'],
      ['tests/only.ts', 'test-file']
    ];
    const lines = cases.map(([path]) => ` M ${path}`).join('\n');
    const outcome = buildReviewerManifest(
      { projectRoot: makeRoot('ru-template-'), rid: 'r1', maxFiles: 1 },
      { ...statusDeps(lines), ...fixedLines({}) }
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    const byFile = new Map<string, string>();
    for (const unit of outcome.manifest.units) {
      expect(unit.files).toHaveLength(1);
      expect(unit.templates).toHaveLength(1);
      byFile.set(unit.files[0] ?? '', unit.templates[0] ?? '');
    }
    for (const [path, template] of cases) {
      expect(byFile.get(path)).toBe(template);
    }
  });

  it('when grouping depth varies, should bucket tests, deep paths, two-segment paths and root files', () => {
    // given: paths with tests/<area>/..., deep, two-segment, and one-segment shapes
    // when:  the manifest is built with a generous cap
    // then:  each group becomes its own unit with sorted files
    const status = [
      ' M tests/unit/a.test.ts',
      ' M tests/unit/b.test.ts',
      ' M tests/root.ts',
      ' M src/a/deep.ts',
      ' M src/two.ts',
      ' M root.ts'
    ].join('\n');
    const outcome = buildReviewerManifest(
      { projectRoot: makeRoot('ru-group-'), rid: 'r1', maxFiles: 10, maxLines: 100 },
      { ...statusDeps(status), ...fixedLines({}) }
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    const fileSets = outcome.manifest.units.map((unit) => [...unit.files]);
    expect(fileSets).toContainEqual(['tests/unit/a.test.ts', 'tests/unit/b.test.ts']);
    expect(fileSets).toContainEqual(['tests/root.ts']);
    expect(fileSets).toContainEqual(['src/a/deep.ts']);
    expect(fileSets).toContainEqual(['src/two.ts']);
    expect(fileSets).toContainEqual(['root.ts']);
  });

  it('when maxLines or maxFiles is exceeded, should start a new unit and flag overCap', () => {
    // given: one file above maxLines and a group split by the file cap
    // when:  the manifest is built
    // then:  the oversized unit is overCap and the split creates multiple units
    const oversized = buildReviewerManifest(
      { projectRoot: makeRoot('ru-cap-'), rid: 'r1', maxLines: 5 },
      {
        ...statusDeps(' M src/a/one.ts'),
        ...fixedLines({ 'src/a/one.ts': 10 })
      }
    );
    expect(oversized.ok).toBe(true);
    if (oversized.ok && oversized.manifest !== null) {
      expect(oversized.manifest.units).toHaveLength(1);
      expect(oversized.manifest.units[0]?.changedLines).toBe(10);
      expect(oversized.manifest.units[0]?.overCap).toBe(true);
    }
    const splitByCap = buildReviewerManifest(
      { projectRoot: makeRoot('ru-cap-'), rid: 'r1', maxFiles: 1, maxLines: 100 },
      {
        ...statusDeps(' M src/group/a.ts\n M src/group/b.ts'),
        ...fixedLines({ 'src/group/a.ts': 3, 'src/group/b.ts': 4 })
      }
    );
    expect(splitByCap.ok).toBe(true);
    if (splitByCap.ok && splitByCap.manifest !== null) {
      expect(splitByCap.manifest.units).toHaveLength(2);
      expect(splitByCap.manifest.units.map((u) => u.id)).toEqual(['unit-1', 'unit-2']);
      expect(splitByCap.manifest.units[0]?.changedLines).toBe(3);
    }
    const splitByLines = buildReviewerManifest(
      { projectRoot: makeRoot('ru-cap-'), rid: 'r1', maxFiles: 10, maxLines: 10 },
      {
        ...statusDeps(' M src/group/a.ts\n M src/group/b.ts'),
        ...fixedLines({ 'src/group/a.ts': 8, 'src/group/b.ts': 8 })
      }
    );
    expect(splitByLines.ok).toBe(true);
    if (splitByLines.ok && splitByLines.manifest !== null) {
      expect(splitByLines.manifest.units).toHaveLength(2);
      expect(splitByLines.manifest.units.map((u) => u.changedLines)).toEqual([8, 8]);
    }
  });

  it('when line counts are missing, should default the missing file to zero lines', () => {
    // given: a status line whose path is absent from the custom line map
    // when:  the manifest is built
    // then:  the unit records zero changed lines
    const outcome = buildReviewerManifest(
      { projectRoot: makeRoot('ru-missing-line-'), rid: 'r1' },
      { ...statusDeps(' M src/a.ts'), ...fixedLines({}) }
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    expect(outcome.manifest.units[0]?.changedLines).toBe(0);
  });
});

describe('buildReviewerManifest — real filesystem and git reads', () => {
  it('when git is unavailable or the directory is not a repo, should refuse with a read error', () => {
    // given: a non-repository directory and a nonexistent directory with no gitReader
    // when:  the manifest is built through the real git status path
    // then:  both report a working-tree read failure
    const plain = makeRoot('ru-plain-');
    const notRepo = buildReviewerManifest({ projectRoot: plain, rid: 'r1' });
    expect(notRepo.ok).toBe(false);
    expect(notRepo.errors[0]).toMatch(/^working tree could not be read: /);
    const absent = join(makeRoot('ru-absent-'), 'no-such-dir');
    const missing = buildReviewerManifest({ projectRoot: absent, rid: 'r1' });
    expect(missing.ok).toBe(false);
    expect(missing.errors[0]).toMatch(/^working tree could not be read: /);
  });

  it('when files are modified outside a repo, should fall back to counting file lines and read errors', () => {
    // given: a temp dir with a text file, a directory named like a file, and a missing path
    // when:  the manifest is built with only the status injected
    // then:  existing lines are counted, directory reads fail to zero, missing files are zero
    const root = makeRoot('ru-lines-');
    writeFileSync(join(root, 'a.ts'), 'one\ntwo\nthree\n', 'utf8');
    mkdirSync(join(root, 'dir.ts'), { recursive: true });
    const status = ' M a.ts\n M dir.ts\n M missing.ts';
    const outcome = buildReviewerManifest(
      { projectRoot: root, rid: 'r1', maxFiles: 1, maxLines: 100 },
      statusDeps(status)
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    const counts = new Map(
      outcome.manifest.units.flatMap((unit) =>
        unit.files.map((file) => [file, unit.changedLines] as const)
      )
    );
    expect(counts.get('a.ts')).toBe(4);
    expect(counts.get('dir.ts')).toBe(0);
    expect(counts.get('missing.ts')).toBe(0);
  });

  it('when a scratch repo has text and binary changes, should parse numstat and fall back for binary', () => {
    // given: a scratch git repo with a modified text file and modified binary file
    // when:  the manifest is built through default status and numstat readers
    // then:  the text count comes from numstat and binary lines never become NaN
    const target = scratch();
    writeFileSync(join(target.path, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
    writeFileSync(join(target.path, 'seed.txt'), 'seed\n', 'utf8');
    git(target.path, ['add', 'blob.bin', 'seed.txt']);
    git(target.path, ['commit', '--quiet', '-m', 'add files']);
    writeFileSync(join(target.path, 'seed.txt'), 'seed\nline2\nline3\n', 'utf8');
    writeFileSync(join(target.path, 'blob.bin'), Buffer.from([0, 9, 9, 9, 9]));
    const outcome = buildReviewerManifest({ projectRoot: target.path, rid: 'r1' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || outcome.manifest === null) return;
    const files = outcome.manifest.units.flatMap((unit) => unit.files);
    expect(files).toContain('seed.txt');
    expect(files).toContain('blob.bin');
    for (const unit of outcome.manifest.units) {
      expect(Number.isFinite(unit.changedLines)).toBe(true);
      expect(unit.changedLines).toBeGreaterThan(0);
    }
  });
});

describe('writeReviewerManifest', () => {
  it('when the session id or rid is unsafe, should throw a named error', () => {
    // given: manifests with traversal/separator session ids and an invalid rid
    // when:  writeReviewerManifest is called
    // then:  each unsafe input is refused with its message
    const root = makeRoot('ru-write-bad-');
    const manifest: ReviewerManifest = {
      schemaVersion: 1,
      rid: 'r1',
      generatedAt: '2026-06-15T00:00:00.000Z',
      reviewableCount: 0,
      excluded: [],
      units: []
    };
    expect(() =>
      writeReviewerManifest({ projectRoot: root, sessionId: '../escape', rid: 'r1', manifest })
    ).toThrow(/Invalid session id/);
    expect(() =>
      writeReviewerManifest({ projectRoot: root, sessionId: 'a/b', rid: 'r1', manifest })
    ).toThrow(/Invalid session id/);
    expect(() =>
      writeReviewerManifest({ projectRoot: root, sessionId: 'sess-1', rid: 'bad/rid', manifest })
    ).toThrow(/Invalid request id/);
  });

  it('when inputs are valid, should create the rd directory and write JSON with trailing newline', () => {
    // given: a temp project root and a complete manifest
    // when:  writeReviewerManifest writes it
    // then:  the returned path points at the rd file with the serialized manifest
    const root = makeRoot('ru-write-');
    const manifest: ReviewerManifest = {
      schemaVersion: 1,
      rid: 'r1',
      generatedAt: '2026-06-15T00:00:00.000Z',
      reviewableCount: 1,
      excluded: [{ path: '.peaks/x', reason: 'excluded-path' }],
      units: [
        {
          id: 'unit-1',
          files: ['src/a.ts'],
          templates: ['typescript-logic'],
          changedLines: 2,
          overCap: false
        }
      ]
    };
    const path = writeReviewerManifest({
      projectRoot: root,
      sessionId: 'sess-1',
      rid: 'r1',
      manifest
    });
    expect(path.replace(/\\/g, '/')).toContain(
      '.peaks/_runtime/sess-1/rd/reviewer-manifest-r1.json'
    );
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual(manifest);
  });
});
