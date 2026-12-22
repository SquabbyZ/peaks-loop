// tests/unit/shared/frontmatter.test.ts
//
// Behavior and error-message coverage for the skill frontmatter parser:
// scalar keys, quote stripping, nested mappings/lists, block scalars, CRLF
// input and the validation errors for malformed documents.
//
// Dimensions covered:
//   - behavior: parsing results for every supported frontmatter shape
//   - a11y:     parse error messages naming the missing/invalid construct
//   - integration: OMITTED — pure string parser with no fs/env boundary
//   - render:      OMITTED — returns a key/value record, no rendered text

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { parseFrontmatter } from '../../../src/shared/frontmatter.js';

declareDimensions(
  'tests/unit/shared/frontmatter.test.ts',
  ['behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'pure parser over an in-memory markdown string; no fs, subprocess or env use'
    },
    {
      dim: 'render',
      reason: 'returns a structured frontmatter record with no user-visible rendering'
    }
  ]
);

describe('behavior — scalar keys and quotes', () => {
  it('when frontmatter has plain scalar fields, should return trimmed key/value pairs', () => {
    // given: a minimal markdown document with name and description scalars
    // when: parseFrontmatter parses it
    // then: the required fields are present with trimmed values
    const parsed = parseFrontmatter(
      '---\nname: my-skill\ndescription:   Does a thing   \n---\nbody text\n'
    );
    expect(parsed).toEqual({ name: 'my-skill', description: 'Does a thing' });
  });

  it('when values are wrapped in single or double quotes, should strip surrounding quotes', () => {
    // given: quoted name and description values, one containing a colon
    // when: parseFrontmatter reads the lines
    // then: the quote characters are removed and inner colons are preserved
    const parsed = parseFrontmatter(
      `---\nname: "quoted-name"\ndescription: 'A value: with colon'\n---\n`
    );
    expect(parsed.name).toBe('quoted-name');
    expect(parsed.description).toBe('A value: with colon');
  });

  it('when the markdown uses CRLF line endings, should parse the same fields', () => {
    // given: a frontmatter block joined with CRLF line endings
    // when: parseFrontmatter splits on the optional carriage return
    // then: the same name and description are returned
    const parsed = parseFrontmatter('---\r\nname: crlf\ndescription: ok\r\n---\r\n');
    expect(parsed).toEqual({ name: 'crlf', description: 'ok' });
  });

  it('when custom keys use dots, dashes or underscores, should keep them as top-level fields', () => {
    // given: a document with metadata-ish keys at the top level
    // when: parseFrontmatter matches the key pattern
    // then: dotted keys are stored verbatim alongside the required fields
    const parsed = parseFrontmatter(
      '---\nname: n\ndescription: d\nx-tag: a\nmeta.version_2: b\n---\n'
    );
    expect(parsed['x-tag']).toBe('a');
    expect(parsed['meta.version_2']).toBe('b');
  });
});

describe('behavior — nested mappings and lists', () => {
  it('when metadata contains scalar children and nested lists, should flatten dotted keys and join lists', () => {
    // given: a nested metadata block with scalars, a list sub-parent, an empty sub-parent and direct lists
    // when: parseFrontmatter flattens nested mappings two levels deep
    // then: dotted keys, comma-joined lists and bare empty keys are produced
    const parsed = parseFrontmatter(
      [
        '---',
        'name: demo-skill',
        'description: "A demo: with colon"',
        'metadata:',
        '  appliesTo: v2.12.0+',
        '  sources:',
        '    - alpha',
        '    - beta',
        '  flags:',
        'tools:',
        '  - read',
        '  - write',
        'empty-map:',
        'empty-sub:',
        '  sources:',
        'version: 1.0.0',
        '---'
      ].join('\n')
    );
    expect(parsed).toEqual({
      name: 'demo-skill',
      description: 'A demo: with colon',
      'metadata.appliesTo': 'v2.12.0+',
      'metadata.sources': 'alpha, beta',
      'metadata.flags': '',
      tools: 'read, write',
      'empty-map': '',
      'empty-sub.sources': '',
      version: '1.0.0'
    });
  });

  it('when nested lines are followed by a blank line, should stop the nested block and keep valid keys', () => {
    // given: a metadata block whose list sub-parent ends at a blank line
    // when: parseFrontmatter flattens the nested section
    // then: the empty sub-parent becomes a bare dotted key and the blank line is skipped
    const parsed = parseFrontmatter(
      ['---', 'name: x', 'description: y', 'metadata:', '  sources:', '', '---'].join('\n')
    );
    expect(parsed).toEqual({
      name: 'x',
      description: 'y',
      'metadata.sources': ''
    });
  });

  it('when blank and whitespace-only lines appear between scalars, should skip them', () => {
    // given: a frontmatter block with an empty line and a spaces-only line between fields
    // when: parseFrontmatter iterates the flattened lines
    // then: only the populated fields are returned
    const parsed = parseFrontmatter(
      '---\nname: spaced\n\ndescription: kept\n   \nversion: 2\n---\n'
    );
    expect(parsed).toEqual({ name: 'spaced', description: 'kept', version: '2' });
  });
});

