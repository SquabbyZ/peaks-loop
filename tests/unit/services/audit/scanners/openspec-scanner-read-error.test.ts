// tests/unit/services/audit/scanners/openspec-scanner-read-error.test.ts
//
// Covers the scanner's per-file read failure path with a controlled partial
// node:fs mock: an Error throw and a non-Error throw each become a `read
// failed:` warning while surviving files still yield lines, and a non-Error
// readdir throw becomes a `readdir failed:` warning.
//
// Dimensions covered:
//   - behavior:    warning records instead of thrown errors
//   - integration: real temp tree plus a mocked readFileSync failure
//   - render:      exact warning message wording for both error shapes
//
// Omitted:
//   - a11y: no user-facing message or exit code is produced by the scanner

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../../_setup/4dim-template.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const mockedRead = (path: unknown, options?: unknown): unknown => {
    const text = String(path);
    if (text.endsWith('broken.md')) throw new Error('EACCES mocked');
    if (text.endsWith('plain.md')) throw 'plain read failure';
    return actual.readFileSync(path as never, options as never);
  };
  const mockedReaddir = (path: unknown, options?: unknown): unknown => {
    if (String(path).includes('plain-readdir')) throw 'plain dir failure';
    return actual.readdirSync(path as never, options as never);
  };
  return {
    ...actual,
    readFileSync: mockedRead as unknown as typeof actual.readFileSync,
    readdirSync: mockedReaddir as unknown as typeof actual.readdirSync
  };
});

import { scanOpenSpecTree } from '../../../../../src/services/audit/scanners/openspec-scanner.js';

declareDimensions(
  'tests/unit/services/audit/scanners/openspec-scanner-read-error.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the scanner returns structured line and warning records' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('Scenario: integration — per-file read failures become warnings', () => {
  it('when readFileSync throws Error and non-Error values, should warn and keep reading survivors', () => {
    // given: two failing markdown files (Error and string throws) and one readable file
    // when: scanOpenSpecTree walks the tree
    // then: each failure is a read-failed warning and the readable file still yields a line
    const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-read-'));
    roots.push(root);
    const dir = join(root, 'openspec', 'changes');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'broken.md'), 'broken', 'utf8');
    writeFileSync(join(dir, 'plain.md'), 'plain', 'utf8');
    writeFileSync(join(dir, 'good.md'), 'kept', 'utf8');

    const result = scanOpenSpecTree({ projectRoot: root });
    expect(result.lines).toEqual([{ file: 'openspec/changes/good.md', line: 1, text: 'kept' }]);
    const warnings = new Map(result.warnings.map((warning) => [warning.file, warning.message]));
    expect(warnings.get('openspec/changes/broken.md')).toBe('read failed: EACCES mocked');
    expect(warnings.get('openspec/changes/plain.md')).toBe('read failed: plain read failure');
    expect(result.warnings).toHaveLength(2);
  });

  it('when readdirSync throws a non-Error value, should warn with the stringified failure', () => {
    // given: a project root path that makes the mocked readdir throw a string
    // when: scanOpenSpecTree walks the existing openspec/changes directory
    // then: one readdir warning carries the stringified error and there are no lines
    const root = mkdtempSync(join(tmpdir(), 'peaks-plain-readdir-'));
    roots.push(root);
    mkdirSync(join(root, 'openspec', 'changes'), { recursive: true });
    const result = scanOpenSpecTree({ projectRoot: root });
    expect(result.lines).toEqual([]);
    expect(result.warnings).toEqual([
      { file: 'openspec/changes', message: 'readdir failed: plain dir failure' }
    ]);
  });
});
