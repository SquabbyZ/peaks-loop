// tests/unit/services/quality/quality-knowledge-parse.test.ts
//
// Behaviour and rendering coverage for the Markdown knowledge-base parser:
// arrow/table routing rules, keyword filtering and dedupe, stable sections,
// document title/kind inference, sensitive redaction, cross-skill citation
// refusal, section lookup and input-field extraction.
//
// Dimensions covered: behavior, render.
// Dimensions omitted:
//   - integration: pure parsing over in-memory strings and path calculations
//     with no filesystem, subprocess, network or env boundary.
//   - a11y: the parser returns data records and cited paths; the human-facing
//     ask text is produced by the knowledge loader, not this module.

import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  crossSkillCitation,
  inputFields,
  parseDoc,
  parseRules,
  parseSections,
  sectionOf
} from '../../../../src/services/quality/quality-knowledge-parse.js';

declareDimensions(
  'tests/unit/services/quality/quality-knowledge-parse.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure string and path parsing with no filesystem or process boundary'
    },
    {
      dim: 'a11y',
      reason: 'human-facing gap asks are produced by the loader, not the parser'
    }
  ]
);

describe('(behavior) parseRules', () => {
  it('when rules mix arrow and table syntax, should parse valid routes and drop noise', () => {
    // given: arrow and table rules with duplicates, stopwords, short keywords and malformed rows
    // when: parseRules scans the CRLF-separated index text
    // then: only good unique routes survive with lowercased filtered keywords
    const text = [
      '- API,Profile => `interfaces/profile.md`',
      '- Auth -> interfaces/profile.md',
      '| user, account | docs/user.md |',
      '| 关键词，DB/Admin | middleware/db.md |',
      '| 用户，账号/角色 | interfaces/user.md |',
      '- a -> interfaces/a.md',
      '- no target marker',
      '| keyword | interfaces/header.md |',
      '| --- | --- |',
      '| only |',
      '| foo | not-markdown |',
      '| , | docs/empty.md |',
      '- CRLF => `interfaces/crlf.md`'
    ].join('\r\n');

    const rules = parseRules(text);

    expect(rules).toEqual([
      { keywords: ['api', 'profile'], docPath: 'interfaces/profile.md' },
      { keywords: ['user', 'account'], docPath: 'docs/user.md' },
      { keywords: ['db', 'admin'], docPath: 'middleware/db.md' },
      { keywords: ['用户', '账号', '角色'], docPath: 'interfaces/user.md' },
      { keywords: ['crlf'], docPath: 'interfaces/crlf.md' }
    ]);
  });

  it('when the text has only headers or malformed table rows, should return no rules', () => {
    // given: a header table, a separator, a single-cell row and a pipe-less line
    // when: parseRules scans the text
    // then: every line is rejected and the result is empty
    const text = ['| keyword | doc |', '| --- | --- |', '| only |', 'no pipe and no arrow'].join(
      '\n'
    );

    expect(parseRules(text)).toEqual([]);
  });
});

describe('(behavior) parseSections', () => {
  it('when headings and CRLF bodies appear with preamble text, should trim each section body', () => {
    // given: preamble text, two level-two headings, a deeper heading and padded bodies
    // when: parseSections splits the text
    // then: preamble is ignored, deep headings stay in the body and bodies are trimmed
    const text = [
      'preamble ignored',
      '## First',
      'line one',
      '### sub line',
      'line two',
      '##   Spaced  ',
      '  body text  '
    ].join('\r\n');

    const sections = parseSections(text);

    expect(sections).toEqual([
      { heading: 'First', body: 'line one\n### sub line\nline two' },
      { heading: 'Spaced', body: 'body text' }
    ]);
  });

  it('when no level-two heading exists, should return an empty list', () => {
    // given: text with only prose and a level-one title
    // when: parseSections runs
    // then: no section is emitted
    expect(parseSections('# Title\njust prose')).toEqual([]);
  });
});