describe('behavior — block scalars', () => {
  it('when a field uses literal or folded block scalars, should join block lines and strip two-space indent', () => {
    // given: a document with | and > block scalars, including a blank line and a deeper indent
    // when: parseFrontmatter consumes block lines until the next top-level key
    // then: the blocks keep newlines, trim outer whitespace and remove exactly two spaces
    const parsed = parseFrontmatter(
      [
        '---',
        'name: block-skill',
        'description: |',
        '  first line',
        '',
        '  second line',
        '    indented',
        'notes: >',
        '  folded one',
        '  folded two',
        'tail: |',
        '  only line',
        '---'
      ].join('\n')
    );
    expect(parsed.name).toBe('block-skill');
    expect(parsed.description).toBe('first line\n\nsecond line\n  indented');
    expect(parsed.notes).toBe('folded one\nfolded two');
    expect(parsed.tail).toBe('only line');
  });

  it('when a block scalar ends at a following top-level key, should resume parsing that key', () => {
    // given: a block scalar immediately followed by a plain scalar key
    // when: parseFrontmatter breaks out of the block loop
    // then: the following key is captured with its value
    const parsed = parseFrontmatter(
      '---\nname: n\ndescription: |\n  line one\n  line two\nafter: value\n---\n'
    );
    expect(parsed.description).toBe('line one\nline two');
    expect(parsed.after).toBe('value');
  });
});

describe('a11y — validation error messages', () => {
  it('when the opening frontmatter marker is missing, should explain the opening marker error', () => {
    // given: markdown that does not start with a frontmatter delimiter
    // when: parseFrontmatter validates the first line
    // then: it throws the opening-marker error message
    expect(() => parseFrontmatter('name: x\n---\n')).toThrow(
      'Missing YAML frontmatter opening marker'
    );
    expect(() => parseFrontmatter('')).toThrow('Missing YAML frontmatter opening marker');
  });

  it('when the closing frontmatter marker is missing, should explain the closing marker error', () => {
    // given: markdown with an opening marker but no closing marker
    // when: parseFrontmatter searches for the end delimiter
    // then: it throws the closing-marker error message
    expect(() => parseFrontmatter('---\nname: x\ndescription: y\n')).toThrow(
      'Missing YAML frontmatter closing marker'
    );
  });

  it('when a frontmatter line has no key/value shape, should name the invalid line', () => {
    // given: a frontmatter block containing a stray non-key line
    // when: parseFrontmatter matches the key pattern
    // then: the error message quotes the offending line
    expect(() => parseFrontmatter('---\nname: x\ndescription: y\njust some text\n---\n')).toThrow(
      'Invalid frontmatter line: just some text'
    );
    expect(() => parseFrontmatter('---\nname: x\ndescription: y\n- loose item\n---\n')).toThrow(
      'Invalid frontmatter line: - loose item'
    );
  });

  it('when name is absent or empty, should report the missing name field', () => {
    // given: one document without name and one with a quoted empty name
    // when: parseFrontmatter validates required fields
    // then: both throw the missing-name error
    expect(() => parseFrontmatter('---\ndescription: d\n---\n')).toThrow(
      'Missing required frontmatter field: name'
    );
    expect(() => parseFrontmatter('---\nname: ""\ndescription: d\n---\n')).toThrow(
      'Missing required frontmatter field: name'
    );
  });

  it('when description is absent or empty, should report the missing description field', () => {
    // given: one document without description and one with an empty description
    // when: parseFrontmatter validates required fields
    // then: both throw the missing-description error
    expect(() => parseFrontmatter('---\nname: n\n---\n')).toThrow(
      'Missing required frontmatter field: description'
    );
    expect(() => parseFrontmatter('---\nname: n\ndescription: ""\n---\n')).toThrow(
      'Missing required frontmatter field: description'
    );
  });
});
