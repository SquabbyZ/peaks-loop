// tests/unit/services/audit-independent/judged-declaration-branches.test.ts
//
// Branch coverage for the judged-declaration grammar: every refusal code,
// path validation rule, hash failure and envelope error.

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  declarationMissingDetect,
  JUDGED_HEADING,
  parseJudgedDeclaration,
  renderJudgedDeclaration,
  sha256OfFile,
  validateDeclaredPath,
  type JudgedDeclaration
} from '../../../../src/services/audit-independent/judged-declaration.js';

declareDimensions(
  'tests/unit/services/audit-independent/judged-declaration-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'library primitives return structured results; no user-facing stdout or exit code'
    }
  ]
);

const GOOD_HASH = 'a'.repeat(64);
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'judged-branches-'));
  roots.push(root);
  return root;
}

function bodyFromPayload(payload: unknown): string {
  return `## Judged content\n\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n`;
}

function validPayload(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    judgedAt: '2026-10-13T00:00:00.000Z',
    handoffHash: 'unknown',
    files: [{ path: 'src/a.ts', sha256: GOOD_HASH }],
    roots: []
  };
}

function parseFailure(body: string): { code: string; detail: string } {
  const parsed = parseJudgedDeclaration(body);
  expect(parsed.ok).toBe(false);
  if (parsed.ok) throw new Error('expected a refusal');
  return { code: parsed.code, detail: parsed.detail };
}

