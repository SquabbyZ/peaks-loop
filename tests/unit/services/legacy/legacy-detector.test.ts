// tests/unit/services/legacy/legacy-detector.test.ts
//
// `detectLegacy` scans a directory tree for legacy smells: todo/fixme/hack
// comments, console-log leftovers, any-type annotations, suppressed type
// errors, and oversized files, then buckets the summary and smell tier.
//
// Dimensions: behavior, integration (real temp filesystem), render, a11y
// (excerpt text is the human-readable finding surface).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { detectLegacy } from '../../../../src/services/legacy/legacy-detector.js';

declareDimensions('tests/unit/services/legacy/legacy-detector.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-legacy-'));
  roots.push(root);
  return root;
}

function writeSource(root: string, rel: string, content: string): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) detectLegacy pattern matching and summary bucketing', () => {
  it('when the requested directory is missing, should return an empty low-smell report', () => {
    // given: a temp project root with no src directory
    // when: detectLegacy scans the missing directory
    // then: the report carries the root and zero findings across every kind
    const root = makeRoot();
    const report = detectLegacy(root, 'src');
    expect(report).toEqual({
      projectRoot: root,
      scannedFiles: 0,
      findings: [],
      summary: {
        todo: 0,
        'console-log': 0,
        'any-type': 0,
        'large-file': 0,
        'ts-ignore': 0,
        fixme: 0,
        hack: 0
      },
      smells: 'low'
    });
  });

  it('when a source file mixes smells, should report one finding per line and bucket the summary', () => {
    // given: one TypeScript file containing every supported smell pattern
    // when: detectLegacy scans src
    // then: each matching line yields one finding and the summary splits fixme/hack from todo
    const root = makeRoot();
    writeSource(
      root,
      'src/patterns.ts',
      [
        '// TODO: clean up',
        '// FIXME: broken path',
        '/* HACK: temporary */',
        '<!-- XXX -->',
        "console.log('debug');",
        "console.debug('debug2');",
        "console.info('info');",
        'const a: any = 1;',
        'const b = c as any;',
        'const d = <any>value;',
        '// @ts-ignore',
        '// @ts-expect-error',
        '// @ts-nocheck',
        'const clean = 1;',
        '// TODO console.log("ignored")'
      ].join('\n')
    );
    const report = detectLegacy(root, 'src');
    expect(report.scannedFiles).toBe(1);
    expect(report.findings).toHaveLength(14);
    expect(report.summary).toEqual({
      todo: 3,
      'console-log': 3,
      'any-type': 3,
      'large-file': 0,
      'ts-ignore': 3,
      fixme: 1,
      hack: 1
    });
    expect(report.smells).toBe('medium');
    expect(report.findings.filter((f) => f.line === 15)).toEqual([
      {
        kind: 'todo',
        file: join(root, 'src/patterns.ts'),
        line: 15,
        excerpt: '// TODO console.log("ignored")'
      }
    ]);
    expect(report.findings.find((f) => f.line === 5)).toMatchObject({
      kind: 'console-log',
      excerpt: "console.log('debug');"
    });
  });

  it('when a file exceeds 500 lines, should add a file-level large-file finding', () => {
    // given: a source file with 501 lines
    // when: detectLegacy scans src
    // then: a large-file finding with a null line reports the line count
    const root = makeRoot();
    const file = writeSource(root, 'src/big.ts', Array(501).fill('const x = 1;').join('\n'));
    const report = detectLegacy(root, 'src');
    expect(report.findings).toEqual([
      { kind: 'large-file', file, line: null, excerpt: '501 lines (> 500)' }
    ]);
    expect(report.summary['large-file']).toBe(1);
  });

  it('when a file is exactly 500 lines, should not add a large-file finding', () => {
    // given: a source file bounded at the 500-line threshold
    // when: detectLegacy scans src
    // then: no large-file finding is emitted
    const root = makeRoot();
    writeSource(root, 'src/borderline.ts', Array(500).fill('const x = 1;').join('\n'));
    const report = detectLegacy(root, 'src');
    expect(report.findings).toEqual([]);
    expect(report.smells).toBe('low');
  });

  it('when a finding line is very long, should truncate its excerpt to 120 characters', () => {
    // given: a todo comment whose trimmed line exceeds the excerpt cap
    // when: detectLegacy scans src
    // then: the excerpt is capped at 120 characters
    const root = makeRoot();
    const line = `// TODO ${'a'.repeat(130)}`;
    writeSource(root, 'src/long.ts', line);
    const report = detectLegacy(root, 'src');
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.excerpt).toHaveLength(120);
    expect(report.findings[0]?.excerpt.startsWith('// TODO')).toBe(true);
  });

  it('when more than 50 findings are found, should grade the project as high smell', () => {
    // given: a source file with 51 todo comments
    // when: detectLegacy scans src
    // then: the total crosses the high threshold
    const root = makeRoot();
    writeSource(root, 'src/many.ts', Array(51).fill('// TODO item').join('\n'));
    const report = detectLegacy(root, 'src');
    expect(report.summary.todo).toBe(51);
    expect(report.smells).toBe('high');
  });
});

