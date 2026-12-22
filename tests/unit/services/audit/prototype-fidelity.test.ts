// tests/unit/services/audit/prototype-fidelity.test.ts
//
// Behaviour + branch coverage for the prototype-fidelity enforcer helpers:
// stub-marker pattern detection across every listed pattern, missing/clean
// files, and test-file discovery across src/ and non-src/ source dirs, nested
// directories, non-test files, a file-shaped tests path and absent dirs. All
// filesystem work happens in os.tmpdir() and is removed after each test.
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y — the helpers return structured arrays only, with no
// user-facing prose, exit code or terminal surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  findStubMarkers,
  findTestFiles
} from '../../../../src/services/audit/enforcers/prototype-fidelity.js';

declareDimensions(
  'tests/unit/services/audit/prototype-fidelity.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'library returns structured arrays only; no user-facing prose, exit code or terminal surface'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-prototype-fidelity-'));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, text: string): string {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return path;
}

const ALL_PATTERNS = [
  '\\bTODO\\b',
  '\\bFIXME\\b',
  '\\bXXX\\b',
  '\\bHACK\\b',
  '\\bstub\\b\\s*[:=]',
  '\\bnot implemented\\b'
];

describe('Scenario: behavior — stub marker detection covers every pattern', () => {
  it('when a file carries all stub markers, should report every pattern and its snippet', () => {
    // given: a file with one hit per pattern, a clean file and a missing path
    // when: findStubMarkers scans them
    // then: only the marked file produces markers, in pattern order, with no test files
    const root = workspace();
    write(
      root,
      'src/stub.ts',
      [
        "export const a = 'TODO';",
        "export const b = 'FIXME';",
        "export const c = 'XXX';",
        "export const d = 'HACK';",
        "export const e = 'stub: placeholder';",
        "export const f = 'not implemented';"
      ].join('\n')
    );
    write(root, 'src/clean.ts', 'export const ok = true; // TODOs and stubbed words');
    const result = findStubMarkers({
      projectRoot: root,
      filePaths: ['src/stub.ts', 'src/clean.ts', 'src/missing.ts']
    });
    expect(result.testFiles).toEqual([]);
    expect(result.stubMarkers.map((marker) => marker.pattern)).toEqual(ALL_PATTERNS);
    expect(result.stubMarkers.map((marker) => marker.snippet)).toEqual([
      'TODO',
      'FIXME',
      'XXX',
      'HACK',
      'stub:',
      'not implemented'
    ]);
    expect(result.stubMarkers.every((marker) => marker.filePath === 'src/stub.ts')).toBe(true);
  });

  it('when no input files are supplied, should return an empty result', () => {
    // given: a workspace and an empty filePaths list
    // when: findStubMarkers scans nothing
    // then: both arrays are empty
    const root = workspace();
    expect(findStubMarkers({ projectRoot: root, filePaths: [] })).toEqual({
      stubMarkers: [],
      testFiles: []
    });
  });

  it('when a missing file is listed, should skip it without throwing', () => {
    // given: a file list containing only an absent path
    // when: findStubMarkers runs
    // then: the read failure is swallowed and no markers are reported
    const root = workspace();
    const result = findStubMarkers({ projectRoot: root, filePaths: ['src/absent.ts'] });
    expect(result.stubMarkers).toEqual([]);
  });
});

describe('Scenario: integration — test file discovery maps and walks directories', () => {
  it('when src/widgets maps to tests/widgets, should collect nested test and spec files', () => {
    // given: a tests/widgets tree with test/spec files, plain files and nested dirs
    // when: findTestFiles runs for src/widgets
    // then: only .test.ts and .spec.ts files are returned, including nested ones
    const root = workspace();
    const expected = [
      write(root, 'tests/widgets/a.test.ts', ''),
      write(root, 'tests/widgets/b.spec.ts', ''),
      write(root, 'tests/widgets/sub/deep.test.ts', ''),
      write(root, 'tests/widgets/fake.test.ts/inner.spec.ts', '')
    ];
    write(root, 'tests/widgets/c.ts', '');
    write(root, 'tests/widgets/notes.md', '');
    mkdirSync(join(root, 'tests', 'widgets', 'empty-dir'), { recursive: true });
    const result = findTestFiles(root, 'src/widgets');
    expect([...result].sort()).toEqual([...expected].sort());
  });

  it('when sourceDir has no src/ prefix, should resolve it relative to the root', () => {
    // given: a custom/area directory holding one spec file
    // when: findTestFiles runs with the unprefixed source dir
    // then: the replacement does not run and the file is found in place
    const root = workspace();
    const expected = write(root, 'custom/area/x.spec.ts', '');
    expect(findTestFiles(root, 'custom/area')).toEqual([expected]);
  });

  it('when the mapped tests directory is absent, should return an empty list', () => {
    // given: a workspace with no tests/nope directory
    // when: findTestFiles runs for src/nope
    // then: the absent directory yields no files
    const root = workspace();
    expect(findTestFiles(root, 'src/nope')).toEqual([]);
  });

  it('when the mapped tests path is a file, should return an empty list', () => {
    // given: tests/filecase is a regular file rather than a directory
    // when: findTestFiles runs for src/filecase
    // then: the directory check refuses it and returns empty
    const root = workspace();
    write(root, 'tests/filecase', 'not a directory');
    expect(findTestFiles(root, 'src/filecase')).toEqual([]);
  });

  it('when the mapped tests directory is empty, should return an empty list', () => {
    // given: an empty tests/empty directory
    // when: findTestFiles runs for src/empty
    // then: walking the empty directory returns no files
    const root = workspace();
    mkdirSync(join(root, 'tests', 'empty'), { recursive: true });
    expect(findTestFiles(root, 'src/empty')).toEqual([]);
  });
});
