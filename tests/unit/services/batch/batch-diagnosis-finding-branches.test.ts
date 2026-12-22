// tests/unit/services/batch/batch-diagnosis-finding-branches.test.ts
//
// Branch-focused coverage for the diagnosis-report parser: Chinese and
// full-width headings, markdown decoration, malformed file tokens,
// unclosed parentheticals, inline fallbacks, repeated sections and the
// "no heading at all" answer.
//
// Dimensions covered:
//   - behavior: parsing rules for every heading and section branch
//   - a11y:     the null answer for a report that is not in the expected shape
// Omitted:
//   - render:     the parser returns data; the summary renders it elsewhere
//   - integration: the module is pure and performs no I/O

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  collapse,
  parseBatchDiagnosisFinding
} from '../../../../src/services/batch/batch-diagnosis-finding.js';

declareDimensions(
  'tests/unit/services/batch/batch-diagnosis-finding-branches.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the parser returns data; rendering is owned by the summary module' },
    { dim: 'integration', reason: 'the module is pure and performs no filesystem or process I/O' }
  ]
);

describe('Scenario: behavior — localized headings, parentheticals and separators', () => {
  it('when headings use Chinese labels and full-width punctuation, should parse every section', () => {
    // given: a report using Chinese labels, full-width parentheticals and inline answers
    // when: the report is parsed
    // then: the root cause, file set and sketch are read from the matching sections
    const report = [
      '## 根因（原因）：配置读取失败',
      '## 预计文件集（文件清单）',
      '- `src/a.ts`',
      'src/b.ts, src/c.ts.',
      '## 风险面（风险）',
      '2',
      '## 修复草图（草图）：把读取改为缓存'
    ].join('\n');
    const finding = parseBatchDiagnosisFinding(report);

    expect(finding).toEqual({
      rootCause: '配置读取失败',
      files: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
      sketch: '把读取改为缓存'
    });
  });

  it('when labels use ASCII or Chinese separators, should read the inline answer', () => {
    // given: reports whose labels are followed by ASCII colon, Chinese colon and dash separators
    // when: both separator spellings are parsed
    // then: each inline answer becomes the section value
    for (const line of [
      'Root cause: inline colon cause',
      'Root cause：inline fullwidth cause',
      'Root cause — inline dash cause'
    ]) {
      const finding = parseBatchDiagnosisFinding(line);
      expect(finding?.rootCause).toMatch(/^inline /);
      expect(finding?.files).toEqual([]);
      expect(finding?.sketch).toBe('');
    }
  });

  it('when a label is followed by prose without a separator, should not treat the line as a heading', () => {
    // given: a label followed by prose and a bare label with no trailing text
    // when: each report is parsed
    // then: the prose line is not a heading while the bare label is an empty section
    expect(parseBatchDiagnosisFinding('Root cause is somewhere in the session code')).toBeNull();
    expect(parseBatchDiagnosisFinding('Root cause')?.rootCause).toBe('');
  });

  it('when a parenthetical is unclosed or mixed-width, should accept only the closed form', () => {
    // given: a report with an unclosed parenthetical, one closed by a half paren and one carrying both widths
    // when: each report is parsed
    // then: the unclosed line is not a heading and the closed lines yield their tails
    expect(parseBatchDiagnosisFinding('Root cause (根因\nOnly prose follows.')).toBeNull();
    expect(parseBatchDiagnosisFinding('Root cause (根因) half tail')?.rootCause).toBe('half tail');
    expect(parseBatchDiagnosisFinding('Root cause （根因) : full tail')?.rootCause).toBe(
      'full tail'
    );
    expect(parseBatchDiagnosisFinding('Root cause (a) (b）: min tail')?.rootCause).toBe(
      '(b）: min tail'
    );
  });

  it('when headings carry markdown decoration, should strip heading marks, numbering, bullets and emphasis', () => {
    // given: headings decorated with heading marks, double emphasis, numbering, bullets and single emphasis
    // when: the report is parsed
    // then: every decorated heading is recognized
    const report = [
      '### __Root cause__',
      'Stale marker.',
      '2) **Expected files**',
      'src/a.ts',
      '* _Fix sketch_',
      'Clear it.'
    ].join('\n');
    const finding = parseBatchDiagnosisFinding(report);

    expect(finding).toEqual({
      rootCause: 'Stale marker.',
      files: ['src/a.ts'],
      sketch: 'Clear it.'
    });
  });

  it('when a section body is empty and the heading has inline text, should fall back to the inline answer', () => {
    // given: a heading with inline text followed by blank lines only
    // when: the report is parsed
    // then: the inline text is used for the empty section body
    const report = ['Root cause: inline cause', '   ', 'Fix sketch: inline sketch', ''].join('\n');
    expect(parseBatchDiagnosisFinding(report)).toEqual({
      rootCause: 'inline cause',
      files: [],
      sketch: 'inline sketch'
    });
  });

  it('when the heading body carries content, should prefer the body over the inline description', () => {
    // given: a prose description after the heading and an answer on the following line
    // when: the report is parsed
    // then: the following line wins over the heading text
    const report = [
      'Root cause: prompt description',
      'Actual body cause.',
      '',
      'Fix sketch:',
      '',
      'Clear it.'
    ].join('\n');
    const finding = parseBatchDiagnosisFinding(report);

    expect(finding?.rootCause).toBe('Actual body cause.');
    expect(finding?.sketch).toBe('Clear it.');
  });

  it('when the same section heading repeats, should keep appending to the same section body', () => {
    // given: two root-cause headings whose second heading has no inline text
    // when: the report is parsed
    // then: both bodies are joined and collapsed into the root cause
    const report = ['Root cause: first inline', 'body one', 'Root cause:', 'body two'].join('\n');
    expect(parseBatchDiagnosisFinding(report)?.rootCause).toBe('body one body two');
  });

  it('when the file section mixes valid paths and non-path tokens, should keep only paths', () => {
    // given: a files section with backticks, bullets, trailing punctuation, prose words, invalid tokens and an empty token
    // when: the report is parsed
    // then: only path-like tokens survive, normalized and sorted
    const report = [
      'Expected files: ignored inline',
      '- `src/a.ts`, src/b.ts.',
      'README',
      '(note)',
      'foo:bar',
      '...',
      'src\\win\\c.ts',
      'CONFIG.JSON',
      ''
    ].join('\n');
    const finding = parseBatchDiagnosisFinding(report);

    expect(finding?.files).toEqual(['CONFIG.JSON', 'src/a.ts', 'src/b.ts', 'src/win/c.ts']);
  });

  it('when collapse receives whitespace, should collapse it to single spaces and trim', () => {
    // given: text with tabs, newlines and surrounding spaces plus an all-whitespace string
    // when: collapse runs on both
    // then: internal whitespace is one space and the edges are trimmed
    expect(collapse('  a \n\t b  ')).toBe('a b');
    expect(collapse('   ')).toBe('');
  });
});

