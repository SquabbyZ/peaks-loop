// tests/unit/services/standards/plain-language-judgment-check.test.ts
//
// Branch-focused behavior coverage for the plain-language judgment check:
// the gloss exception (parenthetical ideas and lead-ins), option tables, list
// labels and their introducing paragraph, self-check questions, AskUserQuestion
// fences, backticked paths, excerpt truncation, rendering and baseline keys.
//
// Dimensions covered: behavior, render (finding strings), a11y (finding line).
// Omitted:
//   - integration: pure text analysis; no fs/process edge

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  checkPlainLanguageAtJudgment,
  findPlainLanguageFindings,
  formatPlainLanguageFinding,
  PLAIN_LANGUAGE_FINDING_PREFIX,
  plainLanguageFindingKey,
  type PlainLanguageFinding
} from '../../../../src/services/standards/plain-language-judgment-check.js';

declareDimensions(
  'tests/unit/services/standards/plain-language-judgment-check.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure text analysis over in-memory markdown; no filesystem or process edge'
    }
  ]
);

function terms(text: string): string[] {
  return findPlainLanguageFindings(text).map((finding) => finding.term);
}

describe('behavior — gloss exceptions around a term', () => {
  it('when a parenthetical names the plain phrase or carries CJK, should report nothing', () => {
    // given: questions glossing slice with the canonical phrase and with other CJK text
    // when: each document is checked
    // then: both parentheticals are treated as explanations
    expect(terms('Question: which slice (这一小步) soon?')).toEqual([]);
    expect(terms('Question: which slice (中文说明) soon?')).toEqual([]);
    expect(terms('Question: which slice（中文）soon?')).toEqual([]);
  });

  it('when a parenthetical has several English words, should treat it as an explanation', () => {
    // given: a question with a multi-word English parenthetical after slice
    // when: the document is checked
    // then: no finding is produced
    expect(terms('Question: which slice (small piece) soon?')).toEqual([]);
  });

  it('when a parenthetical is a single word or unclosed, should still report the term', () => {
    // given: three questions whose parentheticals do not explain the term
    // when: each is checked
    // then: every form is reported
    expect(terms('Question: which slice (Recommended) soon?')).toEqual(['slice']);
    expect(terms('Question: which slice () soon?')).toEqual(['slice']);
    expect(terms('Question: which slice (unclosed soon?')).toEqual(['slice']);
  });

  it('when punctuation sits between the term and its parenthetical, should still recognise the gloss', () => {
    // given: a question glossing slice after a colon and a backtick
    // when: the document is checked
    // then: the parenthetical explanation suppresses the finding
    expect(terms('Question: which slice： (这一小步) soon?')).toEqual([]);
    expect(terms('Question: which slice` (这一小步) soon?')).toEqual([]);
  });

  it('when each recognised lead-in explains the term, should report nothing', () => {
    // given: one question per canonical gloss lead-in, including one uppercase English lead-in
    // when: each is checked
    // then: every lead-in counts as a gloss
    const leads = ['即', '也就是', '意思是', 'means', 'MEANS', '用大白话说', '简单说'];
    for (const lead of leads) {
      expect(terms(`Question: which slice ${lead} small piece?`)).toEqual([]);
    }
  });

  it('when no gloss follows the term, should report the term', () => {
    // given: a bare term in a question with no explanatory parenthetical or lead-in
    // when: the document is checked
    // then: one finding is produced
    expect(terms('Question: which slice soon?')).toEqual(['slice']);
  });
});

describe('behavior — option tables', () => {
  it('when the table header says Option, Choice or 选项, should read the label column', () => {
    // given: three option tables with different recognised headers
    // when: each is checked
    // then: each data row label yields an option-label finding
    expect(terms('| Option | Notes |\n|---|---|\n| Keep gate | ok |')).toEqual(['gate']);
    expect(terms('| Choice | Notes |\n|---|---|\n| Open slice | ok |')).toEqual(['slice']);
    expect(terms('| 选项 | 说明 |\n|---|---|\n| Keep manifest | ok |')).toEqual(['manifest']);
  });

  it('when the table header is not an option header, should ignore the rows', () => {
    // given: a table whose header is Name rather than Option
    // when: the table is checked
    // then: the row labels are not judgment strings
    expect(terms('| Name | Notes |\n|---|---|\n| Keep gate | ok |')).toEqual([]);
  });

  it('when the option header itself is inspected, should not treat it as a label', () => {
    // given: a single option header row at the top of the document
    // when: the document is checked
    // then: the header row has no preceding table row and yields nothing
    expect(terms('| Option | Description |')).toEqual([]);
  });
});

