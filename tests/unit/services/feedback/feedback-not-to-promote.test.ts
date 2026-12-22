// tests/unit/services/feedback/feedback-not-to-promote.test.ts
//
// The not-to-promote declaration: closed-memory detection, the closed code
// vocabulary, corroboration over the memory's own frontmatter, and the
// malformed-declaration refusals that must never read as "no declaration".
//
// Dimensions covered:
//   - behavior:    validity, corroboration and invalid-declaration branches
//   - integration: real files on disk (missing, directory, CRLF, frontmatter)
//   - render:      returned object shapes and exact reason strings
//   - a11y:        the reason text names the field a person has to fix

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  NOT_TO_PROMOTE_CODES,
  isClosedMemory,
  readNotToPromote
} from '../../../../src/services/feedback/feedback-not-to-promote.js';

declareDimensions('tests/unit/services/feedback/feedback-not-to-promote.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

function noteFile(root: string, name: string, lines: readonly string[], body = 'Body\n'): string {
  const file = join(root, name);
  writeFileSync(file, `---\n${lines.join('\n')}\n---\n${body}`, 'utf8');
  return file;
}

describe('behavior — declaration validity and corroboration', () => {
  const ws = withTmpWorkspacePerTest('peaks-feedback-n2p-');

  it('when neither declaration field is set, should return none', () => {
    // given: a memory whose frontmatter mentions neither field
    // when: readNotToPromote reads it
    // then: the result is none, not invalid
    const file = noteFile(ws().path, 'plain.md', ['type: feedback', 'scope: actionable']);
    expect(readNotToPromote(file)).toEqual({ kind: 'none' });
  });

  it('when only notToPromoteReason is set, should refuse with the missing-code reason', () => {
    // given: a reason without a code
    // when: the declaration is read
    // then: it is invalid and names the missing code field
    const file = noteFile(ws().path, 'reason-only.md', ['notToPromoteReason: no action here']);
    expect(readNotToPromote(file)).toEqual({
      kind: 'invalid',
      reason: '`notToPromoteReason` is set but the `notToPromote` code is missing'
    });
  });

  it('when the code is outside the closed vocabulary, should name the accepted codes', () => {
    // given: an unknown code beside a reason
    // when: the declaration is read
    // then: the refusal lists non-actionable and closed-slice-note
    const file = noteFile(ws().path, 'bad-code.md', [
      'notToPromote: skip-everything',
      'notToPromoteReason: because'
    ]);
    const result = readNotToPromote(file);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.reason).toContain('`notToPromote: skip-everything`');
      expect(result.reason).toContain('non-actionable | closed-slice-note');
    }
    expect(NOT_TO_PROMOTE_CODES).toEqual(['non-actionable', 'closed-slice-note']);
  });

  it('when a known code has no reason, should refuse for the missing reason', () => {
    // given: a valid code with no notToPromoteReason line
    // when: the declaration is read
    // then: the refusal says an exemption must state its own reason
    const file = noteFile(ws().path, 'no-reason.md', [
      'notToPromote: non-actionable',
      'scope: non-actionable'
    ]);
    expect(readNotToPromote(file)).toEqual({
      kind: 'invalid',
      reason:
        '`notToPromote: non-actionable` has no `notToPromoteReason` — an exemption must state its own reason'
    });
  });

  it('when the code is corroborated by scope or nonActionable, should return valid', () => {
    // given: one memory corroborated by scope and one by nonActionable
    // when: each declaration is read
    // then: both are valid with their code and reason preserved
    const byScope = noteFile(ws().path, 'scope.md', [
      'notToPromote: non-actionable',
      'notToPromoteReason: note only',
      'scope: observation, non-actionable'
    ]);
    const byFlag = noteFile(ws().path, 'flag.md', [
      'notToPromote: non-actionable',
      'notToPromoteReason: note only',
      'scope: observation',
      'nonActionable: true'
    ]);
    expect(readNotToPromote(byScope)).toEqual({
      kind: 'valid',
      code: 'non-actionable',
      reason: 'note only'
    });
    expect(readNotToPromote(byFlag)).toEqual({
      kind: 'valid',
      code: 'non-actionable',
      reason: 'note only'
    });
  });

  it('when non-actionable is not corroborated, should refuse and name the needed field', () => {
    // given: a non-actionable code with an actionable scope and false flag
    // when: the declaration is read
    // then: the reason states the corroboration the memory lacks
    const file = noteFile(ws().path, 'uncorroborated.md', [
      'notToPromote: non-actionable',
      'notToPromoteReason: note only',
      'scope: actionable',
      'nonActionable: false'
    ]);
    const result = readNotToPromote(file);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.reason).toContain('is not corroborated');
      expect(result.reason).toContain('nonActionable: true');
    }
  });

  it('when closed-slice-note is corroborated by sourceArtifact or source, should be valid', () => {
    // given: one memory with sourceArtifact and one with source
    // when: each declaration is read
    // then: both closed-slice-note declarations are valid
    const byArtifact = noteFile(ws().path, 'artifact.md', [
      'notToPromote: closed-slice-note',
      'notToPromoteReason: slice is closed',
      'sourceArtifact: slices/old.md'
    ]);
    const bySource = noteFile(ws().path, 'source.md', [
      'notToPromote: closed-slice-note',
      'notToPromoteReason: slice is closed',
      'source: old-request'
    ]);
    expect(readNotToPromote(byArtifact)).toEqual({
      kind: 'valid',
      code: 'closed-slice-note',
      reason: 'slice is closed'
    });
    expect(readNotToPromote(bySource)).toEqual({
      kind: 'valid',
      code: 'closed-slice-note',
      reason: 'slice is closed'
    });
  });

  it('when closed-slice-note has no source field, should refuse as uncorroborated', () => {
    // given: a closed-slice-note whose source fields are empty quotations
    // when: the declaration is read
    // then: both empty fields read as unset and the declaration is invalid
    const file = noteFile(ws().path, 'no-source.md', [
      'notToPromote: closed-slice-note',
      'notToPromoteReason: slice is closed',
      'sourceArtifact: ""',
      "source: ''"
    ]);
    const result = readNotToPromote(file);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.reason).toContain('not corroborated');
      expect(result.reason).toContain('sourceArtifact');
    }
  });

  it('when a field has an empty or quoted-empty value, should treat it as unset', () => {
    // given: a quoted-empty code beside a reason, and an empty reason beside a code
    // when: each declaration is read
    // then: the first misses a code and the second misses a reason
    const emptyCode = noteFile(ws().path, 'empty-code.md', [
      "notToPromote: ''",
      'notToPromoteReason: because'
    ]);
    const emptyReason = noteFile(ws().path, 'empty-reason.md', [
      'notToPromote: non-actionable',
      'notToPromoteReason: ""',
      'scope: non-actionable'
    ]);
    expect(readNotToPromote(emptyCode).kind).toBe('invalid');
    expect(readNotToPromote(emptyReason)).toEqual({
      kind: 'invalid',
      reason:
        '`notToPromote: non-actionable` has no `notToPromoteReason` — an exemption must state its own reason'
    });
  });
});

