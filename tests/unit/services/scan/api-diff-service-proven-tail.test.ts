// tests/unit/services/scan/api-diff-service-proven-tail.test.ts
//
// The second half of the proven-completeness repair, plus the recorded-interface
// parser and normalization-helper cases, split out of
// api-diff-service.test.ts (5.0.7). Every case is moved verbatim.
//
// Dimensions covered: behavior, integration. Omitted: render (text rendering
// lives in the proven file), a11y (no human-facing surface).

import { beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  COUNT_DOC,
  EDGE_DOC,
  EDGE_TYPES,
  HANDOFF,
  REFS_DOC,
  THINGS_DOC,
  THING_TYPES,
  seedRecordedSources,
  write
} from './_api-diff-fixtures.js';
import {
  diffApiDocument,
  extractMockPlanPaths,
  normalizeType,
  pairingKey,
  parseHandoffEndpoints,
  parseRecordedInterfaces
} from '../../../../src/services/scan/api-diff-service.js';

declareDimensions(
  'tests/unit/services/scan/api-diff-service-proven-tail.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'text rendering lives in the proven file' },
    { dim: 'a11y', reason: 'no human-facing surface' }
  ]
);

describe('proven-completeness repair (part 2)', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-proven-tail-');
  beforeEach(() => {
    seedRecordedSources(ws());
  });

  it('when the 3.1 array type form says integer, should map it to number rather than leaking the OpenAPI spelling', () => {
    // given: `type: ['integer','null']` and `type: ['integer']` against recorded `number` spellings
    // when: the document is diffed
    // then: no line is emitted for any of the three unchanged fields
    write(
      ws().path,
      EDGE_TYPES,
      [
        'export interface GetV31Response {',
        '  id: number | null;',
        '  count: number;',
        '  scores: (number | null)[];',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: EDGE_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/v31/{id}')).toEqual([]);
    expect(
      report.exact.fields.some(
        (entry) => entry.before.type.includes('integer') || entry.after.type.includes('integer')
      )
    ).toBe(false);
  });

  it('when a response schema lists no properties, should suppress the location rather than dropping it in silence', () => {
    // given: a `{type: 'string'}` response body the field reader cannot produce a field set from
    // when: the document is diffed
    // then: the location is named in a note and no line claims the recorded field was removed
    write(
      ws().path,
      EDGE_TYPES,
      ['export interface GetScalarResponse {', '  status: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: EDGE_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/scalar/{id}')).toEqual([]);
    const note = report.notes.find((entry) => entry.includes('could not be fully read'));
    expect(note).toContain('GET /api/scalar/{id} response.200');
    expect(note).toContain('no `properties`');
  });

  it('when a dropped response body leaves one readable status, should still refuse rather than diff against the wrong status', () => {
    // given: a scalar 200 alongside an object 404, and a Response interface that names no status
    // when: the document is diffed
    // then: the multi-status guard still fires — nothing is compared against the 404
    write(
      ws().path,
      EDGE_TYPES,
      ['export interface GetPartialResponse {', '  id: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: EDGE_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/partial/{id}')).toEqual([]);
    expect(report.exact.fields.some((entry) => entry.location === 'response.404')).toBe(false);
    expect(report.notes.join(' ')).toContain('names no status');
  });

  it('when a schema omits required, should treat every property as optional like a generated recording does', () => {
    // given: a body with no `required` key against a recorded `id?: string; name?: string`
    // when: the document is diffed
    // then: no line is emitted — omitting `required` means optional, per OpenAPI
    write(
      ws().path,
      EDGE_TYPES,
      ['export interface GetOptResponse {', '  id?: string;', '  name?: string;', '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: EDGE_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/opt/{id}')).toEqual([]);
  });

  it('when the document says integer, should match a recorded number rather than reporting a false type change', () => {
    // given: an OpenAPI `integer` field recorded as a TypeScript `number`
    // when: the document is diffed
    // then: no line is emitted — `integer` and `number` are the same type
    write(
      ws().path,
      'src/services/types/count-api.types.ts',
      ['export interface GetCountResponse {', '  total: number;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: COUNT_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/count')).toEqual([]);
  });

  it('when a body line is a quoted key, should suppress the interface rather than drop the member in silence', () => {
    // given: a depth-1 key the MEMBER pattern cannot match
    // when: the document is diffed
    // then: no exact line is emitted and the note names the line
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface GetThingResponse {',
        "  'display-name': string;",
        '  id: string;',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('GetThingResponse');
    expect(note).toContain('cannot classify');
  });

  it('when a body is only an index signature, should suppress it rather than call every document field added', () => {
    // given: an index-signature-only body, which previously yielded zero members
    // when: the document is diffed
    // then: nothing is claimed about that operation
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  [key: string]: unknown;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.filter((entry) => entry.path === '/api/things/{id}')).toEqual([]);
    expect(report.notes.join(' ')).toContain('cannot classify');
  });

  it('when a union member spans two lines, should suppress the interface rather than keep a truncated type', () => {
    // given: a member whose continuation line is the unclassifiable one
    // when: the document is diffed
    // then: no exact line survives, so the truncated first line never becomes a type claim
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface GetThingResponse {',
        '  id: string;',
        '  status: "a"',
        '    | "b";',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.notes.join(' ')).toContain('cannot classify');
  });

  it('when an interface is an intersection alias, should record it as incomplete rather than never seeing it', () => {
    // given: `type X = Base & { ... }`, which no declaration pattern matches
    // when: the document is diffed
    // then: it is recorded, named in a note, and emits no exact line
    write(
      ws().path,
      THING_TYPES,
      [
        'interface BaseEntity {',
        '  id: string;',
        '}',
        'export type GetThingResponse = BaseEntity & {',
        '  name: string;',
        '};',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('GetThingResponse');
    expect(note).toContain('declaration could not be fully parsed');
  });

  it('when a type is an array of inline objects, should suppress it rather than emit a false type-changed', () => {
    // given: `Array<{ ... }>` nests an object without the type text starting with a brace
    // when: the document is diffed
    // then: the interface is incomplete and no line is emitted
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  data: Array<{ a: string }>;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.notes.join(' ')).toContain('nested inline object');
  });

  it('when a response interface name carries no status and the operation has several, should refuse rather than diff against the wrong one', () => {
    // given: a complete GetThingResponse and an operation whose 200 and 404 both have JSON bodies
    // when: the document is diffed
    // then: nothing is emitted for it and the refusal names the interface
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingResponse {', '  id: string;', '  name: string;', '}', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('names no status'));
    expect(note).toContain('GetThingResponse');
    expect(note).toContain('200, 404');
  });

  it('when an interface name ends in Dto, should refuse the pairing rather than assume it describes the request', () => {
    // given: a response-shaped `GetThingDto`, whose suffix names neither side
    // when: the document is diffed
    // then: no exact line is emitted and the refusal explains the suffix
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingDto {', '  id: string;', '  name: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('neither a request nor a response'));
    expect(note).toContain('GetThingDto');
    expect(note).toContain('Dto');
  });

  it('when a request interface pairs with a bodyless operation, should name the pairing that yielded no location', () => {
    // given: a GetThingRequest paired with a GET that declares no requestBody
    // when: the document is diffed
    // then: the silent hole is named rather than swallowed by the operation being skipped
    write(
      ws().path,
      THING_TYPES,
      ['export interface GetThingRequest {', '  id: string;', '}', ''].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('no matching location'));
    expect(note).toContain('GetThingRequest');
    expect(note).toContain('GET /api/things/{id}');
  });
});

describe('parseRecordedInterfaces', () => {
  it('when an interface has nested, optional and Array-typed members, should extract the flat top-level members', () => {
    // given: a recorded interface with a nested object, an optional member and an Array<> type
    // when: the extractor runs
    // then: nested collapses to `object`, `?` becomes `| undefined`, comments are ignored
    const source = [
      'export interface Mixed {',
      '  id: string;',
      '  nickname?: string;',
      '  tags: Array<string>;',
      '  nested: {',
      '    inner: string;',
      '  };',
      '  // a comment: fake_member: string;',
      '}',
      ''
    ].join('\n');

    const parsed = parseRecordedInterfaces(source, 'mixed.ts')[0];

    expect(parsed?.name).toBe('Mixed');
    expect(Object.fromEntries(parsed?.members ?? [])).toEqual({
      id: 'string',
      nickname: 'string | undefined',
      tags: 'Array<string>',
      nested: 'object'
    });
    // The hidden inner shape makes the interface INCOMPLETE, which suppresses
    // its exact lines — a partial member set invents false one-sided fields.
    expect(parsed?.incompleteReason).toContain('nested inline object');
  });

  it('when an interface extends another, should not resolve the inherited members', () => {
    // given: an interface that extends a base declared in the same file
    // when: the extractor runs
    // then: only the declared member is visible — the documented under-report limit
    const source = [
      'interface Base { a: string; }',
      'export interface Child extends Base {',
      '  b: number;',
      '}',
      ''
    ].join('\n');

    const child = parseRecordedInterfaces(source, 'child.ts').find(
      (entry) => entry.name === 'Child'
    );

    expect([...(child?.members.keys() ?? [])]).toEqual(['b']);
    expect(child?.incompleteReason).toContain('extends a base type');
  });
});

describe('normalization helpers', () => {
  it('when two type spellings are equivalent, should normalize them to the same text', () => {
    // given: equivalent spellings of the same type
    // when: normalization runs
    // then: they collapse to one canonical text
    expect(normalizeType('Array<string>')).toBe('string[]');
    expect(normalizeType('string[]')).toBe('string[]');
    expect(normalizeType('string|null')).toBe('string | null');
    expect(normalizeType('  string  |  null ; ')).toBe('string | null');
    expect(normalizeType('Array<A | B>')).toBe('(A | B)[]');
    expect(normalizeType('(A|B)[]')).toBe('(A | B)[]');
  });

  it('when pairing a document operation with a recorded interface, should strip only a trailing response/request suffix', () => {
    // given: the two naming conventions this repo records
    // when: pairing keys are computed
    // then: only the documented suffix strip applies, and verb stripping does not
    expect(pairingKey('GetUserResponse')).toBe('getuser');
    expect(pairingKey('getUser')).toBe('getuser');
    expect(pairingKey('CreateUserRequest')).toBe('createuser');
    expect(pairingKey('GetOrderResponse')).toBe('getorder');
    expect(pairingKey('getUser')).not.toBe(pairingKey('UserResponse'));
  });

  it('when a mock plan records file paths, should extract them from backticks and plain text', () => {
    // given: a mock-plan body with backticked and bare paths
    // when: the paths are extracted
    // then: both survive and duplicates collapse
    const paths = extractMockPlanPaths('see `src/a-api.types.ts` and mock/b.ts for details');

    expect(paths).toEqual(['src/a-api.types.ts', 'mock/b.ts']);
  });

  it('when a TXT handoff carries an API Migration section, should extract only that section endpoint list', () => {
    // given: a handoff with an endpoint table and a trailing unrelated section
    // when: the endpoints are parsed
    // then: only the API Migration rows are returned
    const endpoints = parseHandoffEndpoints(HANDOFF);

    expect(endpoints).toEqual([
      { method: 'get', path: '/api/users/{id}' },
      { method: 'post', path: '/api/users' },
      { method: 'delete', path: '/api/users/{id}' }
    ]);
  });
});