describe('behavior — list labels and introducing paragraphs', () => {
  it('when a list follows an AskUserQuestion or 选项 intro ending in a colon, should label the items', () => {
    // given: two option lists introduced by AskUserQuestion and 选项 with trailing colons
    // when: each list is checked
    // then: list items become option-label findings, even when they end with a question mark
    const ask = findPlainLanguageFindings('AskUserQuestion:\n- Which gate should we pass?');
    const chinese = findPlainLanguageFindings('Pick 选项:\n- Open the slice');
    expect(ask.map((f) => [f.term, f.moment])).toEqual([['gate', 'option-label']]);
    expect(chinese.map((f) => [f.term, f.moment])).toEqual([['slice', 'option-label']]);
  });

  it('when the intro lacks a trailing colon or the option keyword, should not label items', () => {
    // given: one intro with AskUserQuestion but no colon and one intro with a colon but no option keyword
    // when: the lists are checked
    // then: neither list item is read as an option label
    expect(terms('Use AskUserQuestion to ask\n- Keep the gate')).toEqual([]);
    expect(terms('Here are the labels:\n- Keep the gate')).toEqual([]);
  });

  it('when sibling items, continuation lines and blank lines separate the intro, should still find it', () => {
    // given: an AskUserQuestion intro followed by a blank, a continuation and two list items
    // when: the document is checked
    // then: both items are labelled using the intro found above the skipped lines
    const findings = findPlainLanguageFindings(
      ['AskUserQuestion:', '', '  continuation text', '- Keep the gate', '- Open a slice'].join(
        '\n'
      )
    );

    expect(findings.map((f) => [f.term, f.moment])).toEqual([
      ['gate', 'option-label'],
      ['slice', 'option-label']
    ]);
  });

  it('when the intro paragraph is longer than the lookback window, should stop before reaching it', () => {
    // given: an AskUserQuestion intro followed by twelve prose lines before the list item
    // when: the document is checked
    // then: the intro falls outside the lookback window and the item is not labelled
    const filler = Array.from({ length: 12 }, (_, i) => `prose line ${i}`).join('\n');
    expect(terms(`AskUserQuestion:\n${filler}\n- Keep the gate`)).toEqual([]);
  });

  it('when a heading or table row bounds the paragraph, should stop the intro search there', () => {
    // given: one list under a heading-then-intro and one list separated from intro by a table row
    // when: each document is checked
    // then: the heading-bounded intro still labels its item, while the table-bounded one does not
    expect(terms('## Notes\nAskUserQuestion:\n- Keep the gate')).toEqual(['gate']);
    expect(terms('AskUserQuestion:\n| col |\n- Keep the gate')).toEqual([]);
  });

  it('when an ordinary prose line carries a term, should not treat it as a judgment string', () => {
    // given: a prose sentence using the term gate without a question mark or option shape
    // when: the document is checked
    // then: prose is never inspected
    expect(terms('The gate stays open every day.')).toEqual([]);
  });
});

describe('behavior — fields, questions and self-check lines', () => {
  it('when question, label or header fields appear, should judge each value as a question', () => {
    // given: three field lines covering question, label and header with varied casing and leading marks
    // when: the document is checked
    // then: all three values are findings with the question moment
    const findings = findPlainLanguageFindings(
      ['- question: which gate?', '  label: Pick slice', '  HEADER: Choose route'].join('\n')
    );

    expect(findings.map((f) => [f.term, f.moment])).toEqual([
      ['gate', 'question'],
      ['slice', 'question'],
      ['route', 'question']
    ]);
  });

  it('when a description field carries a term, should skip it before question or label checks', () => {
    // given: description lines outside and inside an AskUserQuestion intro list
    // when: the document is checked
    // then: description fields are never judged
    expect(terms('description: the gate stays open')).toEqual([]);
    expect(terms('- description: the gate stays open')).toEqual([]);
  });

  it('when a question ends with a full-width or decorated question mark, should judge it', () => {
    // given: a question ending in a full-width mark, one ending with bold markers and one ending with a paren
    // when: each is checked
    // then: each is recognised as a question
    expect(terms('Question: which gate？')).toEqual(['gate']);
    expect(terms('Question: which gate?**')).toEqual(['gate']);
    expect(terms('Question: which gate?)')).toEqual(['gate']);
  });

  it('when a question follows a heading, list item or blank after Self-check, should still be judged', () => {
    // given: three ways the lookback paragraph is broken before a question
    // when: each document is checked
    // then: the self-check exemption does not leak across the break
    expect(terms('## Self-check\nWhich gate?')).toEqual(['gate']);
    expect(terms('- Self-check\nWhich gate?')).toEqual(['gate']);
    expect(terms('Self-check\n\nWhich gate?')).toEqual(['gate']);
  });

  it('when a question sits in a Self-check paragraph, should omit it', () => {
    // given: plain and bold Self-check paragraphs followed by a question
    // when: each document is checked
    // then: the skill's own self-check question is not judged
    expect(terms('Self-check\nWhich gate?')).toEqual([]);
    expect(terms('**Self-check**\nWhich slice?')).toEqual([]);
  });

  it('when a field line has an empty value, should produce no finding', () => {
    // given: a bare question field with no text after the colon
    // when: the document is checked
    // then: there is nothing to match
    expect(terms('question:')).toEqual([]);
  });
});

