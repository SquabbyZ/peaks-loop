// tests/unit/lint/baseline-incremental-add.test.ts
//
// `node .husky/peaks-gate-baseline.mjs --add-new-files` — the fast incremental baseline path
// (slice v0.3, 2026-12-28). Fixture-repo style, like `baseline-monotonicity-generator.test.ts`:
// every arm runs the REAL generator in an OS-temp repository with the measurement tools stubbed,
// so no whole-tree run is paid for and nothing writes into this repository.
//
// Dimensions:
//   - behavior:    row added / ceilings untouched / refusals on dirty new gated files
//   - integration: the real generator process against a scratch git fixture
//   - render:      the refusal names the new file and the ceiling row it would raise
//   - a11y:        the exit code and the full-regeneration instruction an operator reads

import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import { createFixture } from './_file-size-hooks-fixture.js';

declareDimensions('tests/unit/lint/baseline-incremental-add.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Fixture = ReturnType<typeof createFixture>;
type Files = Record<string, Record<string, unknown>>;
type Artifact = {
  generatedAt: string;
  invocation: { linted: number };
  scope: { dirs: string[]; silentWarning: { scannedFiles: number } };
  shadow: Record<string, unknown>;
  ceilings: Record<string, number>;
  files: Files;
};

const FLAG = '--add-new-files';
const CLEAN_GATED = 'src/clean-new.ts';
const CLEAN_FILE_TEXT = 'export const cleanNew = 1;\n';

const fixtures: Fixture[] = [];

afterAll(() => {
  for (const fixture of fixtures) fixture.cleanup();
});

function git(root: string, args: readonly string[]): void {
  execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: 'ignore' });
}

/** Stage one new tracked file in the fixture, the way a developer adds a file. */
function addTracked(fixture: Fixture, rel: string, text: string): void {
  fixture.write(rel, text);
  git(fixture.root, ['add', '--', rel]);
}

/** Stage the removal of a tracked fixture file. */
function removeTracked(fixture: Fixture, rel: string): void {
  rmSync(join(fixture.root, rel));
  git(fixture.root, ['add', '-A', '--', rel]);
}

function artifact(fixture: Fixture): Artifact {
  return JSON.parse(readFileSync(fixture.artifactPath, 'utf8')) as Artifact;
}

/** Reset the fixture's tools to clean, zero-measuring stubs, optionally dirtying one path. */
function installStubs(
  fixture: Fixture,
  eslintTarget: string | null = null,
  commentNarrative = 0,
  emptyCatch = 0
): void {
  fixture.write(
    'node_modules/eslint/bin/eslint.js',
    [
      "const path = require('node:path');",
      'const files = process.argv.slice(2).filter((a) => /^(src|tests|packages|scripts)\\//.test(a));',
      `const target = ${JSON.stringify(eslintTarget)};`,
      'const out = files.map((f) => ({',
      '  filePath: path.resolve(f),',
      "  messages: target !== null && f.includes(target) ? [{ ruleId: 'no-var', severity: 2, message: 'bad' }] : []",
      '}));',
      "process.stdout.write(JSON.stringify(out) + '\\n');",
      ''
    ].join('\n')
  );
  fixture.write(
    'scripts/lint/silent-warning-detector.mjs',
    [
      "const p = process.argv.slice(2).filter((a) => !a.startsWith('-'));",
      'console.log(JSON.stringify({ scannedFiles: p.length, byRule: {',
      `  'catch-return-null': 0, 'empty-catch': ${String(emptyCatch)} } }));`,
      ''
    ].join('\n')
  );
  fixture.write(
    'scripts/lint/comment-hygiene-detector.ts',
    [
      "const p = process.argv.slice(2).filter((a) => !a.startsWith('-'));",
      "console.log(JSON.stringify({ schemaVersion: 1, scopeSource: 'explicit paths (caller-supplied)',",
      `  scannedFiles: p.length, askedFiles: p.length, commentLines: 0, deadReferences: 0, narrative: ${String(commentNarrative)} }));`,
      ''
    ].join('\n')
  );
}

/** Build a seeded fixture: clean stubs, one existing shadow test, committed baseline artifact. */
function seededFixture(name: string): Fixture {
  const fixture = createFixture(name);
  fixtures.push(fixture);
  installStubs(fixture);
  fixture.write('tests/unit/existing.test.ts', 'export const existing = 1;\n');
  fixture.commitAll('fixture: clean stubs and one existing shadow test');
  const seed = fixture.runGenerator(['--seed']);
  if (seed.code !== 0) throw new Error(`fixture seed failed: ${seed.out}`);
  fixture.commitAll('fixture: baseline artifact committed');
  return fixture;
}

function run(fixture: Fixture): { code: number; out: string } {
  return fixture.runGenerator([FLAG]);
}

describe('Scenario: behavior — a clean new gated file is appended without touching anything else', () => {
  it(
    'when a clean new gated file is added, should add its zero row and bump the counters',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a seeded fixture and one new clean gated file, staged
      const fixture = seededFixture('incremental-a');
      const before = artifact(fixture);
      addTracked(fixture, CLEAN_GATED, CLEAN_FILE_TEXT);

      // when: the fast path runs
      const runOut = run(fixture);

      // then: exit 0, the row is added in scope order, counters bump, ceilings and old rows hold
      expect(runOut.code, runOut.out).toBe(0);
      expect(runOut.out).toContain('added 1 gated row(s)');
      const after = artifact(fixture);
      expect(after.files[CLEAN_GATED]).toEqual({
        eslint: 0,
        eslintErrors: 0,
        coverageGap: false,
        notLinted: false,
        prettierClean: true
      });
      expect(Object.keys(after.files)).toEqual([...Object.keys(before.files), CLEAN_GATED].sort());
      for (const file of Object.keys(before.files)) {
        expect(after.files[file], `${file} row must be byte-identical`).toEqual(before.files[file]);
      }
      expect(after.ceilings).toEqual(before.ceilings);
      expect(after.invocation.linted).toBe(before.invocation.linted + 1);
      expect(after.scope.silentWarning.scannedFiles).toBe(
        before.scope.silentWarning.scannedFiles + 1
      );
      expect(after.shadow).toEqual(before.shadow);
      expect(after.generatedAt).not.toBe(before.generatedAt);
    }
  );
});

