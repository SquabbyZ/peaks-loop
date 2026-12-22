// tests/unit/services/handoff/handoff-parser.test.ts
//
// Behavior of the handoff frontmatter parser: valid schema-1 frontmatter,
// legacy defaults for files without a frontmatter block, and the
// IncompleteHandoffError contract for missing required fields.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { IncompleteHandoffError, parseHandoff } from '~/src/services/handoff/handoff-parser.js';

vi.mock('yaml', async (importOriginal) => {
  const actual = await importOriginal<typeof import('yaml')>();
  return {
    ...actual,
    parse: (text: string) => {
      if (text.includes('__YAML_UNDEFINED_SENTINEL__')) return undefined;
      return actual.parse(text);
    }
  };
});

declareDimensions('tests/unit/services/handoff/handoff-parser.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ws = withTmpWorkspacePerTest('peaks-handoff-parser-');

function write(name: string, content: string): string {
  const file = join(ws().path, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

const VALID_FRONTMATTER = [
  '---',
  'rid: rid-1',
  'slice_id: slice-1',
  'agent_id: agent-1',
  'schema_version: "1"',
  'status: done',
  'created_at: 2026-12-12T00:00:00.000Z',
  'duration_seconds: 12',
  'files_changed:',
  '  - src/a.ts',
  'test_result: pass',
  'coverage: 91.5',
  '---'
].join('\n');

describe('(behavior) the parser resolves valid, legacy and incomplete frontmatter', () => {
  it('when a file carries legacy prose without frontmatter, should return schema 0 defaults', () => {
    // given: a markdown file with no frontmatter delimiters
    // when: parseHandoff reads it
    // then: legacy defaults are returned and the entire file is the body
    const content = '# Handoff\n\nNo frontmatter here.\n';
    const parsed = parseHandoff(write('legacy.md', content));
    expect(parsed.frontmatter).toEqual({
      rid: 'unknown',
      slice_id: 'unknown',
      agent_id: 'unknown',
      schema_version: '0',
      status: 'unknown',
      created_at: new Date(0).toISOString()
    });
    expect(parsed.body).toBe(content);
  });

  it('when the opening delimiter has no closing delimiter, should treat the file as legacy', () => {
    // given: a file starting with --- but never closing the block
    // when: parseHandoff reads it
    // then: the file is not mistaken for frontmatter
    const content = '---\nrid: rid-1\nno closing delimiter\n';
    const parsed = parseHandoff(write('unclosed.md', content));
    expect(parsed.frontmatter.schema_version).toBe('0');
    expect(parsed.body).toBe(content);
  });

  it('when the frontmatter parses to null or undefined, should fall back to legacy defaults', () => {
    // given: an empty yaml block and a yaml block whose parse returns undefined
    // when: both files are parsed
    // then: each falls back to legacy defaults with the full content as body
    const emptyYaml = '---\n\n---\nbody\n';
    const undefinedYaml = '---\n__YAML_UNDEFINED_SENTINEL__\n---\nbody\n';
    const first = parseHandoff(write('empty-yaml.md', emptyYaml));
    const second = parseHandoff(write('undefined-yaml.md', undefinedYaml));
    expect(first.frontmatter.schema_version).toBe('0');
    expect(first.body).toBe(emptyYaml);
    expect(second.frontmatter.schema_version).toBe('0');
    expect(second.body).toBe(undefinedYaml);
  });

  it('when a schema 1 block is missing required fields, should throw with every missing name', () => {
    // given: a frontmatter block carrying only three of the six required fields
    // when: parseHandoff reads it
    // then: IncompleteHandoffError names the missing fields in order
    const file = write('partial.md', '---\nrid: r\nslice_id: s\nstatus: done\n---\nbody\n');
    expect(() => parseHandoff(file)).toThrowError(
      'Missing required frontmatter fields: agent_id, schema_version, created_at'
    );
  });

  it('when the yaml root is a scalar rather than a mapping, should report all fields missing', () => {
    // given: a block whose yaml body is the scalar string hello
    // when: parseHandoff reads it
    // then: none of the required fields are present and the error lists all six
    const file = write('scalar.md', '---\nhello\n---\nbody\n');
    expect(() => parseHandoff(file)).toThrow(
      'Missing required frontmatter fields: rid, slice_id, agent_id, schema_version, status, created_at'
    );
  });
});

describe('(integration) the parser reads handoff content from disk', () => {
  it('when the handoff contains CRLF line endings, should not recognize it as frontmatter', () => {
    // given: a valid frontmatter block written with CRLF line endings
    // when: parseHandoff reads it
    // then: legacy defaults are returned because the delimiter regex expects LF
    const content = VALID_FRONTMATTER.replaceAll('\n', '\r\n') + '\r\n\r\nbody';
    const parsed = parseHandoff(write('crlf.md', content));
    expect(parsed.frontmatter.schema_version).toBe('0');
    expect(parsed.body).toBe(content);
  });

  it('when the handoff file does not exist, should surface the filesystem error', () => {
    // given: a path that does not exist on disk
    // when: parseHandoff reads it
    // then: readFileSync throws an ENOENT error
    const missing = join(ws().path, 'does-not-exist.md');
    expect(() => parseHandoff(missing)).toThrow(/ENOENT/);
  });

  it('when a valid schema 1 handoff is written to disk, should parse its body and optionals', () => {
    // given: a complete handoff with optional fields and a prose body
    // when: parseHandoff reads it
    // then: all required and optional fields plus the body are returned
    const content = `${VALID_FRONTMATTER}\n# Handoff\n\nbody text\n`;
    const file = write('valid.md', content);
    expect(readFileSync(file, 'utf8')).toBe(content);
    const parsed = parseHandoff(file);
    expect(parsed.frontmatter.rid).toBe('rid-1');
    expect(parsed.frontmatter.duration_seconds).toBe(12);
    expect(parsed.frontmatter.files_changed).toEqual(['src/a.ts']);
    expect(parsed.frontmatter.test_result).toBe('pass');
    expect(parsed.body).toBe('# Handoff\n\nbody text\n');
  });
});

describe('(render) the parsed handoff keeps the frontmatter and body shapes', () => {
  it('when the closing delimiter has no trailing newline, should return an empty body', () => {
    // given: frontmatter with no body after the closing marker
    // when: parseHandoff reads it
    // then: the body is the empty string and the frontmatter still parses
    const parsed = parseHandoff(write('no-body.md', VALID_FRONTMATTER));
    expect(parsed.body).toBe('');
    expect(parsed.frontmatter.status).toBe('done');
    expect(parsed.frontmatter.schema_version).toBe('1');
    expect(parsed.frontmatter.created_at).toBe('2026-12-12T00:00:00.000Z');
  });

  it('when the body starts immediately after the delimiter newline, should keep its first line', () => {
    // given: a handoff whose body begins with a heading on the next line
    // when: parseHandoff reads it
    // then: the heading is preserved without the delimiter newline
    const parsed = parseHandoff(write('body.md', `${VALID_FRONTMATTER}\nTitle\nrest`));
    expect(parsed.body).toBe('Title\nrest');
  });
});

describe('(a11y) parser failures carry a stable code and readable message', () => {
  it('when required fields are missing, should throw IncompleteHandoffError with code', () => {
    // given: a frontmatter block with no required fields at all
    // when: parseHandoff reads it
    // then: the error is IncompleteHandoffError named and coded for callers
    const file = write('none.md', '---\nfoo: bar\n---\nbody\n');
    let caught: unknown;
    try {
      parseHandoff(file);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(IncompleteHandoffError);
    const error = caught as IncompleteHandoffError;
    expect(error.name).toBe('IncompleteHandoffError');
    expect(error.code).toBe('INCOMPLETE_HANDOFF');
    expect(error.message).toContain('Missing required frontmatter fields:');
  });
});
