// tests/unit/services/scan/api-diff-service-diff.test.ts
//
// Endpoint/field diffing and the exactness-repair cases, split out of
// api-diff-service.test.ts (5.0.7). Every case is moved verbatim.
//
// Dimensions covered: behavior (diff rules), integration (real tmp workspace).
// Omitted: render (text rendering lives in the proven file), a11y (no
// human-facing surface).

import { copyFileSync, mkdirSync } from 'node:fs';
import { join, sep } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  HANDOFF,
  JSON_DOC,
  THINGS_DOC,
  THING_TYPES,
  YAML_DOC,
  seedRecordedSources,
  write
} from './_api-diff-fixtures.js';
import {
  diffApiDocument,
  parseRecordedInterfaces,
  toDisplayPath
} from '../../../../src/services/scan/api-diff-service.js';

declareDimensions(
  'tests/unit/services/scan/api-diff-service-diff.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'text rendering is exercised in the proven file' },
    { dim: 'a11y', reason: 'no human-facing surface' }
  ]
);

describe('diffApiDocument', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-');
  beforeEach(() => {
    seedRecordedSources(ws());
  });

  it('when the document is OpenAPI 3.x JSON, should diff endpoints both ways against the recorded endpoint list', () => {
    // given: an OpenAPI 3.0.3 fixture and a handoff recording three endpoints
    // when: the document is diffed
    // then: the endpoint the handoff lacks is ADDED and the one the document lacks is REMOVED
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    expect(report.document.operationCount).toBe(3);
    expect(report.sources.recordedEndpoints).toBe(3);
    expect(report.exact.endpoints).toEqual([
      { confidence: 'exact', kind: 'added', method: 'get', path: '/api/legacy/users' },
      { confidence: 'exact', kind: 'removed', method: 'delete', path: '/api/users/{id}' }
    ]);
  });

  it('when a field type differs between the document and a recorded interface, should report CHANGED with before and after', () => {
    // given: the recorded GetUserResponse declares `email: string`, the document declares it nullable
    // when: the document is diffed
    // then: the field appears as a type change, recorded -> document
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    expect(
      report.exact.fields.find(
        (entry) => entry.after.field === 'email' && entry.location === 'response.200'
      )
    ).toEqual({
      confidence: 'exact',
      kind: 'changed',
      via: 'type-changed',
      method: 'get',
      path: '/api/users/{id}',
      location: 'response.200',
      before: { field: 'email', type: 'string' },
      after: { field: 'email', type: 'string | null' }
    });
  });

  it('when a field is renamed between the document and a recorded interface, should report CHANGED with the old name before the new one', () => {
    // given: the recorded interface has `displayName`, the document has `display_name`, both `string`
    // when: the document is diffed
    // then: the rename is one CHANGED entry carrying old -> new
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    expect(report.exact.fields.find((entry) => entry.via === 'renamed')).toEqual({
      confidence: 'exact',
      kind: 'changed',
      via: 'renamed',
      method: 'get',
      path: '/api/users/{id}',
      location: 'response.200',
      before: { field: 'displayName', type: 'string' },
      after: { field: 'display_name', type: 'string' }
    });
  });

  it('when a field exists on only one side, should report it as added or removed rather than staying silent', () => {
    // given: the document adds `timezone` to the request body and the recording adds `legacy_opt_in`
    // when: the document is diffed
    // then: both one-sided fields surface as exact changes
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    expect(report.exact.fields.find((entry) => entry.after.field === 'timezone')).toMatchObject({
      via: 'added-in-document',
      before: { field: 'timezone', type: '(absent)' },
      after: { field: 'timezone', type: 'string' }
    });
    expect(
      report.exact.fields.find((entry) => entry.before.field === 'legacy_opt_in')
    ).toMatchObject({
      via: 'removed-from-document',
      after: { field: 'legacy_opt_in', type: '(absent)' }
    });
  });

  it('when the document is OpenAPI 3.1 YAML with a $ref schema, should resolve the reference and diff it', () => {
    // given: a YAML fixture whose response schema is `#/components/schemas/Order`
    // when: the document is diffed
    // then: the ref resolves, the 3.1 nullable union survives, and Array<T> matches T[]
    const report = diffApiDocument({ projectRoot: ws().path, docPath: YAML_DOC });

    expect(report.document.openapi).toBe('3.1.0');
    expect(report.document.title).toBe('Orders API');
    expect(report.exact.fields.find((entry) => entry.after.field === 'note')?.after.type).toBe(
      'string | null'
    );
    expect(report.exact.fields.some((entry) => entry.after.field === 'tags')).toBe(false);
  });

  it('when fields genuinely changed, should candidate-grep exactly the changed names and nothing else', () => {
    // given: the seeded project, whose diff changes some fields and leaves others untouched
    // when: the document is diffed
    // then: only changed/added/removed names are candidates, and unchanged fields are never grepped
    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    const changed = new Set([
      'email',
      'displayName',
      'display_name',
      'expand',
      'timezone',
      'legacy_opt_in'
    ]);
    const names = report.candidates.map((entry) => entry.name);

    expect(names.length).toBeGreaterThan(0);
    expect(names.every((name) => changed.has(name))).toBe(true);
    expect(names).not.toContain('nickname');
    expect(names).not.toContain('id');
    expect(report.candidates.every((entry) => entry.confidence === 'candidate')).toBe(true);
    // the new spelling is grepped where the code will have to change…
    expect(report.candidates.find((entry) => entry.name === 'display_name')?.hits).toContainEqual({
      file: 'src/services/user-service.ts',
      line: 2
    });
    // …and the recorded (old) spelling too, because the current code still says it
    expect(report.candidates.find((entry) => entry.name === 'displayName')?.hits).toContainEqual({
      file: 'src/services/types/user-api.types.ts',
      line: 3
    });
  });

  it('when no recorded interface was parsed, should emit no candidates and say change-site lookup needs a recorded side', () => {
    // given: a project root with no .peaks tree and no recorded interfaces
    // when: the document is diffed against that empty root
    // then: the candidate section is empty and the reason is stated
    const bare = join(ws().path, 'bare');
    mkdirSync(bare, { recursive: true });

    const report = diffApiDocument({ projectRoot: bare, docPath: JSON_DOC });

    expect(report.candidates).toEqual([]);
    expect(report.notes).toContain(
      'no candidate change-sites: change-site lookup needs a parsed recorded interface to know what changed.'
    );
  });

  it('when the document lives inside the project, should not report the document as a candidate change-site', () => {
    // given: the OpenAPI document copied into the project root
    // when: the document is diffed against its own project
    // then: the document is the input, not a change site, so it never appears in the candidate hits
    const localDoc = join(ws().path, 'swagger.json');
    copyFileSync(JSON_DOC, localDoc);

    const report = diffApiDocument({ projectRoot: ws().path, docPath: localDoc });

    const hitFiles = report.candidates.flatMap((entry) => entry.hits.map((hit) => hit.file));
    expect(hitFiles).not.toContain('swagger.json');
    expect(report.candidates.map((entry) => entry.name)).toContain('display_name');
  });

  it('when the doc path is relative, should resolve it against CWD rather than re-rooting it under --project', () => {
    // given: a document one level below a project root that is not the CWD
    // when: the path is given relative to CWD while --project points into it
    // then: it resolves against CWD — nothing is doubled and the document is found
    const consumer = join(ws().path, 'consumer');
    mkdirSync(join(consumer, 'docs'), { recursive: true });
    copyFileSync(JSON_DOC, join(consumer, 'docs', 'users-api.json'));

    const report = diffApiDocument({
      projectRoot: consumer,
      docPath: 'consumer/docs/users-api.json'
    });

    expect(report.document.operationCount).toBe(3);
    expect(report.document.file).toBe('docs/users-api.json');
  });

  it('when the doc path is absolute, should use it as given regardless of --project', () => {
    // given: an absolute document path and an unrelated project root
    // when: the document is diffed
    // then: the absolute path is used as-is
    const unrelated = join(ws().path, 'unrelated');
    mkdirSync(unrelated, { recursive: true });

    const report = diffApiDocument({ projectRoot: unrelated, docPath: JSON_DOC });

    expect(report.document.operationCount).toBe(3);
    expect(report.document.file).toBe(JSON_DOC.split(sep).join('/'));
  });

  it('when a recorded interface pairs with no operation, should name the convention, the operationIds and the unpaired interfaces', () => {
    // given: a recorded interface set whose names share no key with this document's operationIds
    // when: the YAML document (operationId `getOrder`) is diffed
    // then: the note is self-sufficient — convention, both sides, and the derived example
    write(ws().path, 'src/services/types/order-api.types.ts', '');
    const report = diffApiDocument({ projectRoot: ws().path, docPath: YAML_DOC });

    const note = report.notes.find((entry) => entry.includes('paired with a document operation'));
    expect(note).toBeDefined();
    expect(note).toContain(
      'operationId `getOrder` would pair with an interface named `GetOrderResponse`'
    );
    expect(note).toContain('Document operationIds: getOrder');
    expect(note).toContain('Unpaired interfaces: GetUserResponse, CreateUserRequest');
    expect(report.exact.fields).toEqual([]);
  });

  it('when a recorded source is absent, should name it in the notes instead of reporting nothing', () => {
    // given: a project root with no .peaks tree and no recorded interfaces
    // when: the document is diffed against that empty root
    // then: every missing source is named, the mandatory footer survives, and the parsed document is still reported
    const bare = join(ws().path, 'bare');
    mkdirSync(bare, { recursive: true });

    const report = diffApiDocument({ projectRoot: bare, docPath: JSON_DOC });

    expect(report.exact.endpoints).toEqual([]);
    expect(report.exact.fields).toEqual([]);
    expect(report.sources.mockPlan).toBeNull();
    expect(report.sources.handoff).toBeNull();
    expect(report.sources.interfaceFiles).toEqual([]);
    expect(report.notes.join(' ')).toContain('no recorded interfaces found');
    expect(report.notes.join(' ')).toContain('no mock-plan.md found');
    expect(report.notes.join(' ')).toContain('no TXT handoff');
    expect(report.notDetectable).toHaveLength(3);
    expect(report.document.operationCount).toBe(3);
  });
});