describe('Scenario: a11y — a new gated file that would raise a ceiling is refused untouched', () => {
  const cases: ReadonlyArray<readonly [string, string, string, string]> = [
    ['eslint finding', 'src/bad-eslint.ts', CLEAN_FILE_TEXT, 'eslintFindings'],
    ['unformatted file', 'src/bad-prettier.ts', 'export const   bad=1;\n', 'prettierUnformatted'],
    ['narrative comment', 'src/bad-comment.ts', CLEAN_FILE_TEXT, 'commentNarrativeLines'],
    ['empty catch', 'src/bad-catch.ts', CLEAN_FILE_TEXT, 'silentWarningEmptyCatch'],
    [
      'over-cap file',
      'src/bad-size.ts',
      `${Array.from({ length: 302 }, (_, i) => `export const x${String(i)} = ${String(i)};`).join('\n')}\n`,
      'fileSizeOverCap'
    ]
  ];

  it(
    'when a new gated file has a finding, unformatted text, narrative comment, empty catch or over-cap size, should refuse and leave the artifact untouched',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS * 3 },
    () => {
      const fixture = seededFixture('incremental-b');
      const before = readFileSync(fixture.artifactPath, 'utf8');

      for (const [label, rel, text, key] of cases) {
        // given: a new gated file whose shape would raise one ceiling row, and stubs that
        //        surface exactly that violation for this case
        installStubs(
          fixture,
          label === 'eslint finding' ? 'bad-eslint' : null,
          label === 'narrative comment' ? 1 : 0,
          label === 'empty catch' ? 1 : 0
        );
        addTracked(fixture, rel, text);

        // when: the fast path runs
        const result = run(fixture);

        // then: refused, the file and the would-be-raised row are named, bytes untouched
        expect(result.code, `${label}: ${result.out}`).toBe(1);
        expect(result.out, label).toContain('REFUSING');
        expect(result.out, label).toContain(rel);
        expect(result.out, label).toContain(key);
        expect(result.out, label).toMatch(/new files must be clean/);
        expect(readFileSync(fixture.artifactPath, 'utf8'), `${label} wrote bytes`).toBe(before);
        removeTracked(fixture, rel);
      }
    }
  );
});

describe('Scenario: behavior — a new shadow test file updates the shadow block only', () => {
  it(
    'when a new shadow test file is tracked, should update shadow counts and add no row',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a seeded fixture, a new tracked shadow test file that has one eslint error
      const fixture = seededFixture('incremental-c');
      const before = artifact(fixture);
      installStubs(fixture, 'new-shadow');
      addTracked(fixture, 'tests/unit/new-shadow.test.ts', 'export const shadow = 1;\n');

      // when: the fast path runs
      const result = run(fixture);

      // then: no files[] row, shadow population and counts move, ceilings and rows hold
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain('added 0 gated row(s) and 1 shadow file(s)');
      const after = artifact(fixture);
      expect(after.files).toEqual(before.files);
      expect(after.ceilings).toEqual(before.ceilings);
      expect(after.shadow.measuredFiles).toBe(Number(before.shadow.measuredFiles) + 1);
      expect(after.shadow.eslintFindings).toBe(Number(before.shadow.eslintFindings) + 1);
      expect(after.shadow.eslintErrors).toBe(Number(before.shadow.eslintErrors) + 1);
      expect(after.shadow.fileSizeOverCap).toBe(before.shadow.fileSizeOverCap);
      expect(after.shadow.fileSizeExcessLines).toBe(before.shadow.fileSizeExcessLines);
      expect(after.scope).toEqual(before.scope);
      expect(after.invocation).toEqual(before.invocation);
    }
  );
});

describe('Scenario: behavior — no new files is a no-op and a deleted row refuses', () => {
  it(
    'when no new tracked files exist, should exit 0 and write nothing',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a seeded fixture with no new tracked files
      const fixture = seededFixture('incremental-d');
      const before = readFileSync(fixture.artifactPath, 'utf8');

      // when: the fast path runs
      const result = run(fixture);

      // then: a clear no-op message, exit 0, bytes untouched (including generatedAt)
      expect(result.code, result.out).toBe(0);
      expect(result.out).toMatch(/no new tracked files/);
      expect(result.out).not.toContain('wrote');
      expect(readFileSync(fixture.artifactPath, 'utf8')).toBe(before);
    }
  );

  it(
    'when a files[] row names a file no longer tracked, should refuse and point at the full regeneration',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // given: a seeded fixture and a tracked gated file removed from the index
      const fixture = seededFixture('incremental-e');
      const before = readFileSync(fixture.artifactPath, 'utf8');
      removeTracked(fixture, 'src/tidy.ts');

      // when: the fast path runs
      const result = run(fixture);

      // then: refused with the full-regeneration instruction, artifact untouched
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain('REFUSING');
      expect(result.out).toContain('src/tidy.ts');
      expect(result.out).toContain('node .husky/peaks-gate-baseline.mjs');
      expect(readFileSync(fixture.artifactPath, 'utf8')).toBe(before);
    }
  );
});
