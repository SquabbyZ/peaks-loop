// tests/unit/services/feedback/feedback-memory-parse.test.ts
//
// Feedback memory parser: frontmatter splitting/field extraction, feedback-type
// filtering, comment and sidecar promotion markers, malformed inputs and paths.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  COMMENT_MARKER_RE,
  parseFeedbackMemory
} from '../../../../src/services/feedback/feedback-memory-parse.js';

declareDimensions('tests/unit/services/feedback/feedback-memory-parse.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-feedback-parse-'));
  roots.push(root);
  return root;
}

function writeFile(name: string, content: string, sidecar?: string): string {
  const root = tempRoot();
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  if (sidecar !== undefined) {
    const sidecarPath = file.replace(/\.md$/, '.promotion.json');
    writeFileSync(sidecarPath, sidecar, 'utf8');
  }
  return file;
}

function doc(frontmatterLines: string[], body = 'Feedback body\n'): string {
  return `---\n${frontmatterLines.join('\n')}\n---\n${body}`;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('behavior — frontmatter and type filtering', () => {
  it('when the file is absent, should return null', () => {
    // given: a path inside a temp directory that has no file
    // when: parseFeedbackMemory is called
    // then: the missing memory resolves to null
    const root = tempRoot();
    expect(parseFeedbackMemory(join(root, 'missing.md'))).toBeNull();
  });

  it('when the document lacks opening or closing frontmatter markers, should return null', () => {
    // given: a plain markdown file and a file with an unterminated frontmatter block
    // when: each is parsed
    // then: both unparseable documents resolve to null
    const plain = writeFile('plain.md', '# Just a heading\n');
    const unclosed = writeFile('unclosed.md', '---\ntype: feedback\nbody');
    expect(parseFeedbackMemory(plain)).toBeNull();
    expect(parseFeedbackMemory(unclosed)).toBeNull();
  });

  it('when the type is not feedback or absent, should return null', () => {
    // given: one memory typed reference and one with no type field
    // when: each is parsed
    // then: only feedback memories qualify
    const reference = writeFile('ref.md', doc(['name: ref', 'type: reference']));
    const untyped = writeFile('untyped.md', doc(['name: untyped', 'description: desc']));
    expect(parseFeedbackMemory(reference)).toBeNull();
    expect(parseFeedbackMemory(untyped)).toBeNull();
  });

  it('when the type is nested under metadata, should accept it as feedback', () => {
    // given: a frontmatter block whose type line is indented under metadata
    // when: the memory is parsed
    // then: trimming recognizes the type and the memory is returned
    const file = writeFile('nested.md', doc(['metadata:', '  type: feedback']));
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.frontmatter).toEqual({ kind: 'feedback' });
  });
});

describe('integration — filesystem reading', () => {
  it('when the file is CRLF encoded, should normalize newlines and trim the body', () => {
    // given: a CRLF document with padded body whitespace
    // when: the memory is parsed
    // then: frontmatter fields and the trimmed body are returned
    const content = doc(
      ['name: crlf', 'description: windows', 'type: feedback'],
      '\n\n  body  \n\n'
    ).replace(/\n/g, '\r\n');
    const file = writeFile('crlf.md', content);
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.name).toBe('crlf');
    expect(parsed?.frontmatter.description).toBe('windows');
    expect(parsed?.body).toBe('body');
  });

  it('when the path is a directory, should throw a wrapped read error naming the path', () => {
    // given: a directory path that exists but is not a file
    // when: the parser tries to read it as a feedback memory
    // then: the wrapped error names the path and keeps the cause
    const root = tempRoot();
    expect(() => parseFeedbackMemory(root)).toThrow(`failed to read feedback memory at ${root}`);
  });
});

describe('render — parsed memory shape', () => {
  it('when name and description are present, should return the full record without promotion', () => {
    // given: a feedback memory with name, description and plain body
    // when: it is parsed
    // then: path, frontmatter, body and null promotion are returned
    const file = writeFile(
      'full.md',
      doc(['name: full-memory', 'description: A full memory', 'type: feedback'], 'Rule text')
    );
    expect(parseFeedbackMemory(file)).toEqual({
      name: 'full-memory',
      path: file,
      frontmatter: {
        name: 'full-memory',
        description: 'A full memory',
        kind: 'feedback'
      },
      body: 'Rule text',
      promotion: null
    });
  });

  it('when name is absent, should fall back to the file basename and omit absent keys', () => {
    // given: a feedback memory without name or description
    // when: it is parsed
    // then: name comes from the filename and optional frontmatter keys are absent
    const file = writeFile('fallback-name.md', doc(['type: feedback']));
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.name).toBe('fallback-name');
    expect(parsed?.frontmatter).toEqual({ kind: 'feedback' });
    expect('name' in (parsed?.frontmatter ?? {})).toBe(false);
    expect('description' in (parsed?.frontmatter ?? {})).toBe(false);
  });

  it('when only description is present, should keep it and fall back to the basename', () => {
    // given: a feedback memory with description but no name
    // when: it is parsed
    // then: description stays and the name is the basename without .md
    const file = writeFile('described.md', doc(['description: Only desc', 'type: feedback']));
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.name).toBe('described');
    expect(parsed?.frontmatter).toEqual({ description: 'Only desc', kind: 'feedback' });
  });

  it('when only name is present, should omit description from frontmatter', () => {
    // given: a feedback memory with name but no description
    // when: it is parsed
    // then: frontmatter has no description key
    const file = writeFile('named.md', doc(['name: named', 'type: feedback']));
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.frontmatter).toEqual({ name: 'named', kind: 'feedback' });
  });
});