describe('behavior — fences and backticked paths', () => {
  it('when a fence is never closed, should skip its body and produce nothing', () => {
    // given: an opening fence with no closing fence and a question inside
    // when: the document is checked
    // then: the body is still inside the fence and skipped
    expect(terms('```text\nQuestion: which gate?')).toEqual([]);
  });

  it('when a document has a plain fence and an AskUserQuestion fence, should read only the ask fence', () => {
    // given: a YAML sample fence followed by an AskUserQuestion fence with a question field
    // when: the document is checked
    // then: only the field inside the AskUserQuestion fence is judged
    const text = [
      '```yaml',
      'question: which slice?',
      '```',
      '```text',
      'AskUserQuestion({',
      '  question: which gate?',
      '})',
      '```'
    ].join('\n');

    expect(terms(text)).toEqual(['gate']);
  });

  it('when a plain question line sits inside an AskUserQuestion fence, should skip it as fenced prose', () => {
    // given: an AskUserQuestion fence containing an unstructured question line
    // when: the document is checked
    // then: only field lines are judged while inside the fence
    expect(terms('```text\nAskUserQuestion({\nWhich gate?\n})\n```')).toEqual([]);
  });

  it('when a term sits inside a backticked path, should blank the path but keep other terms', () => {
    // given: questions with two paths, a path plus a bare term and a backticked non-path word
    // when: each is checked
    // then: paths never yield findings while ordinary terms still do
    expect(terms('Question: compare `src/slice/a.ts` and `src/gate/b.ts`?')).toEqual([]);
    expect(terms('Question: does `src/slice/a.ts` block the gate?')).toEqual(['gate']);
    expect(terms('Question: which `slice`?')).toEqual(['slice']);
  });
});

describe('render — excerpts, moments, formatting and keys', () => {
  it('when a judgment line is long or CRLF-terminated, should trim and cap its excerpt', () => {
    // given: an indented long question and a CRLF-terminated short question
    // when: both are checked
    // then: the long excerpt is trimmed to 100 chars and CRLF lines keep their number
    const long = `   Question: which gate ${'x'.repeat(120)}?`;
    const [finding] = findPlainLanguageFindings(long);
    expect(finding?.excerpt).toHaveLength(100);
    expect(finding?.excerpt.startsWith('Question:')).toBe(true);
    expect(finding?.line).toBe(1);

    const crlf = findPlainLanguageFindings('Question: which gate?\r\nmore');
    expect(crlf.map((f) => f.line)).toEqual([1]);
  });

  it('when one line names several terms, should report them in map order', () => {
    // given: one question containing slice and gate plus a repeated gate
    // when: the document is checked
    // then: each term yields one finding in the canonical map order
    expect(terms('Question: which slice and gate or gate?')).toEqual(['slice', 'gate']);
  });

  it('when findings are formatted through the checker, should append rule-5 lines to the list', () => {
    // given: one question with a finding and a pre-existing findings array entry
    // when: checkPlainLanguageAtJudgment runs
    // then: one formatted line is appended with the prefix, line, term and moment
    const findings: string[] = ['pre-existing'];
    checkPlainLanguageAtJudgment('Question: which gate?', findings);

    expect(findings).toHaveLength(2);
    expect(findings[1]).toBe(
      `${PLAIN_LANGUAGE_FINDING_PREFIX} line 1 gate [question] — Question: which gate?`
    );
  });

  it('when an option-label finding is formatted, should use the option moment label', () => {
    // given: an option-table finding
    // when: it is formatted
    // then: the bracketed moment is option
    const [finding] = findPlainLanguageFindings('| Option |\n|---|\n| Keep gate |');
    expect(finding && formatPlainLanguageFinding(finding)).toContain(
      'gate [option] — | Keep gate |'
    );
  });

  it('when a finding key is derived, should normalise whitespace and ignore the line number', () => {
    // given: two findings with the same excerpt but different whitespace and line numbers
    // when: plainLanguageFindingKey runs
    // then: the keys match and include the sha256 of the normalised excerpt
    const base: PlainLanguageFinding = {
      line: 5,
      term: 'gate',
      moment: 'question',
      excerpt: '  Question:   which gate?\t'
    };
    const moved: PlainLanguageFinding = { ...base, line: 88, excerpt: 'Question: which gate? ' };
    const digest = createHash('sha256').update('Question: which gate?').digest('hex');

    expect(plainLanguageFindingKey('skills/x/SKILL.md', base)).toBe(
      `skills/x/SKILL.md|gate|question|${digest}`
    );
    expect(plainLanguageFindingKey('skills/x/SKILL.md', moved)).toBe(
      plainLanguageFindingKey('skills/x/SKILL.md', base)
    );
  });
});