describe('exactness repair', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-diff-exact-');
  beforeEach(() => {
    seedRecordedSources(ws());
  });

  it('when a request interface pairs with an operation, should diff it against the requestBody only and never a response location', () => {
    // given: a POST with both a requestBody and a 200 response body, and only a ...Request interface recorded
    // when: the document is diffed
    // then: unchanged request fields produce no line at all, and nothing is reported at a response location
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

    expect(report.exact.fields.filter((entry) => entry.path === '/api/things')).toEqual([]);
    expect(report.exact.fields.some((entry) => entry.location.startsWith('response.'))).toBe(false);
    expect(
      report.exact.fields.some(
        (entry) => entry.before.field === 'email' || entry.after.field === 'email'
      )
    ).toBe(false);
  });

  it('when a request field is renamed, should report it at the request location where the Request interface belongs', () => {
    // given: the recorded request member is spelled `emailAddress`, the document says `email`
    // when: the document is diffed
    // then: the rename is reported at the requestBody location, proving role-matched pairing
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface CreateThingRequest {',
        '  emailAddress: string;',
        '  nickname: string;',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.find((entry) => entry.via === 'renamed')).toMatchObject({
      location: 'request',
      method: 'post',
      path: '/api/things',
      before: { field: 'emailAddress', type: 'string' },
      after: { field: 'email', type: 'string' }
    });
  });

  it('when a recorded interface extends a base type, should suppress every exact line for it and say why', () => {
    // given: GetThingResponse extends an unresolvable base that carries `id` and `createdAt`
    // when: the document is diffed
    // then: no field line is emitted for that operation, and the note names the interface and the reason
    write(
      ws().path,
      THING_TYPES,
      [
        'interface BaseEntity {',
        '  id: string;',
        '  createdAt: string;',
        '}',
        'export interface GetThingResponse extends BaseEntity {',
        '  name: string;',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('GetThingResponse');
    expect(note).toContain('extends a base type');
  });

  it('when a member type holds a brace inside a string literal, should count braces string-aware and keep reading the file', () => {
    // given: a string literal containing a brace, before a following member and a following interface
    // when: the extractor runs
    // then: brace counting ignores string contents, so neither member nor file is swallowed
    const source = [
      'export interface Template {',
      "  tpl: '{';",
      '  after: string;',
      '}',
      'export interface Later {',
      '  tail: number;',
      '}',
      ''
    ].join('\n');

    const parsed = parseRecordedInterfaces(source, 'tpl.ts');

    expect(parsed.map((entry) => entry.name)).toEqual(['Template', 'Later']);
    expect(Object.fromEntries(parsed[0]!.members)).toEqual({ tpl: "'{'", after: 'string' });
    expect(parsed[0]!.incompleteReason).toBeNull();
    expect(Object.fromEntries(parsed[1]!.members)).toEqual({ tail: 'number' });
  });

  it('when an interface body is written on one line, should mark it incomplete rather than calling every field added', () => {
    // given: a single-line `type X = { ... }` body the line-based extractor cannot read
    // when: the document is diffed
    // then: its exact lines are suppressed and the note says why
    write(
      ws().path,
      THING_TYPES,
      ['export type GetThingResponse = { id: string; name: string; createdAt: string; }', ''].join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    expect(report.notes.join(' ')).toContain('GetThingResponse');
    expect(report.notes.join(' ')).toContain('single line');
  });

  it('when a recorded interface has a nested inline object, should suppress its exact lines and name the reason', () => {
    // given: GetThingResponse whose only member is an inline object with hidden inner fields
    // when: the document is diffed
    // then: nothing is claimed about that operation, and the note explains the invisible shape
    write(
      ws().path,
      THING_TYPES,
      [
        'export interface GetThingResponse {',
        '  data: {',
        '    inner: string;',
        '  };',
        '}',
        ''
      ].join('\n')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: THINGS_DOC });

    expect(report.exact.fields.some((entry) => entry.path === '/api/things/{id}')).toBe(false);
    const note = report.notes.find((entry) => entry.includes('not fully readable'));
    expect(note).toContain('GetThingResponse');
    expect(note).toContain('nested inline object');
  });

  it('when the handoff spells a path parameter with a colon, should treat it as the same endpoint', () => {
    // given: a handoff recording `GET /api/users/:id` where the document says `{id}`
    // when: the document is diffed
    // then: the endpoint is not reported as an exact ADDED + REMOVED pair
    write(
      ws().path,
      '.peaks/_runtime/2026-01-01-session-aaaa/txt/handoff.md',
      HANDOFF.replaceAll('{id}', ':id')
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    const userEndpoints = report.exact.endpoints.filter((entry) =>
      entry.path.includes('/api/users/')
    );
    expect(userEndpoints).toHaveLength(1);
    expect(userEndpoints[0]).toMatchObject({ kind: 'removed', method: 'delete' });
  });

  it('when a project root is a string prefix of a sibling directory, should not render the sibling as if it were inside', () => {
    // given: a root of `<ws>/x` and a file at `<ws>/x-archive/docs/api.json`
    // when: display paths are computed
    // then: the sibling is not mistaken for a child of the root
    const root = join(ws().path, 'x');
    const sibling = join(ws().path, 'x-archive', 'docs', 'api.json');

    expect(toDisplayPath(root, sibling)).toBe(sibling.split(sep).join('/'));
    expect(toDisplayPath(root, join(root, 'docs', 'api.json'))).toBe('docs/api.json');
  });

  it('when a changed name has more hits than the cap, should say the hit list is an example rather than the full set', () => {
    // given: a changed field name repeated on more lines than the per-name hit cap
    // when: the document is diffed
    // then: the hit list is capped AND a note says it is capped
    write(
      ws().path,
      'src/many.ts',
      Array.from({ length: 8 }, (_value, index) => `export const k${index} = 'display_name';`).join(
        '\n'
      )
    );

    const report = diffApiDocument({ projectRoot: ws().path, docPath: JSON_DOC });

    const mention = report.candidates.find((entry) => entry.name === 'display_name');
    expect(mention?.hits).toHaveLength(5);
    expect(report.notes.some((note) => note.includes('candidate hits are capped per name'))).toBe(
      true
    );
  });
});