describe('Scenario: behavior — path validation and hashing', () => {
  it('when each malformed path is validated, should refuse with the matching detail', () => {
    // given: every path shape the grammar forbids
    // when: each value is validated
    // then: the reason names the rule that failed
    expect(validateDeclaredPath(42)).toEqual({
      ok: false,
      detail: 'path must be a non-empty string'
    });
    expect(validateDeclaredPath('')).toEqual({
      ok: false,
      detail: 'path must be a non-empty string'
    });
    expect(validateDeclaredPath('src\\a.ts')).toEqual({
      ok: false,
      detail: 'path must not contain a backslash: src\\a.ts'
    });
    expect(validateDeclaredPath('/src/a.ts')).toEqual({
      ok: false,
      detail: 'path must be relative: /src/a.ts'
    });
    expect(validateDeclaredPath('C:/src/a.ts')).toEqual({
      ok: false,
      detail: 'path must be relative: C:/src/a.ts'
    });
    expect(validateDeclaredPath('src/dir/')).toEqual({
      ok: false,
      detail: 'path must name a file, not a directory: src/dir/'
    });
  });

  it('when a path has empty, dot or traversal segments, should refuse it', () => {
    // given: paths with double slash, dot and parent segments
    // when: each is validated
    // then: all are refused as unnormalised
    expect(validateDeclaredPath('src//a.ts')).toEqual({
      ok: false,
      detail: 'path must be normalised with no traversal: src//a.ts'
    });
    expect(validateDeclaredPath('./src/a.ts').ok).toBe(false);
    expect(validateDeclaredPath('src/../a.ts').ok).toBe(false);
  });

  it('when a normal relative POSIX path is validated, should accept it', () => {
    // given: a relative file path with no odd segments
    // when: it is validated
    // then: the path is returned unchanged
    expect(validateDeclaredPath('src/services/a.ts')).toEqual({
      ok: true,
      path: 'src/services/a.ts'
    });
  });

  it('when a file exists, should hash its exact bytes', () => {
    // given: a temp file with known content
    // when: sha256OfFile hashes it
    // then: the digest matches createHash over the same bytes
    const dir = tempDir();
    const file = join(dir, 'a.txt');
    writeFileSync(file, 'hello judged world\n', 'utf8');
    const expected = createHash('sha256').update(readFileSync(file)).digest('hex');
    expect(sha256OfFile(file)).toEqual({ ok: true, sha256: expected });
  });

  it('when the file is missing, should report missing with the error detail', () => {
    // given: a path that does not exist
    // when: sha256OfFile tries to read it
    // then: it reports missing and carries the error message
    const dir = tempDir();
    const result = sha256OfFile(join(dir, 'absent.ts'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('missing');
      expect(result.detail.length).toBeGreaterThan(0);
    }
  });

  it('when the path is a directory, should report unreadable', () => {
    // given: a directory instead of a file
    // when: sha256OfFile tries to read it
    // then: it reports unreadable rather than missing
    const dir = tempDir();
    const result = sha256OfFile(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('unreadable');
  });

  it('when a declaration cannot be built, should return the refusal detect shape', () => {
    // given: a failure result and a detect shape with template present
    // when: declarationMissingDetect builds the substitute verdict
    // then: fields pass through and the warning names code and detail
    const detect = declarationMissingDetect(
      { handoffPresent: true, templatePresent: false },
      { ok: false, code: 'declaration-empty', detail: 'files must be a non-empty array' }
    );
    expect(detect.state).toBe('declaration-missing');
    expect(detect.handoffPresent).toBe(true);
    expect(detect.templatePresent).toBe(false);
    expect(detect.warnings[0]).toContain('declaration-empty: files must be a non-empty array');
    expect(detect.nextActions).toHaveLength(2);
  });
});

describe('Scenario: render — parsing envelope and fence failures', () => {
  it('when the heading is absent or a code fence is missing, should name the refusal', () => {
    // given: bodies with no heading, no fence and no closing fence
    // when: each is parsed
    // then: the matching code is returned
    expect(parseFailure('## Verdict\nverdict: pass\n')).toEqual({
      code: 'declaration-missing',
      detail: JUDGED_HEADING
    });
    expect(parseFailure('## Judged content\n\nno fence here\n')).toMatchObject({
      code: 'declaration-unfenced'
    });
    expect(parseFailure('## Judged content\n\n```json\n{"schemaVersion":1}\n')).toMatchObject({
      code: 'declaration-unterminated'
    });
  });

  it('when the block contains a backslash, should refuse before JSON parsing', () => {
    // given: a block whose path spells a letter as a JSON escape
    // when: it is parsed
    // then: the escaped refusal fires
    const body =
      '## Judged content\n\n```json\n{"schemaVersion":1,"judgedAt":"t","handoffHash":"h",' +
      `"files":[{"path":"src/\\u0061.ts","sha256":"${GOOD_HASH}"}]}\n\`\`\`\n`;
    expect(parseFailure(body)).toMatchObject({ code: 'declaration-escaped' });
  });

  it('when the block is not valid JSON or not an object, should refuse as unparsable', () => {
    // given: malformed JSON and three non-object JSON values
    // when: each is parsed
    // then: all report declaration-unparsable
    expect(parseFailure('## Judged content\n\n```json\n{not json}\n```\n').code).toBe(
      'declaration-unparsable'
    );
    for (const raw of ['[]', 'null', '42']) {
      const parsed = parseFailure(`## Judged content\n\n\`\`\`json\n${raw}\n\`\`\`\n`);
      expect(parsed).toEqual({
        code: 'declaration-unparsable',
        detail: 'the block is not a JSON object'
      });
    }
  });

  it('when schemaVersion or required strings are wrong, should refuse as schema', () => {
    // given: a wrong version, then non-string judgedAt, then non-string handoffHash
    // when: each payload is rendered and parsed
    // then: all report declaration-schema with the right detail
    const wrongVersion = { ...validPayload(), schemaVersion: 2 };
    expect(parseFailure(bodyFromPayload(wrongVersion))).toEqual({
      code: 'declaration-schema',
      detail: '2'
    });
    const badAt = { ...validPayload(), judgedAt: 7 };
    expect(parseFailure(bodyFromPayload(badAt))).toEqual({
      code: 'declaration-schema',
      detail: 'judgedAt / handoffHash'
    });
    const badHash = { ...validPayload(), handoffHash: null };
    expect(parseFailure(bodyFromPayload(badHash))).toEqual({
      code: 'declaration-schema',
      detail: 'judgedAt / handoffHash'
    });
  });

  it('when files is missing, not an array or empty, should refuse as empty', () => {
    // given: payloads with absent, string and empty files values
    // when: each is parsed
    // then: all report declaration-empty
    for (const files of [undefined, 'src/a.ts', []]) {
      const payload: Record<string, unknown> = { ...validPayload(), files };
      if (files === undefined) delete payload['files'];
      expect(parseFailure(bodyFromPayload(payload))).toEqual({
        code: 'declaration-empty',
        detail: 'files must be a non-empty array'
      });
    }
  });

  it('when a files entry is not an object, should refuse as schema', () => {
    // given: a files array containing null and a string
    // when: each payload is parsed
    // then: both report declaration-schema
    for (const entry of [null, 'src/a.ts']) {
      const payload = { ...validPayload(), files: [entry] };
      expect(parseFailure(bodyFromPayload(payload))).toEqual({
        code: 'declaration-schema',
        detail: 'a files entry is not an object'
      });
    }
  });

  it('when a file path or hash is invalid, should refuse with the matching code', () => {
    // given: a traversal path and then three invalid hashes
    // when: each payload is parsed
    // then: path reports declaration-path and hash reports declaration-hash
    const badPath = {
      ...validPayload(),
      files: [{ path: '../a.ts', sha256: GOOD_HASH }]
    };
    expect(parseFailure(bodyFromPayload(badPath))).toMatchObject({
      code: 'declaration-path',
      detail: 'path must be normalised with no traversal: ../a.ts'
    });
    for (const sha256 of [undefined, 'abc', 'A'.repeat(64)]) {
      const payload = {
        ...validPayload(),
        files: [{ path: 'src/a.ts', sha256 }]
      };
      expect(parseFailure(bodyFromPayload(payload))).toEqual({
        code: 'declaration-hash',
        detail: 'src/a.ts'
      });
    }
  });

  it('when a path appears twice, should refuse as duplicate', () => {
    // given: two file entries naming the same path
    // when: the payload is parsed
    // then: declaration-duplicate names the path
    const payload = {
      ...validPayload(),
      files: [
        { path: 'src/a.ts', sha256: GOOD_HASH },
        { path: 'src/a.ts', sha256: GOOD_HASH }
      ]
    };
    expect(parseFailure(bodyFromPayload(payload))).toEqual({
      code: 'declaration-duplicate',
      detail: 'src/a.ts'
    });
  });

  it('when roots is not an array, should refuse as schema', () => {
    // given: a roots value that is a string instead of an array
    // when: the payload is parsed
    // then: declaration-schema explains roots must be an array
    const payload = { ...validPayload(), roots: 'src' };
    expect(parseFailure(bodyFromPayload(payload))).toEqual({
      code: 'declaration-schema',
      detail: 'roots must be an array'
    });
  });

  it('when a roots entry is not an object or has a bad path, should refuse', () => {
    // given: null root entry and a root whose path is absolute
    // when: each payload is parsed
    // then: the entry reports schema and the path reports declaration-path
    const nullEntry = { ...validPayload(), roots: [null] };
    expect(parseFailure(bodyFromPayload(nullEntry))).toEqual({
      code: 'declaration-schema',
      detail: 'a roots entry is not an object'
    });
    const badPath = { ...validPayload(), roots: [{ path: '/src', why: 'rewritten' }] };
    expect(parseFailure(bodyFromPayload(badPath))).toMatchObject({
      code: 'declaration-path',
      detail: 'path must be relative: /src'
    });
  });

  it('when a root has no non-empty reason, should refuse as bare-root', () => {
    // given: roots with a missing why and a whitespace why
    // when: each payload is parsed
    // then: both report declaration-bare-root naming the path
    for (const why of [undefined, '   ']) {
      const payload = { ...validPayload(), roots: [{ path: 'src/dir', why }] };
      expect(parseFailure(bodyFromPayload(payload))).toEqual({
        code: 'declaration-bare-root',
        detail: 'src/dir'
      });
    }
  });

  it('when roots is null or omitted and the payload is valid, should default to empty roots', () => {
    // given: valid payloads with roots null and roots omitted
    // when: each is parsed
    // then: both parse successfully with an empty roots list
    const withNull = { ...validPayload(), roots: null };
    const omitted = { ...validPayload() };
    delete omitted['roots'];
    for (const payload of [withNull, omitted]) {
      const parsed = parseJudgedDeclaration(bodyFromPayload(payload));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.declaration.roots).toEqual([]);
        expect(parsed.declaration.files).toEqual([{ path: 'src/a.ts', sha256: GOOD_HASH }]);
      }
    }
  });

  it('when a declaration is valid with roots, should round-trip through render and parse', () => {
    // given: a full declaration with one file and one justified root
    // when: it is rendered and parsed back
    // then: the artifact section is exact and the parsed fields match
    const declaration: JudgedDeclaration = {
      schemaVersion: 1,
      judgedAt: '2026-10-13T00:00:00.000Z',
      handoffHash: 'unknown',
      files: [{ path: 'src/a.ts', sha256: GOOD_HASH }],
      roots: [{ path: 'src/dir', why: 'the slice rewrote it' }]
    };
    const rendered = renderJudgedDeclaration(declaration);
    expect(rendered.startsWith(`${JUDGED_HEADING}\n\n\`\`\`json\n`)).toBe(true);
    expect(rendered.trimEnd().endsWith('```')).toBe(true);
    const parsed = parseJudgedDeclaration(rendered);
    expect(parsed).toEqual({ ok: true, declaration });
  });

  it('when the body uses CRLF and trailing spaces on the heading, should still parse', () => {
    // given: a valid artifact rendered with CRLF line endings and padded heading
    // when: it is parsed
    // then: the declaration is accepted
    const payload = validPayload();
    const body = ['## Judged content   ', '', '```json', JSON.stringify(payload), '```', ''].join(
      '\r\n'
    );
    const parsed = parseJudgedDeclaration(body);
    expect(parsed.ok).toBe(true);
  });
});
