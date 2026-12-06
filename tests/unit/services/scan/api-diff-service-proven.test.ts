// tests/unit/services/scan/api-diff-service-proven.test.ts
//
// The first half of the proven-completeness repair, plus the text-rendering and
// document-loading cases, split out of api-diff-service.test.ts (5.0.7). Every
// case is moved verbatim.
//
// Dimensions covered: behavior, render (formatApiDiffText), integration.
// Omitted: a11y (no human-facing surface).

import { beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  COUNT_DOC,
  EDGE_DOC,
  EDGE_TYPES,
  JSON_DOC,
  NOT_OPENAPI,
  NO_OPERATIONS,
  REFS_DOC,
  THINGS_DOC,
  THING_TYPES,
  seedRecordedSources,
  write
} from './_api-diff-fixtures.js';
import {
  ApiDiffInputError,
  diffApiDocument,
  formatApiDiffText,
  loadApiDocument,
  normalizeType,
  parseRecordedInterfaces,
  toDisplayPath
} from '../../../../src/services/scan/api-diff-service.js';

declareDimensions(
  'tests/unit/services/scan/api-diff-service-proven.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no human-facing surface' }]
);

describe('proven-completeness repair', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-proven-');
  beforeEach(() => {
    seedRecordedSources(ws());
  });

  it('when one line carries two members, should suppress the interface rather than swallow the second member', () => {
    // given: two members collapsed onto a single body line
    // when: the document is diffed
    // then: no garbage type is emitted, the vanished `name` produces no line, and a note explains why
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  id: string; name: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.exact.fields.some((entry) => entry.before.type.includes('name'))).toBe(false);
    expect(report.notes.join(' ')).toContain('more than one member');
  });

  it('when a comma separates two members on one line, should suppress the interface rather than keep a truncated type', () => {
    // given: a comma-separated pair of members on one body line
    // when: the document is diffed
    // then: nothing is claimed and the note names the line
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  id: string, name: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.notes.join(' ')).toContain('more than one member');
  });

  it('when a declaration has a nested generic, should record it as incomplete rather than dropping it in silence', () => {
    // given: `interface GetThingResponse<T extends Record<string, unknown>>`, which no declaration pattern spans
    // when: the document is diffed
    // then: a note names the interface — the failure is never silent
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface GetThingResponse<T extends Record<string, unknown>> {',
        '  id: string;',
        '  name: number;',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('GetThingResponse');
  });

  it('when a declaration puts its brace on the next line, should record it as incomplete rather than ignoring it', () => {
    // given: `export interface X` followed by `{` on the following line
    // when: the document is diffed
    // then: a note names the interface
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse', '{', '  id: string;', '  name: number;', '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.notes.join(' ')).toContain('GetThingResponse');
  });

  it('when an interface was parsed but produced no line, should not claim that no recorded interface was parsed', () => {
    // given: a complete, suppressed GetThingResponse — an interface that WAS parsed
    // when: the document is diffed
    // then: the candidate note points at the notes above rather than misdirecting the reader
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  id: string; name: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    const note = report.notes.find((entry) => entry.includes('candidate change-sites'));
    expect(note).toContain('see the notes above');
    expect(note).not.toContain('needs a parsed recorded interface');
  });

  it('when a file has unbalanced braces, should fail safe by suppressing the whole file and naming it', () => {
    // given: a normally-readable interface in a file whose structure collapsed
    // when: the document is diffed
    // then: nothing is claimed from that file and the note names it
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface GetThingResponse {',
        '  id: string;',
        '  name: number;',
        '}',
        'const pattern = /[{]/;',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('unbalanced braces');
    expect(note).toContain(THING_TYPES);
  });

  it('when a recorded optional matches a document optional, should not report a duplicate-union difference', () => {
    // given: a recorded `nickname?: string` against a document field typed `string | undefined`
    // when: the document is diffed
    // then: no line is emitted — `string | undefined | undefined` is the same type
    expect(normalizeType('string | undefined | undefined')).toBe('string | undefined');
    expect(normalizeType('string | undefined')).toBe(
      normalizeType('string | undefined | undefined')
    );
  });

  it('when a document field is a nested $ref, should keep the referenced name rather than reporting object', () => {
    // given: `owner: {$ref: User}` and `tags: {items: {$ref: User}}` against a recorded `User` / `User[]`
    // when: the document is diffed
    // then: neither field produces a line — the ref name is the faithful reading
    write(
      ws().path,
      'src/services/types/refs-api.types.ts',
      [
        'export interface GetRefResponse {',
        '  id: string;',
        '  owner: User;',
        '  tags: User[];',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: REFS_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/refs/{id}')).toEqual([]);
    expect(report.exact.fields.some((entry) => entry.after.type === 'object')).toBe(false);
  });

  it('when a nested $ref is a two-hop chain, should report the referencing name rather than dereferencing to object', () => {
    // given: `owner: {$ref: OwnerRef}` where OwnerRef itself points at User
    // when: the document is diffed
    // then: no line is emitted for the unchanged field
    write(
      ws().path,
      'src/services/types/refs-api.types.ts',
      ['export interface GetHopResponse {', '  id: string;', '  owner: OwnerRef;', '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: REFS_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/hop/{id}')).toEqual([]);
  });

  it('when a schema composes with allOf alongside its own properties, should suppress the location rather than report a sibling field removed', () => {
    // given: `allOf: [BaseUser]` with a sibling `properties: { name }`, recorded with both id and name
    // when: the document is diffed
    // then: the inherited `id` is never reported removed-from-document, and a note names the construct
    write(
      ws().path,
      'src/services/types/refs-api.types.ts',
      ['export interface GetComposedResponse {', '  id: string;', '  name: string;', '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: REFS_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/composed/{id}')).toEqual([]);
    const note = report.notes.find((entry) => entry.includes('could not be fully read'));
    expect(note).toContain('GET /api/composed/{id} response.200');
    expect(note).toContain('allOf');
  });

  it('when the document and the recording spell an enum with different quote styles, should not report a change', () => {
    // given: the document renders `"active" | "suspended"` and the recording writes `'active' | 'suspended'`
    // when: the document is diffed
    // then: quote style is a rendering artifact, so no line is emitted
    write(
      ws().path,
      'src/services/types/refs-api.types.ts',
      ['export interface GetEnumResponse {', "  status: 'active' | 'suspended';", '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: REFS_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/enum/{id}')).toEqual([]);
    expect(normalizeType("'a' | 'b'")).toBe(normalizeType('"a" | "b"'));
  });

  it('when only some operations are recorded, should name the operations that matched nothing', () => {
    // given: a document with two operations where only one recorded interface exists
    // when: the document is diffed
    // then: the mix is not silent — the unpaired operation is named
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface CreateThingRequest {',
        '  email: string;',
        '  nickname: string;',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    const note = report.notes.find((entry) => entry.includes('matched no recorded interface'));
    expect(note).toBeDefined();
    expect(note).toContain('GET /api/things/{id}');
    expect(note).not.toContain('POST /api/things');
  });
});

describe('formatApiDiffText', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-text-');
  beforeEach(() => {
    seedRecordedSources(ws());
  });

  it('when the report is rendered as text, should label the exact and candidate sections differently and always print the footer', () => {
    // given: a populated diff report
    // when: the text rendering runs
    // then: both section labels and the mandatory not-detectable footer are present, in order
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });
    const text = formatApiDiffText(report);

    expect(text).toContain('Exact — document parsed vs recorded interfaces parsed');
    expect(text).toContain('Candidate mentions — name-grep, may OVER- and UNDER-report');
    expect(text).toContain('Not detectable by this command');
    expect(text).toContain(
      '  CHANGED   GET /api/users/{id}   response.200.email   string -> string | null'
    );
    expect(text).toContain('  ADDED     GET /api/legacy/users');
    expect(text).toContain('  REMOVED   DELETE /api/users/{id}');
    expect(text.indexOf('Exact —')).toBeLessThan(text.indexOf('Candidate mentions —'));
    expect(text.indexOf('Candidate mentions —')).toBeLessThan(
      text.indexOf('Not detectable by this command')
    );
  });

  it('when a section is empty, should say so out loud rather than printing nothing', () => {
    // given: a report with no exact changes and no candidates
    // when: the text rendering runs
    // then: both empty sections say so
    const empty = {
      document: { file: 'x.json', openapi: '3.0.3', title: null, operationCount: 1 },
      exact: { endpoints: [], fields: [] },
      candidates: [],
      sources: { mockPlan: null, interfaceFiles: [], handoff: null, recordedEndpoints: 0 },
      notes: [],
      notDetectable: ['a field whose type is unchanged but whose meaning changed']
    };
    const text = formatApiDiffText(empty);

    expect(text).toContain('(no exact differences)');
    expect(text).toContain('  (none)');
  });
});

describe('loadApiDocument', () => {
  it('when the file is not an OpenAPI 3.x document, should raise NOT_OPENAPI_3', () => {
    // given: a JSON file with no top-level `openapi` key
    // when: the document is loaded
    // then: a typed input error names the problem
    let caught: unknown;
    try {
      loadApiDocument(NOT_OPENAPI);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiDiffInputError);
    expect((caught as ApiDiffInputError).code).toBe('NOT_OPENAPI_3');
  });

  it('when the document declares OpenAPI 3.x but no operations, should refuse to emit an empty diff', () => {
    // given: an OpenAPI 3.0.3 file with `paths: {}`
    // when: the document is loaded
    // then: it is an error, not an empty success
    expect(() => loadApiDocument(NO_OPERATIONS)).toThrowError(/refusing to print an empty diff/);
  });
});
