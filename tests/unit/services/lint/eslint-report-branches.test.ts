// tests/unit/services/lint/eslint-report-branches.test.ts
//
// Branch coverage for eslint JSON report parsing: empty output, ignored
// entries, malformed entries/messages, field fallbacks and unparseable stdout.
//
// Dimensions covered: render, behavior, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseEslintReport } from '../../../../src/services/lint/eslint-report.js';

declareDimensions('tests/unit/services/lint/eslint-report-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

describe('Scenario: behavior — empty and ignored populations', () => {
  it('when stdout is empty or whitespace, should report empty counts and no findings', () => {
    // given: empty and whitespace-only eslint stdout
    // when: each report is parsed
    // then: no files were examined, skipped or found
    expect(parseEslintReport('')).toEqual({ findings: [], checkedFiles: 0, ignoredFiles: 0 });
    expect(parseEslintReport('  \n\t')).toEqual({
      findings: [],
      checkedFiles: 0,
      ignoredFiles: 0
    });
  });

  it('when eslint skipped an entry with its ignored warning, should count it as ignored only', () => {
    // given: one entry carrying only the "File ignored" warning
    // when: the report is parsed
    // then: it is counted as skipped, not as an examined file or finding
    const stdout = JSON.stringify([
      {
        filePath: 'C:\\tmp\\ignored.mjs',
        messages: [{ message: 'File ignored because of a matching ignore pattern.' }]
      }
    ]);
    expect(parseEslintReport(stdout)).toEqual({
      findings: [],
      checkedFiles: 0,
      ignoredFiles: 1
    });
  });

  it('when stdout is not JSON, should throw so the caller can report execution-failed', () => {
    // given: stdout that is not JSON
    // when: the report is parsed
    // then: JSON.parse throws a SyntaxError
    expect(() => parseEslintReport('{not-json')).toThrow(SyntaxError);
  });
});

describe('Scenario: render — malformed entries and messages fall back safely', () => {
  it('when entries and messages have wrong shapes, should skip or default each field', () => {
    // given: skipped entries, non-array messages and messages with missing or non-string fields
    // when: the report is parsed
    // then: null/non-object entries are skipped and every malformed field takes its fallback
    const stdout = JSON.stringify([
      null,
      42,
      'text',
      [],
      { filePath: '/a.ts' },
      { filePath: 9, messages: 'not-an-array' },
      {
        filePath: '/b.ts',
        messages: [
          null,
          'oops',
          7,
          { filePath: '/c.ts', line: 2, column: 3, ruleId: 'no-var', severity: 2, message: 'bad' },
          { filePath: '', line: 'x', column: null, ruleId: 42, severity: 1, message: 9 },
          { line: 1, column: 1, ruleId: 'x', severity: 0, message: 'missing path' }
        ]
      }
    ]);
    const parsed = parseEslintReport(stdout);
    expect(parsed.checkedFiles).toBe(4);
    expect(parsed.ignoredFiles).toBe(0);
    expect(parsed.findings).toEqual([
      {
        filePath: '/c.ts',
        line: 2,
        column: 3,
        ruleId: 'no-var',
        severity: 'error',
        message: 'bad'
      },
      {
        filePath: '/b.ts',
        line: 0,
        column: 0,
        ruleId: null,
        severity: 'warn',
        message: ''
      },
      {
        filePath: '/b.ts',
        line: 1,
        column: 1,
        ruleId: 'x',
        severity: 'info',
        message: 'missing path'
      }
    ]);
  });
});