describe('(render) parseDoc title, kind and redaction', () => {
  it('when a doc declares a kind and title, should expose sections and redacted text', () => {
    // given: a middleware doc with a declared kind, padded title, fields and an email address
    // when: parseDoc reads it
    // then: title is trimmed, declared kind wins, sections parse and the email is redacted
    const text = [
      'kind: middleware',
      '#   DB Service   ',
      '## Input fields',
      '- userId: string',
      'contact owner@example.com'
    ].join('\n');

    const doc = parseDoc('ui/ignored.md', text);

    expect(doc.path).toBe('ui/ignored.md');
    expect(doc.title).toBe('DB Service');
    expect(doc.kind).toBe('middleware');
    expect(doc.sections).toEqual([
      { heading: 'Input fields', body: '- userId: string\ncontact owner@example.com' }
    ]);
    expect(doc.redactedText).toContain('[REDACTED:email]');
    expect(doc.redactedText).not.toContain('owner@example.com');
  });

  it('when kind is not declared, should infer it from the first path directory', () => {
    // given: docs under the four known directories and an unknown directory
    // when: each is parsed without a kind declaration
    // then: known directories map to their kind and unknown paths fall back to standard
    expect(parseDoc('interfaces/a.md', '# A').kind).toBe('interface');
    expect(parseDoc('middleware/a.md', '# A').kind).toBe('middleware');
    expect(parseDoc('ui/a.md', '# A').kind).toBe('ui');
    expect(parseDoc('standards/a.md', '# A').kind).toBe('standard');
    expect(parseDoc('docs/a.md', '# A').kind).toBe('standard');
    expect(parseDoc('README.md', '# A').kind).toBe('standard');
  });

  it('when no level-one heading exists, should use the path as title and take the first heading found', () => {
    // given: one doc without headings and one doc with prose before a title
    // when: both are parsed
    // then: the first falls back to its path and the second uses the later heading
    expect(parseDoc('ui/panel.md', 'kind: ui\nno heading here').title).toBe('ui/panel.md');
    expect(parseDoc('interfaces/a.md', 'intro line\n# Real Title\n# Second').title).toBe(
      'Real Title'
    );
  });
});

describe('(behavior) crossSkillCitation', () => {
  it('when citations stay inside the knowledge root, should accept them and ignore non-file spans', () => {
    // given: a doc citing an in-root relative doc, nested json and several non-file spans
    // when: crossSkillCitation checks each citation against the root
    // then: null is returned because nothing escapes or targets skills/
    const root = resolve('peaks-kb-root');
    const text = [
      'See `../middleware/db.md` and `docs/inner/api.json`.',
      'Ignored: `plainword`, `README.md`, `dir/file.txt`, ``.'
    ].join('\n');

    expect(crossSkillCitation({ docPath: 'interfaces/profile.md', text, root })).toBeNull();
  });

  it('when a citation escapes with .., targets skills/ or is absolute, should return it', () => {
    // given: docs citing a parent escape, a repo-root skills path and an absolute path
    // when: crossSkillCitation checks each text
    // then: each refused citation is returned verbatim
    const root = resolve('peaks-kb-root');
    const escape = '../../../outside.md';
    const skillsPath = 'skills/peaks-code/references/x.md';
    const absolute = `${resolve('outside-root')}/abs.md`;

    expect(
      crossSkillCitation({
        docPath: 'interfaces/profile.md',
        text: `ok first \`../middleware/db.md\` then \`${escape}\``,
        root
      })
    ).toBe(escape);
    expect(
      crossSkillCitation({
        docPath: 'interfaces/profile.md',
        text: `\`${skillsPath}\``,
        root
      })
    ).toBe(skillsPath);
    expect(
      crossSkillCitation({
        docPath: 'interfaces/profile.md',
        text: `\`${absolute}\``,
        root
      })
    ).toBe(absolute);
  });

  it('when the text has no backtick citations, should return null', () => {
    // given: plain prose with no backticks
    // when: crossSkillCitation runs
    // then: nothing is refused
    expect(
      crossSkillCitation({ docPath: 'a.md', text: 'no citations here', root: resolve('kb') })
    ).toBeNull();
  });
});

describe('(render) sectionOf and inputFields', () => {
  it('when a heading is requested, should match case-insensitively and return null when absent', () => {
    // given: a parsed doc with an "Input fields" section
    // when: sectionOf looks up the heading in two casings and an absent heading
    // then: bodies match case-insensitively and the missing heading returns null
    const doc = parseDoc('interfaces/x.md', '# T\n## Input Fields\n- userId: string\n## Other\nx');

    expect(sectionOf(doc, 'input fields')).toBe('- userId: string');
    expect(sectionOf(doc, 'INPUT FIELDS')).toBe('- userId: string');
    expect(sectionOf(doc, 'mission')).toBeNull();
  });

  it('when input fields use dash, star, colon and equals forms, should return only valid names', () => {
    // given: a doc whose Input fields section mixes valid and malformed lines
    // when: inputFields extracts names
    // then: only lines with identifier-like names and a colon or equals survive
    const doc = parseDoc(
      'interfaces/x.md',
      [
        '# T',
        '## Input fields',
        '- userId: string',
        '* createdAt = date',
        '- 1bad: x',
        '- good-name.foo: ok',
        'plain text',
        '- nodivider',
        '## Other',
        'body'
      ].join('\n')
    );

    expect(inputFields(doc)).toEqual(['userId', 'createdAt', 'good-name.foo']);
  });

  it('when the Input fields section is absent or empty, should return an empty list', () => {
    // given: a doc with no input-fields heading and one with an empty section
    // when: inputFields runs on each
    // then: both return an empty array
    const absent = parseDoc('interfaces/x.md', '# T\n## Purpose\nnone');
    const empty = parseDoc('interfaces/x.md', '# T\n## Input fields\nplain text only');

    expect(inputFields(absent)).toEqual([]);
    expect(inputFields(empty)).toEqual([]);
  });
});
