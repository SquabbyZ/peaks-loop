// tests/unit/services/prd/project-scan-sediment.test.ts
//
// Direct coverage for the project-scan sediment writer family: markdown table
// helpers, the fresh audit template renderer, the append-only audit inventory
// (create / placeholder replacement / append / idempotency / malformed input)
// and the business-knowledge appender.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { AuditPatternRow } from '../../../../src/services/prd/project-scan-sediment-types.js';
import {
  appendAuditPatternInventory,
  renderFreshAuditPatternBody
} from '../../../../src/services/prd/project-scan-sediment-inventory.js';
import {
  escapeCell,
  formatRow,
  renderBusinessKnowledgeBody
} from '../../../../src/services/prd/project-scan-sediment-markdown.js';
import {
  appendAuditSchemaVariant,
  appendBusinessConcept,
  appendPerfPattern,
  appendSecurityPattern
} from '../../../../src/services/prd/project-scan-sediment.js';
import {
  appendRowAfterTable,
  parseAuditInventoryTable,
  replacePlaceholderRow,
  splitFrontmatterBlock,
  splitTableRow
} from '../../../../src/services/prd/project-scan-sediment-table.js';

declareDimensions('tests/unit/services/prd/project-scan-sediment.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-project-scan-sediment-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function writeProjectFile(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

const ROW: AuditPatternRow = {
  value: 'plain risk',
  sourceRid: 'rid-1',
  source: 'memory/a.md',
  status: 'active'
};

const TABLE_HEADER = [
  '---',
  'schemaVersion: 1',
  'templateKind: security-audit',
  '---',
  '',
  '# Security Audit Template',
  '',
  '## Known baselines inventory',
  '',
  '| # | Risk pattern | First introduced (rid) | Source | Status |',
  '|---|---|---|---|---|',
  '| 1 | (empty) | - | - | - |',
  '',
  '## Notes',
  'footer prose'
].join('\n');

describe('behavior — markdown table primitives', () => {
  it('when frontmatter is well formed, should split markers, yaml and body', () => {
    // given: a complete frontmatter block plus body
    // when: splitFrontmatterBlock runs
    // then: markers and yaml are returned separately from the body
    expect(splitFrontmatterBlock('---\nschemaVersion: 1\n---\nbody line')).toEqual({
      openMarker: '---',
      yaml: 'schemaVersion: 1',
      closeMarker: '---',
      body: 'body line'
    });
  });

  it('when frontmatter is missing or malformed, should throw the named error', () => {
    // given: documents without the opening or closing marker
    // when: splitFrontmatterBlock runs
    // then: both refuse with the sediment message
    for (const content of ['no frontmatter', '---\nonly open no close']) {
      expect(() => splitFrontmatterBlock(content)).toThrow(
        'project-scan sediment: frontmatter block missing or malformed'
      );
    }
  });

  it('when a table row is split, should trim cells and drop outer empties', () => {
    // given: a row with padded cells and no trailing pipe
    // when: splitTableRow runs
    // then: only the trimmed inner cells remain
    expect(splitTableRow('| a | b | c |')).toEqual(['a', 'b', 'c']);
    expect(splitTableRow('| a | b')).toEqual(['a', 'b']);
    expect(splitTableRow('plain')).toEqual(['plain']);
  });

  it('when escapeCell receives pipes and newlines, should make the value table-safe', () => {
    // given: a value containing pipes, CRLF and LF
    // when: escapeCell runs
    // then: pipes are backslash-escaped and newlines become spaces
    expect(escapeCell('a|b\r\nc\nd')).toBe('a\\|b c d');
    expect(escapeCell('plain')).toBe('plain');
  });

  it('when business knowledge is rendered, should include frontmatter and formatted rows', () => {
    // given: one concept with a pipe and newline
    // when: renderBusinessKnowledgeBody runs
    // then: the header, escaped row and consumer commands are present
    const concept = {
      concept: 'a|b',
      definition: 'line1\nline2',
      sourceRid: 'rid-1',
      decidedAt: '2026-12-22',
      evidence: 'ev'
    };
    expect(formatRow(concept)).toBe('| a\\|b | line1 line2 | rid-1 | 2026-12-22 | ev |');
    const body = renderBusinessKnowledgeBody({ schemaVersion: 1, concepts: [concept] });
    expect(body).toContain('schemaVersion: 1');
    expect(body).toContain('# Business Knowledge');
    expect(body).toContain('| a\\|b | line1 line2 | rid-1 | 2026-12-22 | ev |');
    expect(body).toContain('peaks project knowledge --project <repo> --json');
  });
});

describe('integration — audit inventory table reading and rewriting', () => {
  it('when a heading has no complete table, should return null', () => {
    // given: bodies with a missing heading, an empty section and a short table
    // when: parseAuditInventoryTable runs
    // then: each returns null
    expect(parseAuditInventoryTable('## Other\n| a |', 'Known risks inventory')).toBeNull();
    expect(
      parseAuditInventoryTable('## Known risks inventory\n\nprose', 'Known risks inventory')
    ).toBeNull();
    expect(
      parseAuditInventoryTable('## Known risks inventory\n| h |\n| --- |', 'Known risks inventory')
    ).toBeNull();
  });

  it('when a table holds data, placeholder and malformed rows, should classify them', () => {
    // given: a table with a placeholder row, a valid row, a dash placeholder and malformed rows
    // when: parsed
    // then: only valid non-placeholder rows are returned and placeholders are flagged
    const body = [
      '## Known risks inventory',
      '',
      '> intro quote',
      '',
      '| # | Risk | rid | src | status |',
      '| --- | --- | --- | --- | --- |',
      '| 1 | first risk | rid-1 | src | active |',
      '| 2 | short | rid-2 | src |',
      '| 3 |  | rid-3 | src | active |',
      '| 4 | (empty) | - | - | - |',
      '| 5 | — | - | - | - |',
      'after table'
    ].join('\n');
    const parsed = parseAuditInventoryTable(body, 'Known risks inventory');
    expect(parsed).toEqual({
      rows: [{ value: 'first risk', sourceRid: 'rid-1', source: 'src', status: 'active' }],
      hasPlaceholder: true
    });
  });

  it('when replacing a placeholder row, should keep the header and separator and replace only the placeholder', () => {
    // given: a body with a header, separator, placeholder row and footer
    // when: replacePlaceholderRow runs
    // then: the header and separator survive and exactly one new row appears
    const body = [
      '## Known risks inventory',
      '',
      '| # | Risk | rid | src | status |',
      '| --- | --- | --- | --- | --- |',
      '| 1 | (empty) | - | - | - |',
      '',
      'footer'
    ].join('\n');
    const replaced = replacePlaceholderRow(body, 'Known risks inventory', {
      index: 1,
      row: { value: 'new | risk', sourceRid: 'rid-9', source: 's', status: 'active' }
    });
    const lines = replaced.split('\n');
    expect(lines.filter((line) => line.includes('new \\| risk'))).toHaveLength(1);
    expect(replaced).toContain('| # | Risk | rid | src | status |');
    expect(replaced).toContain('| --- | --- | --- | --- | --- |');
    expect(replaced).not.toContain('(empty)');
    expect(replaced).toContain('footer');
  });

  it('when appending a row after a table, should insert after the last table line', () => {
    // given: a body with a table and footer prose
    // when: appendRowAfterTable runs
    // then: the new row lands directly after the last pipe line
    const body = ['## T', '| # | A |', '|---|---|', '| 1 | x |', '', 'footer'].join('\n');
    const appended = appendRowAfterTable(body, {
      index: 2,
      row: { value: 'y', sourceRid: 'rid-2', source: 's', status: 'active' }
    });
    expect(appended.split('\n').slice(0, 5)).toEqual([
      '## T',
      '| # | A |',
      '|---|---|',
      '| 1 | x |',
      '| 2 | y | rid-2 | s | active |'
    ]);
    expect(appended).toContain('footer');
  });

  it('when no table exists in the body, should append a new table tail row', () => {
    // given: a body with no pipe lines and a trailing newline
    // when: appendRowAfterTable runs
    // then: the row is appended as a new line at the end
    const appended = appendRowAfterTable('just prose\n\n', {
      index: 1,
      row: { value: 'v', sourceRid: 'rid-1', source: 's', status: 'active' }
    });
    expect(appended).toBe('just prose\n| 1 | v | rid-1 | s | active |\n');
  });
});

describe('render — fresh audit templates and inventory appends', () => {
  it('when a fresh template is rendered for each kind, should use the kind-specific title and appliesTo', () => {
    // given: the three template kinds
    // when: renderFreshAuditPatternBody runs
    // then: each carries its own title, appliesTo and the escaped first row
    const cases: Array<['security-audit' | 'perf-audit' | 'audit-output-schema', string, string]> =
      [
        ['security-audit', 'Security Audit Template', 'peaks-security-audit skill'],
        ['perf-audit', 'Performance Audit Template', 'peaks-perf-audit skill'],
        ['audit-output-schema', 'Audit Output Schema', 'peaks-security-audit + peaks-perf-audit']
      ];
    for (const [kind, title, appliesTo] of cases) {
      const body = renderFreshAuditPatternBody({
        projectRoot: '/tmp/x',
        relativePath: 'x.md',
        templateKind: kind,
        tableHeading: 'Known risks inventory',
        columnHeader: 'Risk pattern',
        row: { ...ROW, value: 'pattern | one' }
      });
      expect(body).toContain(`templateKind: ${kind}`);
      expect(body).toContain(`appliesTo: ${appliesTo}`);
      expect(body).toContain(`# ${title} (peaks-loop v2.12.0)`);
      expect(body).toContain('| 1 | pattern \\| one | rid-1 | memory/a.md | active |');
    }
  });

  it('when the file is absent, should create it with the fresh template and return created true', async () => {
    // given: an empty temp project
    // when: appendSecurityPattern runs
    // then: the template file is created and the result reports index 1 and one row
    const root = tempProject();
    const result = await appendSecurityPattern({ projectRoot: root, row: ROW });
    expect(result).toEqual({ written: true, created: true, assignedIndex: 1, totalRows: 1 });
    const content = readFileSync(
      join(root, '.peaks', 'project-scan', 'security-template.md'),
      'utf8'
    );
    expect(content).toContain('# Security Audit Template (peaks-loop v2.12.0)');
    expect(content).toContain('| 1 | plain risk | rid-1 | memory/a.md | active |');
  });

  it('when appending to an existing placeholder template, should replace the placeholder once', async () => {
    // given: an existing template carrying a placeholder row
    // when: appendPerfPattern runs
    // then: the placeholder is replaced by exactly one row and later appends use index 2
    const root = tempProject();
    writeProjectFile(root, '.peaks/project-scan/perf-template.md', TABLE_HEADER);
    const first = await appendPerfPattern({ projectRoot: root, row: ROW });
    expect(first).toEqual({ written: true, created: false, assignedIndex: 1, totalRows: 1 });
    const path = join(root, '.peaks', 'project-scan', 'perf-template.md');
    const content = readFileSync(path, 'utf8');
    expect(content.match(/plain risk/g)).toHaveLength(1);
    expect(content).not.toContain('(empty)');
    const second = await appendPerfPattern({
      projectRoot: root,
      row: { ...ROW, value: 'second', sourceRid: 'rid-2' }
    });
    expect(second).toEqual({ written: true, created: false, assignedIndex: 2, totalRows: 2 });
    expect(readFileSync(path, 'utf8')).toContain('| 2 | second | rid-2 | memory/a.md | active |');
    expect(readFileSync(path, 'utf8')).toContain('footer prose');
  });

  it('when the same tuple is appended again, should be a no-op returning the existing index', async () => {
    // given: a project where the row already exists in an appended table
    // when: the same row is appended again
    // then: the result reports written false with the existing row number
    const root = tempProject();
    await appendSecurityPattern({ projectRoot: root, row: ROW });
    const again = await appendSecurityPattern({ projectRoot: root, row: ROW });
    expect(again).toEqual({ written: false, created: false, assignedIndex: 1, totalRows: 1 });
  });

  it('when the existing file lacks the expected heading, should throw instead of corrupting it', async () => {
    // given: an existing template whose body has no matching table heading
    // when: appendAuditSchemaVariant runs
    // then: it refuses with the relative path and heading in the message
    const root = tempProject();
    writeProjectFile(
      root,
      '.peaks/project-scan/audit-output-schema.md',
      '---\nschemaVersion: 1\n---\n\n## Something Else\n'
    );
    await expect(appendAuditSchemaVariant({ projectRoot: root, row: ROW })).rejects.toThrow(
      'missing the "Known schema variants" table; cannot append'
    );
  });

  it('when the existing file has malformed frontmatter, should throw the frontmatter refusal', async () => {
    // given: an existing audit-schema file without a valid frontmatter block
    // when: appendAuditSchemaVariant runs
    // then: splitFrontmatterBlock refuses before any write
    const root = tempProject();
    writeProjectFile(root, '.peaks/project-scan/audit-output-schema.md', 'no frontmatter here');
    await expect(appendAuditSchemaVariant({ projectRoot: root, row: ROW })).rejects.toThrow(
      'project-scan sediment: frontmatter block missing or malformed'
    );
  });

  it('when the inventory append receives a non-ENOENT read error, should propagate it', async () => {
    // given: a path whose parent is a file rather than a directory
    // when: appendAuditPatternInventory runs
    // then: the filesystem error is not swallowed as a missing file
    const root = tempProject();
    writeProjectFile(root, 'blocked', 'i am a file');
    await expect(
      appendAuditPatternInventory({
        projectRoot: root,
        relativePath: join('blocked', 'nested.md'),
        templateKind: 'security-audit',
        tableHeading: 'Known risks inventory',
        columnHeader: 'Risk pattern',
        row: ROW
      })
    ).rejects.toThrow();
  });
});

describe('a11y — business knowledge appender', () => {
  const concept = {
    concept: 'Payment',
    definition: 'Money moves',
    sourceRid: 'rid-1',
    decidedAt: '2026-12-22',
    evidence: 'ev-1'
  };

  it('when no knowledge file exists, should create it with the first concept', async () => {
    // given: an empty temp project
    // when: appendBusinessConcept runs
    // then: the file is created and the result reports created with one concept
    const root = tempProject();
    expect(await appendBusinessConcept({ projectRoot: root, concept })).toEqual({
      written: true,
      created: true,
      totalConcepts: 1
    });
    const content = readFileSync(
      join(root, '.peaks', 'project-scan', 'business-knowledge.md'),
      'utf8'
    );
    expect(content).toContain('| Payment | Money moves | rid-1 | 2026-12-22 | ev-1 |');
  });

  it('when the same concept and source are appended, should skip as a duplicate', async () => {
    // given: a project that already contains the concept
    // when: appendBusinessConcept runs with the same tuple
    // then: nothing is written and totalConcepts is unchanged
    const root = tempProject();
    await appendBusinessConcept({ projectRoot: root, concept });
    expect(await appendBusinessConcept({ projectRoot: root, concept })).toEqual({
      written: false,
      created: false,
      totalConcepts: 1
    });
  });

  it('when a concept is redefined from a new source, should append a second row', async () => {
    // given: a project that already contains the concept from rid-1
    // when: the same concept is appended with rid-2
    // then: a second row is written and totalConcepts grows to two
    const root = tempProject();
    await appendBusinessConcept({ projectRoot: root, concept });
    const result = await appendBusinessConcept({
      projectRoot: root,
      concept: { ...concept, sourceRid: 'rid-2' }
    });
    expect(result).toEqual({ written: true, created: false, totalConcepts: 2 });
    const content = readFileSync(
      join(root, '.peaks', 'project-scan', 'business-knowledge.md'),
      'utf8'
    );
    expect(content).toContain('rid-2');
  });
});
