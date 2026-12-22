// tests/unit/services/design/audit-finding.test.ts
//
// Source span primitives shared by the design-audit detectors: line mapping,
// class/style span extraction, utility normalization, declaration parsing and
// value splitting.
//
// Dimensions: behavior, integration, render. Omitted: a11y — these pure
// source-analysis helpers emit no user-facing text, exit codes or messages.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  NO_JUDGEMENT,
  classTokens,
  classValueSpans,
  declarationMatches,
  declarationRegions,
  inlineStyleSpans,
  lineAt,
  lineStarts,
  splitDeclarationValue,
  utilityBody,
  type SourceSpan
} from '../../../../src/services/design/audit/audit-finding.js';

declareDimensions(
  'tests/unit/services/design/audit-finding.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'pure source-analysis helpers with no user-facing text, exit code or message'
    }
  ]
);

describe('(behavior) line mapping', () => {
  it('when a source has newlines, should map every boundary index to its 1-based line', () => {
    // given: a three-line source with precomputed starts
    // when: lineAt is asked for every line start and the final character
    // then: each index maps to the line that contains it
    const starts = lineStarts('a\nbb\nccc');
    expect(starts).toEqual([0, 2, 5]);
    expect(lineAt(starts, 0)).toBe(1);
    expect(lineAt(starts, 1)).toBe(1);
    expect(lineAt(starts, 2)).toBe(2);
    expect(lineAt(starts, 4)).toBe(2);
    expect(lineAt(starts, 5)).toBe(3);
    expect(lineAt(starts, 99)).toBe(3);
  });

  it('when a source has no newline, should return a single line start and line one', () => {
    // given: a source without any newline character
    // when: the starts are built and lineAt is asked for index zero
    // then: there is one start at zero and the index maps to line one
    const starts = lineStarts('single line');
    expect(starts).toEqual([0]);
    expect(lineAt(starts, 0)).toBe(1);
    expect(NO_JUDGEMENT).toEqual({ measured: 0, onContract: 0 });
  });

  it('when line starts has a gap, should treat the missing entry as zero', () => {
    // given: a sparse starts array whose middle entry is missing
    // when: lineAt searches across the gap
    // then: the hole reads as zero and the index maps past it without throwing
    const starts: number[] = [0];
    starts[2] = 10;
    expect(lineAt(starts, 1)).toBe(2);
  });
});

