// tests/unit/services/prd/project-scan-reader.test.ts
//
// Project-scan and business-knowledge readers: optional-file semantics,
// frontmatter validation, YAML errors, markdown concept-table parsing,
// raw readers and non-ENOENT IO propagation.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  PROJECT_SCAN_RELATIVE,
  readBusinessKnowledge,
  readBusinessKnowledgeRaw,
  readProjectScan,
  readProjectScanRaw
} from '../../../../src/services/prd/project-scan-reader.js';

declareDimensions('tests/unit/services/prd/project-scan-reader.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-project-scan-reader-'));
  roots.push(root);
  return root;
}

function scanPath(root: string): string {
  return join(root, '.peaks', 'project-scan', 'project-scan.md');
}

function knowledgePath(root: string): string {
  return join(root, '.peaks', 'project-scan', 'business-knowledge.md');
}

function writeAt(root: string, path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

const SCAN_FRONTMATTER = [
  'schemaVersion: 1',
  'capturedAt: "2026-12-22T00:00:00.000Z"',
  'techStack:',
  '  language: typescript',
  '  packageManager: pnpm',
  '  runtime: node',
  'libraryVersions:',
  '  typescript: "5.9.0"',
  'architecture: Layered services',
  'karpathySelfCheck:',
  '  simpleFirst: "ok"',
  '  surgicalChanges: "ok"',
  '  goalDriven: "ok"',
  '  thinkBefore: "ok"'
];

function scanDoc(lines: string[] = SCAN_FRONTMATTER, body = '\n# Project Scan\n'): string {
  return `---\n${lines.join('\n')}\n---${body}`;
}

function businessDoc(
  frontmatterLines: string[] = ['schemaVersion: 1'],
  body = '\n# Business Knowledge\n'
): string {
  return `---\n${frontmatterLines.join('\n')}\n---${body}`;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('behavior — optional file semantics', () => {
  it('when the project-scan directory is absent, should return null from both readers and raws', async () => {
    // given: a fresh empty temp project root
    // when: all four readers are invoked
    // then: missing files resolve to null instead of throwing
    const root = tempRoot();
    expect(await readProjectScan(root)).toBeNull();
    expect(await readBusinessKnowledge(root)).toBeNull();
    expect(await readProjectScanRaw(root)).toBeNull();
    expect(await readBusinessKnowledgeRaw(root)).toBeNull();
    expect(PROJECT_SCAN_RELATIVE).toBe(join('.peaks', 'project-scan', 'project-scan.md'));
  });

  it('when both files exist, should return their raw contents unchanged', async () => {
    // given: populated project-scan and business-knowledge files
    // when: the raw readers run
    // then: each returns the exact file text
    const root = tempRoot();
    const scanContent = scanDoc();
    const knowledgeContent = businessDoc();
    writeAt(root, scanPath(root), scanContent);
    writeAt(root, knowledgePath(root), knowledgeContent);

    expect(await readProjectScanRaw(root)).toBe(scanContent);
    expect(await readBusinessKnowledgeRaw(root)).toBe(knowledgeContent);
  });
});

describe('integration — frontmatter parsing', () => {
  it('when a valid project scan is stored, should parse and return its fields', async () => {
    // given: a project-scan file with the canonical frontmatter shape
    // when: readProjectScan runs
    // then: the parsed scan object matches the frontmatter
    const root = tempRoot();
    writeAt(root, scanPath(root), scanDoc());

    expect(await readProjectScan(root)).toEqual({
      schemaVersion: 1,
      capturedAt: '2026-12-22T00:00:00.000Z',
      techStack: { language: 'typescript', packageManager: 'pnpm', runtime: 'node' },
      libraryVersions: { typescript: '5.9.0' },
      architecture: 'Layered services',
      karpathySelfCheck: {
        simpleFirst: 'ok',
        surgicalChanges: 'ok',
        goalDriven: 'ok',
        thinkBefore: 'ok'
      }
    });
  });

  it('when a project scan has no body after the closing marker, should parse with an empty body', async () => {
    // given: a frontmatter-only project-scan document without a trailing newline
    // when: readProjectScan runs
    // then: the document still parses because the body is optional
    const root = tempRoot();
    writeAt(root, scanPath(root), scanDoc(SCAN_FRONTMATTER, ''));
    expect((await readProjectScan(root))?.architecture).toBe('Layered services');
  });

  it('when a business-knowledge file uses CRLF and varied row shapes, should keep only complete rows', async () => {
    // given: a CRLF table with valid rows, short rows and rows with each empty cell
    // when: readBusinessKnowledge parses the markdown table
    // then: only rows with five non-empty cells become concepts
    const root = tempRoot();
    const body = [
      '',
      '# Business Knowledge',
      '| Concept | Definition | Source | Decided | Evidence |',
      '| --- | --- | --- | --- | --- |',
      '| alpha | first | rid-1 | 2026-12-01 | doc-a |',
      '| beta | second | rid-2 | 2026-12-02 | doc-b',
      '| short | row |',
      '|  | empty concept | rid-3 | 2026-12-03 | doc-c |',
      '| con |  | rid-4 | 2026-12-04 | doc-d |',
      '| con | def |  | 2026-12-05 | doc-e |',
      '| con | def | rid-6 |  | doc-f |',
      '| con | def | rid-7 | 2026-12-07 |  |'
    ].join('\r\n');
    writeAt(root, knowledgePath(root), `---\nschemaVersion: 1\n---\n${body}`);

    expect(await readBusinessKnowledge(root)).toEqual({
      schemaVersion: 1,
      concepts: [
        {
          concept: 'alpha',
          definition: 'first',
          sourceRid: 'rid-1',
          decidedAt: '2026-12-01',
          evidence: 'doc-a'
        },
        {
          concept: 'beta',
          definition: 'second',
          sourceRid: 'rid-2',
          decidedAt: '2026-12-02',
          evidence: 'doc-b'
        }
      ]
    });
  });

  it('when the business body has no table or only a header row, should return no concepts', async () => {
    // given: one file with only prose and one with a single pipe-prefixed line
    // when: both are parsed
    // then: each yields an empty concept list
    const proseRoot = tempRoot();
    writeAt(
      proseRoot,
      knowledgePath(proseRoot),
      businessDoc(['schemaVersion: 1'], '\nNo table yet.\n')
    );
    const headerOnlyRoot = tempRoot();
    writeAt(
      headerOnlyRoot,
      knowledgePath(headerOnlyRoot),
      businessDoc(['schemaVersion: 1'], '\n| Concept | Definition |\n')
    );

    expect((await readBusinessKnowledge(proseRoot))?.concepts).toEqual([]);
    expect((await readBusinessKnowledge(headerOnlyRoot))?.concepts).toEqual([]);
  });
});

describe('render — returned document shapes', () => {
  it('when a business-knowledge document has no body, should render schemaVersion 1 with empty concepts', async () => {
    // given: a frontmatter-only business-knowledge document
    // when: readBusinessKnowledge runs
    // then: the result is a BusinessKnowledge with an empty concept list
    const root = tempRoot();
    writeAt(root, knowledgePath(root), '---\nschemaVersion: 1\n---');
    expect(await readBusinessKnowledge(root)).toEqual({ schemaVersion: 1, concepts: [] });
  });
});

describe('a11y — malformed inputs and IO failures', () => {
  it('when frontmatter is missing, should throw a readable error from both readers', async () => {
    // given: project-scan and business-knowledge files with no frontmatter block
    // when: each reader runs
    // then: both reject with the frontmatter-missing message
    const root = tempRoot();
    writeAt(root, scanPath(root), '# No frontmatter\n');
    writeAt(root, knowledgePath(root), '# No frontmatter\n');
    await expect(readProjectScan(root)).rejects.toThrow('frontmatter block missing or malformed');
    await expect(readBusinessKnowledge(root)).rejects.toThrow(
      'frontmatter block missing or malformed'
    );
  });

  it('when frontmatter YAML is malformed, should name the reader in the parse error', async () => {
    // given: both files carrying invalid YAML in their frontmatter
    // when: each reader parses its YAML
    // then: each error is prefixed with its own reader name
    const root = tempRoot();
    writeAt(root, scanPath(root), '---\nschemaVersion: [1\n---\n');
    writeAt(root, knowledgePath(root), '---\nschemaVersion: [1\n---\n');
    await expect(readProjectScan(root)).rejects.toThrow(
      /^project-scan: frontmatter YAML parse failed: /
    );
    await expect(readBusinessKnowledge(root)).rejects.toThrow(
      /^business-knowledge: frontmatter YAML parse failed: /
    );
  });

  it('when project-scan frontmatter has an invalid shape, should reject every malformed variant', async () => {
    // given: variants missing or mistyping each validated field plus empty and array roots
    // when: readProjectScan parses each variant
    // then: each rejects with the shape-validation message
    const variants: string[] = [
      'schemaVersion: 2',
      'schemaVersion: 1',
      'schemaVersion: 1\ncapturedAt: "x"\ntechStack: text\nlibraryVersions: {}\narchitecture: a\nkarpathySelfCheck: {}',
      'schemaVersion: 1\ncapturedAt: "x"\ntechStack: {}\nlibraryVersions: text\narchitecture: a\nkarpathySelfCheck: {}',
      'schemaVersion: 1\ncapturedAt: "x"\ntechStack: {}\nlibraryVersions: {}\narchitecture: 5\nkarpathySelfCheck: {}',
      'schemaVersion: 1\ncapturedAt: "x"\ntechStack: {}\nlibraryVersions: {}\narchitecture: a\nkarpathySelfCheck: text',
      ''
    ];
    for (const frontmatter of variants) {
      const root = tempRoot();
      writeAt(root, scanPath(root), `---\n${frontmatter}\n---\n`);
      await expect(readProjectScan(root)).rejects.toThrow(
        'project-scan: frontmatter shape validation failed'
      );
    }
    const arrayRoot = tempRoot();
    writeAt(arrayRoot, scanPath(arrayRoot), '---\n- one\n---\n');
    await expect(readProjectScan(arrayRoot)).rejects.toThrow(
      'project-scan: frontmatter shape validation failed'
    );
  });

  it('when business-knowledge frontmatter has an invalid shape, should reject every malformed variant', async () => {
    // given: frontmatter with a wrong schema version, an empty body and an array root
    // when: readBusinessKnowledge parses each variant
    // then: each rejects with the business-knowledge shape message
    for (const frontmatter of ['schemaVersion: 2', '', '- one']) {
      const root = tempRoot();
      writeAt(root, knowledgePath(root), `---\n${frontmatter}\n---\n`);
      await expect(readBusinessKnowledge(root)).rejects.toThrow(
        'business-knowledge: frontmatter shape validation failed'
      );
    }
  });

  it('when a scan path is a directory, should propagate the non-ENOENT IO error', async () => {
    // given: directories occupying both project-scan file locations
    // when: the readers and raw readers try to read them
    // then: the EISDIR error propagates instead of becoming null
    const root = tempRoot();
    mkdirSync(scanPath(root), { recursive: true });
    mkdirSync(knowledgePath(root), { recursive: true });
    await expect(readProjectScan(root)).rejects.toMatchObject({ code: 'EISDIR' });
    await expect(readProjectScanRaw(root)).rejects.toMatchObject({ code: 'EISDIR' });
    await expect(readBusinessKnowledge(root)).rejects.toMatchObject({ code: 'EISDIR' });
    await expect(readBusinessKnowledgeRaw(root)).rejects.toMatchObject({ code: 'EISDIR' });
  });
});