describe('(integration) detectLegacy filesystem walking', () => {
  it('when directories contain ignored names and non-source files, should scan only source files', () => {
    // given: source files at top level and nested, plus ignored dirs and extensions
    // when: detectLegacy scans src
    // then: only the four top-level extensions plus the nested source file are scanned
    const root = makeRoot();
    writeSource(root, 'src/keep.ts', '// TODO keep-ts');
    writeSource(root, 'src/keep.js', '// TODO keep-js');
    writeSource(root, 'src/keep.tsx', '// TODO keep-tsx');
    writeSource(root, 'src/keep.jsx', '// TODO keep-jsx');
    writeSource(root, 'src/nested/deep/also.ts', "console.log('nested');");
    writeSource(root, 'src/skip.json', '// TODO skip-json');
    writeSource(root, 'src/skip.md', '// TODO skip-md');
    writeSource(root, 'src/node_modules/pkg/index.ts', '// TODO nm');
    writeSource(root, 'src/dist/bundle.js', '// TODO dist');
    writeSource(root, 'src/.hidden/secret.ts', '// TODO hidden');
    writeSource(root, 'src/.dotfile.ts', '// TODO dotfile');
    const report = detectLegacy(root, 'src');
    expect(report.scannedFiles).toBe(5);
    const scannedNames = report.findings.map((f) => f.file).sort();
    expect(scannedNames).toEqual(
      [
        join(root, 'src/keep.ts'),
        join(root, 'src/keep.js'),
        join(root, 'src/keep.tsx'),
        join(root, 'src/keep.jsx'),
        join(root, 'src/nested/deep/also.ts')
      ].sort()
    );
    expect(report.findings.some((f) => f.kind === 'console-log')).toBe(true);
  });

  it('when a directory sits at depth 9, should stop descending past the depth limit', () => {
    // given: a source file at depth 8 and another under a depth-9 directory
    // when: detectLegacy scans src
    // then: only the depth-8 file is scanned
    const root = makeRoot();
    const segments = Array.from({ length: 8 }, (_value, index) => `d${index + 1}`);
    writeSource(root, join('src', ...segments, 'keep.ts'), '// TODO at depth eight');
    writeSource(root, join('src', ...segments, 'd9', 'skip.ts'), '// TODO at depth nine');
    const report = detectLegacy(root, 'src');
    expect(report.scannedFiles).toBe(1);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.excerpt).toBe('// TODO at depth eight');
  });

  it('when the scan root is a file rather than a directory, should return an empty report', () => {
    // given: a file path passed as the scan directory
    // when: detectLegacy tries to walk that path
    // then: the readdir failure is swallowed as an empty low-smell report
    const root = makeRoot();
    writeSource(root, 'not-a-dir.ts', '// TODO still not a directory');
    const report = detectLegacy(root, 'not-a-dir.ts');
    expect(report.scannedFiles).toBe(0);
    expect(report.findings).toEqual([]);
    expect(report.smells).toBe('low');
  });

  it('when an empty source directory is scanned, should report zero files without findings', () => {
    // given: an existing but empty src directory
    // when: detectLegacy scans src
    // then: the directory exists so zero files are scanned cleanly
    const root = makeRoot();
    mkdirSync(join(root, 'src'), { recursive: true });
    const report = detectLegacy(root, 'src');
    expect(report.scannedFiles).toBe(0);
    expect(report.findings).toEqual([]);
    expect(report.smells).toBe('low');
  });
});

describe('(render) detectLegacy report shape', () => {
  it('when a todo comment contains both fixme and hack words, should count it as fixme only', () => {
    // given: a comment matching both FIXME and HACK keywords
    // when: detectLegacy scans src
    // then: fixme takes precedence and hack is not incremented
    const root = makeRoot();
    writeSource(root, 'src/combo.ts', '// FIXME HACK both words');
    const report = detectLegacy(root, 'src');
    expect(report.summary.fixme).toBe(1);
    expect(report.summary.hack).toBe(0);
    expect(report.summary.todo).toBe(0);
    expect(report.findings[0]?.kind).toBe('todo');
  });
});