describe('(behavior) class and inline-style span extraction', () => {
  it('when a view has quoted, braced and helper class values, should extract each span', () => {
    // given: markup mixing className strings, braced strings and helper calls
    // when: classValueSpans scans the view
    // then: every supported class value produces one inner-text span
    const view = [
      `<div className="p-4 m-2" />`,
      `<div className={'gap-2'} />`,
      `<div className={cn('p-4', 'm-2')} />`,
      `const x = clsx('a'); const y = cva("b"); const z = twMerge(\`c\`);`,
      `<div className={maybeValue} />`
    ].join('\n');
    const spans = classValueSpans(view);
    expect(spans.map((span) => span.text)).toEqual([
      'p-4 m-2',
      "'gap-2'",
      "cn('p-4', 'm-2')",
      'maybeValue',
      "'a'",
      '"b"',
      '`c`'
    ]);
    const first = spans[0];
    expect(view.slice(first?.start ?? 0, (first?.start ?? 0) + (first?.text.length ?? 0))).toBe(
      'p-4 m-2'
    );
  });

  it('when a class string or helper call is unclosed, should span to the end of the view', () => {
    // given: an unclosed quote, an unclosed brace and an unclosed helper paren
    // when: each is scanned separately
    // then: each span runs from its start to the end of the view
    expect(classValueSpans('<div className="p-4')).toEqual([{ text: 'p-4', start: 16 }]);
    expect(classValueSpans('<div className={p-4')).toEqual([{ text: 'p-4', start: 16 }]);
    expect(classValueSpans("cn('p-4'")).toEqual([{ text: "'p-4'", start: 3 }]);
  });

  it('when a className attribute has no quoted or braced value, should produce no span', () => {
    // given: a className ending at the text end and one bearing a bare word
    // when: classValueSpans scans each view
    // then: both are skipped without error
    expect(classValueSpans('className=')).toEqual([]);
    expect(classValueSpans('<div className=plain />')).toEqual([]);
  });

  it('when a className helper is nested inside a className attribute, should skip the duplicate helper span', () => {
    // given: a className attribute whose braced value calls cn()
    // when: classValueSpans scans the view
    // then: only the outer className span is returned
    const spans = classValueSpans(`<div className={cn('p-4')} />`);
    expect(spans).toHaveLength(1);
    expect(spans[0]?.text).toBe("cn('p-4')");
  });

  it('when inline style objects are present, should extract nested braced bodies only', () => {
    // given: two style objects, one with nested braces, plus an unrelated config object
    // when: inlineStyleSpans scans the view
    // then: only the style object bodies are returned with inner text
    const view = `
      const cfg = { padding: 12 };
      <div style={{ padding: 12, margin: nested({ a: 1 }) }} />
      <span style={{ gap: 4 }} />
    `;
    const spans = inlineStyleSpans(view);
    expect(spans).toHaveLength(2);
    expect(spans[0]?.text).toContain('padding: 12');
    expect(spans[0]?.text).toContain('margin: nested({ a: 1 })');
    expect(spans[1]?.text).toBe(' gap: 4 ');
  });

  it('when an inline style object is unclosed, should span to the end of the view', () => {
    // given: an unclosed style object
    // when: inlineStyleSpans scans the view
    // then: the span text covers the remaining source
    const spans = inlineStyleSpans('<div style={{ padding: 12');
    expect(spans).toEqual([{ text: ' padding: 12', start: 13 }]);
  });

  it('when declarations are read from CSS versus markup, should choose the region by extension', () => {
    // given: a stylesheet, an SCSS file, an upper-case CSS file and a TSX markup file
    // when: declarationRegions classifies each view
    // then: stylesheets read the whole file while markup reads inline styles only
    const view = '<div style={{ padding: 4 }} />';
    expect(declarationRegions('theme.css', view)).toEqual([{ text: view, start: 0 }]);
    expect(declarationRegions('theme.scss', view)).toEqual([{ text: view, start: 0 }]);
    expect(declarationRegions('THEME.CSS', view)).toEqual([{ text: view, start: 0 }]);
    expect(declarationRegions('Page.TSX', view)).toEqual([{ text: ' padding: 4 ', start: 13 }]);
  });
});

describe('(behavior) class tokens and utility bodies', () => {
  it('when a class span quotes and separates tokens, should trim them and keep absolute offsets', () => {
    // given: a span containing quoted utilities, a comma and a dangling quote
    // when: classTokens tokenizes it
    // then: quotes and separators are trimmed while positions stay absolute
    const tokens = classTokens({ text: `'p-4 m-2' , '`, start: 10 });
    expect(tokens).toEqual([
      { token: 'p-4', start: 10 },
      { token: 'm-2', start: 15 }
    ]);
  });

  it('when tokens carry importance or variants, should strip them while preserving bracket colons', () => {
    // given: tokens with importance, stacked variants, arbitrary values and a stray bracket
    // when: utilityBody normalizes each token
    // then: variants are removed and arbitrary-value colons survive
    expect(utilityBody('!p-4')).toBe('p-4');
    expect(utilityBody('md:dark:p-4')).toBe('p-4');
    expect(utilityBody('text-[length:13px]')).toBe('text-[length:13px]');
    expect(utilityBody('hover:text-[length:13px]')).toBe('text-[length:13px]');
    expect(utilityBody('a]:b')).toBe('b');
    expect(utilityBody('plain')).toBe('plain');
  });
});