describe('behavior — promotion markers', () => {
  it('when a body comment marker names each layer, should report comment promotion with its label', () => {
    // given: three memories with comment markers for layers A, B and C
    // when: each is parsed
    // then: each promotion carries the matching layer label and comment source
    const labels: Record<string, string> = {
      A: 'peaks-sop gate',
      B: 'peaks-hooks PreToolUse',
      C: 'mode-gate hardFloorCategory'
    };
    for (const layer of ['A', 'B', 'C']) {
      const file = writeFile(
        `comment-${layer}.md`,
        doc(['type: feedback'], `Some body\n<!-- peaks-feedback-promoted: layer=${layer} -->\n`)
      );
      expect(parseFeedbackMemory(file)?.promotion).toEqual({
        layer,
        source: 'comment',
        detail: labels[layer]
      });
    }
  });

  it('when a comment marker layer is invalid, should ignore it and return no promotion', () => {
    // given: a body carrying an unsupported layer D marker
    // when: the memory is parsed
    // then: no promotion is recognized
    const file = writeFile(
      'bad-comment.md',
      doc(['type: feedback'], '<!-- peaks-feedback-promoted: layer=D -->')
    );
    expect(parseFeedbackMemory(file)?.promotion).toBeNull();
  });

  it('when a comment marker and a sidecar both exist, should prefer the comment marker', () => {
    // given: a body comment marker for layer A and a sidecar naming layer B
    // when: the memory is parsed
    // then: the comment promotion wins
    const file = writeFile(
      'both.md',
      doc(['type: feedback'], '<!-- peaks-feedback-promoted: layer=A -->'),
      JSON.stringify({ layer: 'B' })
    );
    expect(parseFeedbackMemory(file)?.promotion).toMatchObject({
      layer: 'A',
      source: 'comment'
    });
  });

  it('when a valid sidecar names layers A, B or C, should report sidecar promotion', () => {
    // given: three memories each with a valid JSON sidecar and no comment marker
    // when: each is parsed
    // then: each promotion carries the sidecar source and the layer label
    const labels: Record<string, string> = {
      A: 'peaks-sop gate',
      B: 'peaks-hooks PreToolUse',
      C: 'mode-gate hardFloorCategory'
    };
    for (const layer of ['A', 'B', 'C']) {
      const file = writeFile(
        `sidecar-${layer}.md`,
        doc(['type: feedback']),
        JSON.stringify({ layer })
      );
      expect(parseFeedbackMemory(file)?.promotion).toEqual({
        layer,
        source: 'sidecar',
        detail: labels[layer]
      });
    }
  });

  it('when the sidecar names an unknown or missing layer, should return no promotion', () => {
    // given: sidecars holding layer D and an empty object
    // when: each memory is parsed
    // then: neither sidecar counts as a promotion
    const badLayer = writeFile(
      'sidecar-d.md',
      doc(['type: feedback']),
      JSON.stringify({ layer: 'D' })
    );
    const noLayer = writeFile('sidecar-empty.md', doc(['type: feedback']), '{}');
    expect(parseFeedbackMemory(badLayer)?.promotion).toBeNull();
    expect(parseFeedbackMemory(noLayer)?.promotion).toBeNull();
  });

  it('when a .md file has a malformed sidecar, should warn and return null promotion', () => {
    // given: a memory whose sidecar is invalid JSON
    // when: the memory is parsed
    // then: the parse succeeds while the malformed sidecar warns and is ignored
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const file = writeFile('broken-sidecar.md', doc(['type: feedback']), '{oops');
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.name).toBe('broken-sidecar');
    expect(parsed?.promotion).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('malformed sidecar');
    expect(String(warn.mock.calls[0]?.[0])).toContain(file.replace(/\.md$/, '.promotion.json'));
  });

  it('when the file has a non-.md suffix, should use the full basename and treat the file as its own sidecar', () => {
    // given: a feedback document named note.txt with no name field
    // when: it is parsed
    // then: the basename keeps its suffix and the self-sidecar JSON parse warns and clears promotion
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const file = writeFile('note.txt', doc(['type: feedback']));
    const parsed = parseFeedbackMemory(file);
    expect(parsed?.name).toBe('note.txt');
    expect(parsed?.promotion).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('when the exported comment regex is checked, should match A-C markers only', () => {
    // given: marker strings for layer C and layer D
    // when: the exported regex runs on each
    // then: C matches with its captured layer and D does not match
    expect(COMMENT_MARKER_RE.exec('<!-- peaks-feedback-promoted: layer=C -->')?.[1]).toBe('C');
    expect(COMMENT_MARKER_RE.test('<!-- peaks-feedback-promoted: layer=D -->')).toBe(false);
  });
});

describe('a11y — readable read failure', () => {
  it('when the read fails, should surface the filename and underlying cause message', () => {
    // given: a directory masquerading as a memory file
    // when: parsing attempts to read it
    // then: the error message names the path and includes the read failure detail
    const root = tempRoot();
    let message = '';
    try {
      parseFeedbackMemory(root);
    } catch (error: unknown) {
      message = (error as Error).message;
    }
    expect(message).toContain(`failed to read feedback memory at ${root}:`);
    expect(message).toContain('EISDIR');
  });
});
