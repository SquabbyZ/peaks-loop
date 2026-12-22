// tests/unit/services/audit/scanners/openspec-scanner.test.ts
//
// Branch coverage for `scanOpenSpecTree`: missing root, unreadable root
// (readdir failure), recursive walk, LF/CRLF/empty markdown splitting, line
// numbering, non-markdown skipping and forward-slashed relative paths.
//
// Dimensions covered:
//   - behavior:    what lines and warnings the scan returns
//   - integration: real temp directories through node:fs
//   - render:      exact line records and warning paths
//
// Omitted:
//   - a11y: no human-facing message or exit code is produced by the scanner

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';
import { scanOpenSpecTree } from '../../../../../src/services/audit/scanners/openspec-scanner.js';

declareDimensions(
  'tests/unit/services/audit/scanners/openspec-scanner.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the scanner returns structured line and warning records' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-scan-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

describe('Scenario: integration — missing and unreadable openspec roots', () => {
  it('when openspec/changes is absent, should return empty lines and warnings', () => {
    // given: a workspace with no openspec directory
    // when: scanOpenSpecTree runs
    // then: the result has no lines and no warnings
    const root = workspace();
    expect(scanOpenSpecTree({ projectRoot: root })).toEqual({ lines: [], warnings: [] });
  });

  it('when openspec/changes is a file, should warn that readdir failed', () => {
    // given: a file occupying the openspec/changes path
    // when: scanOpenSpecTree runs
    // then: one readdir warning names the directory and no lines are returned
    const root = workspace();
    writeText(root, 'openspec/changes', 'not a directory');
    const result = scanOpenSpecTree({ projectRoot: root });
    expect(result.lines).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.file).toBe('openspec/changes');
    expect(result.warnings[0]?.message).toMatch(/^readdir failed: /);
  });
});

describe('Scenario: behavior — recursive markdown collection', () => {
  it('when markdown files are nested, should emit numbered lines with forward-slashed paths', () => {
    // given: a nested spec with LF lines, a CRLF change file, an empty markdown file and a .txt sibling
    // when: scanOpenSpecTree runs
    // then: every markdown line is emitted with 1-based numbers and only .md files appear
    const root = workspace();
    writeText(root, 'openspec/changes/alpha/spec.md', 'one\ntwo\n');
    writeText(root, 'openspec/changes/beta/nested/change.md', 'a\r\nb');
    writeText(root, 'openspec/changes/empty.md', '');
    writeText(root, 'openspec/changes/alpha/notes.txt', 'ignored');

    const lines = [...scanOpenSpecTree({ projectRoot: root }).lines].sort((left, right) => {
      if (left.file !== right.file) return left.file < right.file ? -1 : 1;
      return left.line - right.line;
    });
    expect(lines).toEqual([
      { file: 'openspec/changes/alpha/spec.md', line: 1, text: 'one' },
      { file: 'openspec/changes/alpha/spec.md', line: 2, text: 'two' },
      { file: 'openspec/changes/alpha/spec.md', line: 3, text: '' },
      { file: 'openspec/changes/beta/nested/change.md', line: 1, text: 'a' },
      { file: 'openspec/changes/beta/nested/change.md', line: 2, text: 'b' },
      { file: 'openspec/changes/empty.md', line: 1, text: '' }
    ]);
  });

  it('when a directory holds only non-markdown files, should produce no lines or warnings', () => {
    // given: an openspec tree with a non-markdown file and an uppercase .MD file
    // when: scanOpenSpecTree runs
    // then: neither file is read as markdown
    const root = workspace();
    writeText(root, 'openspec/changes/only.txt', 'ignored');
    writeText(root, 'openspec/changes/UPPER.MD', 'ignored');
    expect(scanOpenSpecTree({ projectRoot: root })).toEqual({ lines: [], warnings: [] });
  });
});