describe('(behavior) declaration matching and value splitting', () => {
  it('when a region declares quoted and bare values, should extract property, trimmed value and start', () => {
    // given: a region with a quoted gap value and a bare multi-value margin
    // when: declarationMatches scans for padding, gap and margin
    // then: each value is trimmed and its absolute start points at the value text
    const text = 'padding: 12px;\ngap: "8px";\nmargin: 4px 8px;\n';
    const matches = declarationMatches({ text, start: 100 }, 'padding|gap|margin');
    expect(matches.map((m) => [m.property, m.value])).toEqual([
      ['padding', '12px'],
      ['gap', '8px'],
      ['margin', '4px 8px']
    ]);
    const firstOffset = (matches[0]?.start ?? 0) - 100;
    expect(text.slice(firstOffset, firstOffset + 4)).toBe('12px');
    expect(matches[1]?.start).toBe(100 + text.indexOf('8px'));
    expect(matches[2]?.start).toBe(100 + text.indexOf('4px'));
  });

  it('when a name only ends in a property, should ignore custom properties and Sass variables', () => {
    // given: a region declaring --padding, $gap and border-padding
    // when: declarationMatches scans for padding, gap and margin
    // then: none of the lookalike names is read as a declaration
    const text = '--padding: 99px;\n$gap: 3px;\nborder-padding: 2px;\n';
    expect(declarationMatches({ text, start: 0 }, 'padding|gap|margin')).toEqual([]);
  });

  it('when a region yields a match without groups or index, should fall back to empty values and zero offset', () => {
    // given: a malformed region whose matchAll yields a bare match array
    // when: declarationMatches reads the match
    // then: property and value default to empty and start uses the region start
    const match = ['padding: x'];
    const region = {
      start: 10,
      text: { matchAll: () => [match] }
    } as unknown as SourceSpan;
    expect(declarationMatches(region, 'padding')).toEqual([{ property: '', value: '', start: 18 }]);
  });

  it('when splitting declaration values, should keep functions whole and drop blanks', () => {
    // given: a calc expression, a spaced pair and a whitespace-only value
    // when: splitDeclarationValue splits each
    // then: calc stays one value, the pair splits and blanks vanish
    expect(splitDeclarationValue('calc(var(--spacing) * 2)')).toEqual(['calc(var(--spacing) * 2)']);
    expect(splitDeclarationValue('  4px  8px  ')).toEqual(['4px', '8px']);
    expect(splitDeclarationValue('   ')).toEqual([]);
  });
});

describe('(render) span and match shapes', () => {
  it('when a span is extracted, should expose only text and numeric start', () => {
    // given: markup with one class attribute
    // when: the span and token views are rendered
    // then: keys are exactly text/start and token/start
    const [span] = classValueSpans('<div className="p-4 m-2" />');
    expect(Object.keys(span ?? {}).sort()).toEqual(['start', 'text']);
    expect(span).toEqual({ text: 'p-4 m-2', start: 16 });
    const tokens = classTokens(span ?? { text: '', start: 0 });
    expect(Object.keys(tokens[0] ?? {}).sort()).toEqual(['start', 'token']);
  });

  it('when a declaration matches, should expose property, value and start keys', () => {
    // given: a CSS-looking single declaration
    // when: declarationMatches parses it
    // then: the result carries exactly the three documented fields
    const matches = declarationMatches({ text: 'padding: 4px;', start: 0 }, 'padding');
    expect(matches).toHaveLength(1);
    expect(Object.keys(matches[0] ?? {}).sort()).toEqual(['property', 'start', 'value']);
    expect(matches[0]).toEqual({ property: 'padding', value: '4px', start: 9 });
  });
});

describe('(integration) multi-line source views', () => {
  it('when a source spans several lines, should keep line and declaration offsets aligned', () => {
    // given: a multi-line TSX view with an inline style on the third line
    // when: lines and declarations are located through the shared helpers
    // then: the line number and value offsets agree with the raw string
    const view = ['const x = 1;', 'const y = 2;', '<div style={{ padding: 24 }} />'].join('\n');
    const starts = lineStarts(view);
    const regions = declarationRegions('page.tsx', view);
    const matches = declarationMatches(regions[0] ?? { text: '', start: 0 }, 'padding');
    const match = matches[0];
    expect(lineAt(starts, match?.start ?? 0)).toBe(3);
    expect(view.slice((match?.start ?? 0) - 0, (match?.start ?? 0) + 2)).toBe('24');
  });
});