describe('behavior — closed-memory detection', () => {
  const ws = withTmpWorkspacePerTest('peaks-feedback-closed-');

  it('when closedAt has a non-empty value, should report the memory as closed', () => {
    // given: a memory with a top-level closedAt date
    // when: isClosedMemory reads it
    // then: it is closed
    const file = noteFile(ws().path, 'closed.md', [
      'type: feedback',
      'closedAt: 2026-12-01T00:00:00.000Z'
    ]);
    expect(isClosedMemory(file)).toBe(true);
  });

  it('when closedAt is empty, quoted-empty or absent, should report open', () => {
    // given: memories with empty, quoted-empty and absent closedAt lines
    // when: isClosedMemory reads each
    // then: none is closed
    const empty = noteFile(ws().path, 'empty.md', ['closedAt:']);
    const quoted = noteFile(ws().path, 'quoted.md', ['closedAt: ""']);
    const single = noteFile(ws().path, 'single.md', ["closedAt: ''"]);
    const absent = noteFile(ws().path, 'absent.md', ['scope: actionable']);
    expect(isClosedMemory(empty)).toBe(false);
    expect(isClosedMemory(quoted)).toBe(false);
    expect(isClosedMemory(single)).toBe(false);
    expect(isClosedMemory(absent)).toBe(false);
  });

  it('when a later closedAt line is populated, should keep scanning past empty ones', () => {
    // given: an empty closedAt line followed by a real one
    // when: isClosedMemory reads it
    // then: the populated line wins
    const file = noteFile(ws().path, 'later.md', ['closedAt: ""', 'closedAt: 2026-12-02']);
    expect(isClosedMemory(file)).toBe(true);
  });
});