describe('Scenario: behavior — empty sections and heading edge cases', () => {
  it('when a report has only an empty heading, should return empty fields rather than null', () => {
    // given: a report whose single heading has no body and no inline text
    // when: it is parsed
    // then: a finding is returned with empty strings, an empty file set and an empty sketch
    expect(parseBatchDiagnosisFinding('## Root cause')).toEqual({
      rootCause: '',
      files: [],
      sketch: ''
    });
  });

  it('when the heading line is bare whitespace, should not recognize it as a heading', () => {
    // given: a report whose first line is blank space followed by prose
    // when: it is parsed
    // then: the blank line produces no heading and the report reads as null
    expect(parseBatchDiagnosisFinding('   \nplain text only')).toBeNull();
  });

  it('when a sketch section starts with a blank line, should read the first non-empty line', () => {
    // given: a sketch section whose answer sits after an empty line
    // when: it is parsed
    // then: the first non-empty line is collapsed into the sketch
    const report = ['Fix sketch:', '', '', 'Clear  the marker.', 'Second line ignored'].join('\n');
    expect(parseBatchDiagnosisFinding(report)?.sketch).toBe('Clear the marker.');
  });
});

describe('Scenario: a11y — a report in another shape says so', () => {
  it('when a report carries no recognizable heading, should return null instead of guessing', () => {
    // given: free prose that merely mentions the word sketch
    // when: it is parsed
    // then: the parser reports no finding
    expect(
      parseBatchDiagnosisFinding('The fix sketch is still unclear and needs work.')
    ).toBeNull();
  });
});
