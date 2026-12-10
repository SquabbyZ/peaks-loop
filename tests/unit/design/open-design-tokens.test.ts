// tests/unit/design/open-design-tokens.test.ts
//
// The `tokens.css` reader and the `DESIGN.md` extractor: alias resolution, the
// unresolved-expression list, the missing required set and the H1/H2/quote view.
//
// Dimensions covered:
//   - behavior:    resolve, keep-unresolved and missing-required
//   - integration: the shared CSS parser over a real stylesheet string
//   - a11y:        each unresolved token is named in the result
//   - render:      omitted — the reader returns values, not printed output
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { extractDesignMd } from '../../../src/services/design/open-design/design-md.js';
import { readOpenDesignTokens } from '../../../src/services/design/open-design/tokens.js';

declareDimensions(
  'tests/unit/design/open-design-tokens.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the reader returns values; the CLI renders the envelope' }]
);

describe('Scenario: behavior — token resolution', () => {
  it('when a token aliases another, should resolve it to the referenced value', () => {
    // given: --fg-2: var(--fg)
    // when: the tokens are read
    // then: --fg-2 resolves to the --fg value
    const result = readOpenDesignTokens(':root { --fg: #111; --fg-2: var(--fg); }');
    expect(result.tokens['--fg-2']).toBe('#111');
  });

  it('when a token is a color-mix expression, should keep it unresolved and name it', () => {
    // given: --accent-hover: color-mix(in oklab, var(--accent), black 8%)
    // when: the tokens are read
    // then: the expression is named and its raw value is kept
    const result = readOpenDesignTokens(
      ':root { --accent: #2f6feb; --accent-hover: color-mix(in oklab, var(--accent), black 8%); }'
    );
    expect(result.unresolvedExpressions).toContain('--accent-hover');
    expect(result.tokens['--accent-hover']).toContain('color-mix');
  });

  it('when a required token is absent, should report it as missing', () => {
    // given: a :root without --accent
    // when: the tokens are read
    // then: --accent is in missingRequiredTokens
    const result = readOpenDesignTokens(':root { --bg: #ffffff; }');
    expect(result.missingRequiredTokens).toContain('--accent');
    expect(result.missingRequiredTokens).not.toContain('--bg');
  });

  it('when a cycle exists, should name both tokens instead of looping', () => {
    // given: --a references --b and --b references --a
    // when: the tokens are read
    // then: both are unresolved
    const result = readOpenDesignTokens(':root { --a: var(--b); --b: var(--a); }');
    expect(result.unresolvedExpressions).toContain('--a');
    expect(result.unresolvedExpressions).toContain('--b');
  });
});

describe('Scenario: integration — the DESIGN.md extractor', () => {
  it('when a document has an H1, H2 headings and a quote, should extract all three', () => {
    // given: a small DESIGN.md
    // when: it is extracted
    // then: the title, the H2 list and the summary are returned
    const markdown = [
      '# Minimal Design',
      '',
      '> A quiet product surface.',
      '',
      '## Visual Theme & Atmosphere',
      '',
      'Body copy.',
      '',
      '## Color Palette & Roles',
      '',
      'More copy.'
    ].join('\n');
    const result = extractDesignMd(markdown);
    expect(result.title).toBe('Minimal Design');
    expect(result.headings).toEqual(['Visual Theme & Atmosphere', 'Color Palette & Roles']);
    expect(result.summary).toBe('A quiet product surface.');
  });

  it('when the document is empty, should return nulls and no headings', () => {
    // given: an empty document
    // when: it is extracted
    // then: every field is empty rather than invented
    const result = extractDesignMd('');
    expect(result.title).toBeNull();
    expect(result.headings).toEqual([]);
    expect(result.summary).toBeNull();
  });
});