describe('integration — filesystem edges', () => {
  const ws = withTmpWorkspacePerTest('peaks-feedback-fs-');

  it('when the path is missing, should return false and none', () => {
    // given: a path with no file behind it
    // when: both readers run
    // then: the missing file is neither closed nor a declaration
    const missing = join(ws().path, 'missing.md');
    expect(isClosedMemory(missing)).toBe(false);
    expect(readNotToPromote(missing)).toEqual({ kind: 'none' });
  });

  it('when the path is a directory, should return false and none', () => {
    // given: an existing directory where a memory file is expected
    // when: both readers attempt to read it
    // then: the unreadable path degrades to false and none
    const dir = join(ws().path, 'folder');
    mkdirSync(dir);
    expect(isClosedMemory(dir)).toBe(false);
    expect(readNotToPromote(dir)).toEqual({ kind: 'none' });
  });

  it('when the document has no frontmatter or an unclosed block, should return false and none', () => {
    // given: a plain markdown file and an unterminated frontmatter block
    // when: both readers look at them
    // then: both refuse to treat either as frontmatter
    const plain = join(ws().path, 'plain.md');
    writeFileSync(plain, '# Heading\nclosedAt: 2026-12-01\n', 'utf8');
    const unclosed = join(ws().path, 'unclosed.md');
    writeFileSync(unclosed, '---\nclosedAt: 2026-12-01\n', 'utf8');
    expect(isClosedMemory(plain)).toBe(false);
    expect(isClosedMemory(unclosed)).toBe(false);
    expect(readNotToPromote(plain)).toEqual({ kind: 'none' });
    expect(readNotToPromote(unclosed)).toEqual({ kind: 'none' });
  });

  it('when the file uses CRLF line endings, should still read the declaration', () => {
    // given: a Windows-style CRLF memory with a valid declaration
    // when: both readers normalize and read it
    // then: closedAt and the declaration are both recognized
    const file = join(ws().path, 'crlf.md');
    writeFileSync(
      file,
      '---\r\nclosedAt: 2026-12-01\r\nnotToPromote: non-actionable\r\nnotToPromoteReason: note\r\nscope: non-actionable\r\n---\r\nBody\r\n',
      'utf8'
    );
    expect(isClosedMemory(file)).toBe(true);
    expect(readNotToPromote(file)).toEqual({
      kind: 'valid',
      code: 'non-actionable',
      reason: 'note'
    });
  });

  it('when a line only mentions closedAt inside a value, should not treat it as the field', () => {
    // given: a note value containing the closedAt text
    // when: isClosedMemory scans the frontmatter
    // then: only a line starting with closedAt counts
    const file = noteFile(ws().path, 'mention.md', ['note: closedAt: 2026-12-01']);
    expect(isClosedMemory(file)).toBe(false);
  });
});

describe('render and a11y — reason text for a person', () => {
  const ws = withTmpWorkspacePerTest('peaks-feedback-text-');

  it('when the declaration is invalid, should name the field in plain text', () => {
    // given: a memory whose declaration has a missing reason
    // when: the refusal is rendered
    // then: the text names notToPromoteReason and does not ask a question
    const file = noteFile(ws().path, 'a11y.md', [
      'notToPromote: non-actionable',
      'scope: non-actionable'
    ]);
    const result = readNotToPromote(file);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.reason).toContain('notToPromoteReason');
      expect(result.reason).not.toContain('?');
    }
  });
});
