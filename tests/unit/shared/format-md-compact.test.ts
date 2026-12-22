// tests/unit/shared/format-md-compact.test.ts
//
// Direct coverage for the markdown compaction helper and its internal building
// blocks. The module had one indirect line covered before this file. The fence
// regression case also proves that a closing fence returns later lines to normal
// normalization (the pre-fix toggle left the rest of the document protected).
//
// Dimensions covered: behavior, integration, render, a11y (error-free
// normalization of CLI body text is the user-visible surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { formatMdCompact } from '../../../src/shared/format-md-compact.js';
import {
  collapseMultiBlanks,
  computeSetextUnderlines,
  isDecorativeHorizontalRule,
  isFenceCloseLine,
  isFenceOpenLine,
  isTableLine,
  splitFrontmatter
} from '../../../src/shared/format-md-compact-internals.js';

declareDimensions('tests/unit/shared/format-md-compact.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

describe('behavior — whitespace and decoration normalization', () => {
  it('when the input is empty, should return it unchanged', () => {
    // given: an empty markdown body
    // when: formatted
    // then: the same empty string comes back
    expect(formatMdCompact('')).toBe('');
  });

  it('when a body has trailing spaces, blank runs and decorative rules, should compact them', () => {
    // given: plain prose with trailing spaces, extra blanks and `---` separators
    // when: formatted with default options
    // then: trailing spaces go, blank runs collapse to one and rules disappear
    expect(formatMdCompact('a  \n\n\n\nb  ')).toBe('a\n\nb');
    expect(formatMdCompact('a\n\n---\n\nb')).toBe('a\n\nb');
  });

  it('when a body has no frontmatter, should return the normalized body alone', () => {
    // given: a heading and paragraph without frontmatter
    // when: formatted
    // then: no synthetic frontmatter is added
    expect(formatMdCompact('# Title\n\nBody  ')).toBe('# Title\n\nBody');
  });
});

describe('integration — protected zones survive while plain text is normalized', () => {
  it('when a fenced code block appears, should preserve its content and resume after the closing fence', () => {
    // given: a fence containing trailing spaces and a rule, followed by plain text
    // when: formatted
    // then: the fence body is untouched and the text after the closing fence is trimmed
    const input = 'before  \n```\ncode  \n---\n```\nafter  ';
    expect(formatMdCompact(input)).toBe('before\n```\ncode  \n---\n```\nafter');
  });

  it('when a fence uses tilde markers, should preserve that block too', () => {
    // given: a tilde-fenced block with a trailing-space line
    // when: formatted
    // then: the content stays verbatim
    expect(formatMdCompact('~~~  \nkeep  \n~~~\nplain  ')).toBe('~~~  \nkeep  \n~~~\nplain');
  });

  it('when a setext heading is present, should keep its underline but remove blank-separated rules', () => {
    // given: a real setext heading and a decorative rule after a blank line
    // when: formatted
    // then: the first underline survives and the decorative rule is removed
    expect(formatMdCompact('Title\n---\nbody')).toBe('Title\n---\nbody');
    expect(formatMdCompact('Title\n\n---\nbody')).toBe('Title\n\nbody');
    expect(formatMdCompact('# Heading\n---\nbody')).toBe('# Heading\nbody');
  });

  it('when a table appears, should keep row syntax and end the table at the next plain line', () => {
    // given: a GFM table followed by a plain paragraph with trailing spaces
    // when: formatted
    // then: table rows and alignment survive and the paragraph is trimmed
    const input = '| a | b |\n|---|---|\n| 1 | 2 |\n\nplain  ';
    expect(formatMdCompact(input)).toBe('| a | b |\n|---|---|\n| 1 | 2 |\n\nplain');
  });

  it('when option flags are turned off, should skip the matching normalization', () => {
    // given: inputs that each exercise one disabled option
    // when: formatted with that option false
    // then: the corresponding transformation is skipped
    expect(formatMdCompact('```  \ncode  \n\n---\n```  ', { preserveCodeBlocks: false })).toBe(
      '```\ncode\n\n```'
    );
    expect(formatMdCompact('Title\n---\nbody', { preserveSetextHeadings: false })).toBe(
      'Title\nbody'
    );
    expect(formatMdCompact('| a | b |  \nplain  ', { preserveTables: false })).toBe(
      '| a | b |\nplain'
    );
    expect(formatMdCompact('a\n\n\n\nb', { collapseBlankLines: false })).toBe('a\n\n\n\nb');
    expect(formatMdCompact('a  ', { stripTrailingWhitespace: false })).toBe('a  ');
    expect(formatMdCompact('a\n---\nb', { stripDecorativeHorizontalRules: false })).toBe(
      'a\n---\nb'
    );
  });
});

describe('render — frontmatter is carried verbatim and description repeats are stripped', () => {
  it('when frontmatter is present, should keep its raw block and normalize only the body', () => {
    // given: a document with YAML frontmatter and a trailing-space body
    // when: formatted
    // then: the frontmatter text is untouched and the body is compacted
    const input = '---\ndescription: "My Doc"\ntitle: T\n---\n\n# My Doc\n\nBody  \n';
    const out = formatMdCompact(input);
    expect(out.startsWith('---\ndescription: "My Doc"\ntitle: T\n---\n')).toBe(true);
    expect(out).toContain('Body');
  });

  it('when the body repeats the frontmatter description, should drop the repeated heading and paragraph', () => {
    // given: a heading and paragraph whose text equals the frontmatter description
    // when: formatted
    // then: the repeat is removed while the rest of the body survives
    const input = '---\ndescription: My Doc\n---\n# My Doc\n\nMy Doc\n\nBody  \n';
    const out = formatMdCompact(input);
    expect(out).not.toContain('# My Doc');
    expect(out).toContain('Body');
  });

  it('when the paragraph after the heading differs, should keep the non-matching paragraph', () => {
    // given: a heading matching the description and a different paragraph
    // when: formatted
    // then: the heading is dropped but the paragraph stays
    const input = '---\ndescription: My Doc\n---\n# My Doc\n\nDifferent paragraph\n';
    const out = formatMdCompact(input);
    expect(out).not.toContain('# My Doc');
    expect(out).toContain('Different paragraph');
  });

  it('when the heading or paragraph differs, or there is no heading, should leave the body alone', () => {
    // given: descriptions that do not match the first heading or paragraph
    // when: formatted
    // then: the body keeps its heading and text
    expect(formatMdCompact('---\ndescription: Other\n---\n# My Doc\n\nMy Doc\n')).toContain(
      '# My Doc'
    );
    expect(formatMdCompact('---\ndescription: My Doc\n---\nJust a paragraph\n')).toBe(
      '---\ndescription: My Doc\n---\nJust a paragraph\n'
    );
  });

  it('when only the heading matches the description, should remove it and leave an empty body', () => {
    // given: a body consisting only of a heading equal to the description
    // when: formatted
    // then: the heading is gone and the body is empty
    expect(formatMdCompact('---\ndescription: Only Heading\n---\n# Only Heading\n')).toBe(
      '---\ndescription: Only Heading\n---\n'
    );
  });

  it('when description repeat stripping is disabled, should keep the duplicate heading', () => {
    // given: a repeated heading and the option turned off
    // when: formatted
    // then: the heading stays
    const out = formatMdCompact('---\ndescription: My Doc\n---\n# My Doc\n\nBody\n', {
      stripFrontmatterDescriptionRepeat: false
    });
    expect(out).toContain('# My Doc');
  });

  it('when the description is a literal or folded block scalar, should read continuation lines', () => {
    // given: frontmatter whose description uses `|` and a later key stops it
    // when: formatted
    // then: the full joined description is compared and the repeated heading is dropped
    const literal =
      '---\ndescription: |\n  First line\n  Second line\ntitle: x\n---\n# First line Second line\n\nBody\n';
    expect(formatMdCompact(literal)).not.toContain('# First line Second line');
    const folded = '---\ndescription: >\n  Folded text\n---\n# Folded text\n\nBody\n';
    expect(formatMdCompact(folded)).not.toContain('# Folded text');
  });

  it('when frontmatter is missing its closing marker or description, should treat it as body', () => {
    // given: an unterminated frontmatter block and frontmatter without description
    // when: formatted
    // then: the unterminated marker is normalized as body and empty description is ignored
    expect(formatMdCompact('---\na  \n')).toBe('a\n');
    expect(formatMdCompact('---\ntitle: T\n---\n# Heading\n\nPara\n')).toBe(
      '---\ntitle: T\n---\n# Heading\n\nPara\n'
    );
    expect(formatMdCompact('---\ndescription:\n---\n# Heading\n')).toContain('# Heading');
  });
});

describe('a11y — helper building blocks expose predictable primitives', () => {
  it('when frontmatter is split, should report raw, description and body without blank padding', () => {
    // given: CRLF frontmatter with a quoted description
    // when: splitFrontmatter runs
    // then: raw is normalized to LF, description is unquoted and leading blank lines are dropped
    const parsed = splitFrontmatter('---\r\ndescription: "Hello"\r\n---\r\n\r\nBody\r\n');
    expect(parsed.raw).toBe('---\ndescription: "Hello"\n---');
    expect(parsed.description).toBe('Hello');
    expect(parsed.body).toBe('Body\n');
    expect(splitFrontmatter('plain text').raw).toBe('');
  });

  it('when setext underlines and decoration are inspected, should classify only semantic lines', () => {
    // given: a heading, a blank and an ATX heading followed by rules
    // when: the inspectors run
    // then: only the non-blank non-ATX predecessor marks a setext underline
    expect([...computeSetextUnderlines(['Title', '---', '', '---', '# H', '---'])]).toEqual([1]);
    expect(isDecorativeHorizontalRule('---')).toBe(true);
    expect(isDecorativeHorizontalRule('--x')).toBe(false);
    expect(isFenceOpenLine('```js')).toBe(true);
    expect(isFenceOpenLine('~~~')).toBe(true);
    expect(isFenceOpenLine('text')).toBe(false);
    expect(isFenceCloseLine('```', true)).toBe(true);
    expect(isFenceCloseLine('```', false)).toBe(false);
    expect(isTableLine('| a |')).toBe(true);
    expect(isTableLine('|---|')).toBe(true);
    expect(isTableLine('text')).toBe(false);
  });

  it('when blank lines are collapsed, should cap every run at one blank line', () => {
    // given: a list with a three-blank run between text lines
    // when: collapseMultiBlanks runs
    // then: only one blank line remains
    expect(collapseMultiBlanks(['a', '', '', '', 'b', '', ''])).toEqual(['a', '', 'b', '']);
  });
});
