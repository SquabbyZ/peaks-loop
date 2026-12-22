// tests/unit/services/api-check/api-check-document-branches.test.ts
//
// Branch coverage for `peaks api check` document discovery, resolution, loading
// and the readability refusal: explicit vs discovered paths, the byte cap,
// every wrapped parse error, ambiguous and missing layouts, skipped walk
// directories and depth bound, and incomplete-schema refusal.
//
// Dimensions covered:
//   - behavior:    resolution/loading/refusal decisions
//   - integration: real temp trees through node:fs
//   - render:      wrapped error codes and messages
//   - a11y:        published unevaluable reason codes
//
// Omitted: none.

import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  MAX_API_DOCUMENT_BYTES,
  assertFullyReadable,
  discoverApiDocuments,
  loadCheckedDocument,
  resolveApiCheckDocument
} from '../../../../src/services/api-check/api-check-document.js';
import { ApiCheckInputError } from '../../../../src/services/api-check/api-check-types.js';
import { parseOpenApiDocument } from '../../../../src/services/scan/api-diff-openapi.js';

declareDimensions('tests/unit/services/api-check/api-check-document-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-api-check-doc-'));
  roots.push(root);
  return root;
}

function writeText(root: string, rel: string, text: string): string {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return path;
}

function validDoc(path = '/items', responseSchema: unknown = { type: 'object', properties: {} }) {
  return {
    openapi: '3.0.3',
    info: { title: 'Probe API', version: '1.0.0' },
    paths: {
      [path]: {
        get: {
          responses: {
            '200': {
              description: 'ok',
              content: { 'application/json': { schema: responseSchema } }
            }
          }
        }
      }
    }
  };
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('Scenario: integration — document discovery walks direct prefixes then the tree', () => {
  it('when a root openapi.yaml exists, should return that single absolute candidate', () => {
    // given: a workspace with a root openapi.yaml only
    // when: discovery runs
    // then: the root file resolves as the single absolute candidate
    const root = workspace();
    const file = writeText(root, 'openapi.yaml', 'openapi: 3.0.3\n');
    expect(discoverApiDocuments(root)).toEqual([resolve(file)]);
  });

  it('when matching files are nested, should find the openapi-prefixed and dotted names', () => {
    // given: nested documents named with an openapi prefix and a .openapi suffix, plus a non-doc file
    // when: discovery walks because no direct prefix candidate exists
    // then: both matching markdown-like names are found and the .txt file is ignored
    const root = workspace();
    const prefixed = writeText(root, 'api/v2/OpenAPI-Users.YAML', 'openapi: 3.0.3\n');
    const dotted = writeText(root, 'specs/users.openapi.json', '{}');
    writeText(root, 'specs/notes.txt', 'ignored');
    const found = discoverApiDocuments(root).map((entry) => resolve(entry));
    expect(found).toContain(resolve(prefixed));
    expect(found).toContain(resolve(dotted));
    expect(found).toHaveLength(2);
  });

  it('when candidates sit in skipped or hidden directories or past depth four, should ignore them', () => {
    // given: openapi files under node_modules, migrations, a dot directory and a depth-five tree
    // when: discovery walks with no direct candidate
    // then: none of those paths is discovered
    const root = workspace();
    writeText(root, 'node_modules/openapi.yaml', 'x');
    writeText(root, 'migrations/openapi.yaml', 'x');
    writeText(root, '.hidden/openapi.yaml', 'x');
    writeText(root, 'a/b/c/d/e/openapi.yaml', 'x');
    writeText(root, 'a/b/c/d/openapi.yaml', 'x');
    expect(discoverApiDocuments(root)).toEqual([resolve(join(root, 'a/b/c/d/openapi.yaml'))]);
  });

  it('when the root directory is absent or a directory is named openapi.yaml, should return empty', () => {
    // given: a nonexistent project root and a workspace whose openapi.yaml is a directory
    // when: discovery runs on each
    // then: both degrade to an empty list without throwing
    const missing = join(workspace(), 'does-not-exist');
    expect(discoverApiDocuments(missing)).toEqual([]);
    const root = workspace();
    mkdirSync(join(root, 'openapi.yaml'), { recursive: true });
    expect(discoverApiDocuments(root)).toEqual([]);
  });
});

describe('Scenario: behavior — resolving the document names every refusal', () => {
  it('when no explicit path is given and none exists, should refuse with NO_DOCUMENT_FOUND', () => {
    // given: an empty project root and undefined, empty and blank explicit paths
    // when: resolveApiCheckDocument runs for each spelling
    // then: every spelling lands on the missing-document refusal naming the root
    const root = workspace();
    for (const docPath of [undefined, '', '   ']) {
      const error = catchError(() => resolveApiCheckDocument({ projectRoot: root, docPath }));
      expect(error).toBeInstanceOf(ApiCheckInputError);
      const input = error as ApiCheckInputError;
      expect(input.reason).toBe('NO_DOCUMENT_FOUND');
      expect(input.message).toContain(root);
      expect(input.candidates).toEqual([]);
    }
  });

  it('when an explicit path is missing, should refuse with DOCUMENT_NOT_FOUND', () => {
    // given: an explicit path that does not exist
    // when: resolveApiCheckDocument runs
    // then: the refusal names the missing path and has no candidates
    const root = workspace();
    const missing = join(root, 'missing.yaml');
    const error = catchError(() =>
      resolveApiCheckDocument({ projectRoot: root, docPath: `  ${missing}  ` })
    ) as ApiCheckInputError;
    expect(error).toBeInstanceOf(ApiCheckInputError);
    expect(error.reason).toBe('DOCUMENT_NOT_FOUND');
    expect(error.message).toContain(missing);
    expect(error.candidates).toEqual([]);
  });

  it('when an explicit path exists beside an ambiguous tree, should return the resolved explicit path', () => {
    // given: two discoverable documents and an explicit path naming one of them
    // when: resolveApiCheckDocument runs
    // then: the explicit path wins over discovery
    const root = workspace();
    const rootDoc = writeText(root, 'openapi.yaml', 'x');
    writeText(root, 'docs/openapi.yaml', 'x');
    expect(resolveApiCheckDocument({ projectRoot: root, docPath: rootDoc })).toBe(resolve(rootDoc));
  });

  it('when two documents are discoverable, should refuse with AMBIGUOUS_DOCUMENTS and display paths', () => {
    // given: a root document plus a docs copy
    // when: resolveApiCheckDocument runs without an explicit path
    // then: both project-relative display paths are carried as candidates
    const root = workspace();
    writeText(root, 'openapi.yaml', 'x');
    writeText(root, 'docs/openapi.yaml', 'x');
    const error = catchError(() =>
      resolveApiCheckDocument({ projectRoot: root })
    ) as ApiCheckInputError;
    expect(error).toBeInstanceOf(ApiCheckInputError);
    expect(error.reason).toBe('AMBIGUOUS_DOCUMENTS');
    expect(error.message).toContain('found 2 OpenAPI documents');
    expect(error.candidates).toContain('openapi.yaml');
    expect(error.candidates).toContain('docs/openapi.yaml');
  });

  it('when exactly one document is discoverable, should return it', () => {
    // given: a single docs/openapi.yaml candidate
    // when: resolveApiCheckDocument runs without an explicit path
    // then: the discovered absolute path is returned
    const root = workspace();
    const file = writeText(root, 'docs/openapi.yaml', 'x');
    expect(resolveApiCheckDocument({ projectRoot: root })).toBe(resolve(file));
  });
});

describe('Scenario: integration — loading wraps every reader and parser failure', () => {
  it('when the document is valid JSON or YAML, should return the raw object and parsed document', () => {
    // given: valid OpenAPI documents in JSON and YAML extensions
    // when: loadCheckedDocument runs on each
    // then: both return the object, openapi version, title and one operation
    const root = workspace();
    const jsonFile = writeText(root, 'openapi.json', JSON.stringify(validDoc()));
    const yamlFile = writeText(
      root,
      'openapi.yaml',
      [
        'openapi: 3.0.3',
        'info:',
        '  title: YAML API',
        'paths:',
        '  /y:',
        '    get:',
        '      responses: {}'
      ].join('\n')
    );
    const jsonLoaded = loadCheckedDocument(jsonFile);
    expect(jsonLoaded.parsed.openapi).toBe('3.0.3');
    expect(jsonLoaded.parsed.title).toBe('Probe API');
    expect(jsonLoaded.parsed.operations).toHaveLength(1);
    expect(jsonLoaded.doc).toMatchObject({ openapi: '3.0.3' });
    const yamlLoaded = loadCheckedDocument(yamlFile);
    expect(yamlLoaded.parsed.title).toBe('YAML API');
    expect(yamlLoaded.parsed.operations).toHaveLength(1);
  });

  it('when the file is missing, unparsable, non-object, or invalid OpenAPI, should wrap the reason', () => {
    // given: cases for each reader/parser refusal code
    // when: loadCheckedDocument runs on each
    // then: every case throws API_CHECK_UNEVALUABLE with the wrapped reason
    const root = workspace();
    const cases: Array<{ file: string; reason: string; contains: string }> = [
      {
        file: join(root, 'absent.json'),
        reason: 'UNREADABLE',
        contains: 'cannot read'
      },
      {
        file: writeText(root, 'bad.json', '{not json'),
        reason: 'PARSE_FAILED',
        contains: 'cannot parse'
      },
      {
        file: writeText(root, 'array.json', '[]'),
        reason: 'NOT_AN_OBJECT',
        contains: 'did not parse to an object'
      },
      {
        file: writeText(root, 'old.json', JSON.stringify({ openapi: '2.0', paths: {} })),
        reason: 'NOT_OPENAPI_3',
        contains: 'not an OpenAPI 3.x document'
      },
      {
        file: writeText(root, 'nopaths.json', JSON.stringify({ openapi: '3.0.0' })),
        reason: 'NO_PATHS',
        contains: 'no `paths` object'
      },
      {
        file: writeText(root, 'noops.json', JSON.stringify({ openapi: '3.0.0', paths: {} })),
        reason: 'NO_OPERATIONS',
        contains: 'declares no operations'
      }
    ];
    for (const item of cases) {
      const error = catchError(() => loadCheckedDocument(item.file)) as ApiCheckInputError;
      expect(error, item.reason).toBeInstanceOf(ApiCheckInputError);
      expect(error.code, item.reason).toBe('API_CHECK_UNEVALUABLE');
      expect(error.reason, item.reason).toBe(item.reason);
      expect(error.message, item.reason).toContain(item.contains);
    }
  });

  it('when a document exceeds the byte cap, should refuse with DOCUMENT_TOO_LARGE before reading it', () => {
    // given: a file whose stat size is one byte above MAX_API_DOCUMENT_BYTES
    // when: loadCheckedDocument runs
    // then: the cap refusal is wrapped as an unevaluable input error
    const root = workspace();
    const file = writeText(root, 'openapi.json', '{}');
    truncateSync(file, MAX_API_DOCUMENT_BYTES + 1);
    const error = catchError(() => loadCheckedDocument(file)) as ApiCheckInputError;
    expect(error).toBeInstanceOf(ApiCheckInputError);
    expect(error.reason).toBe('DOCUMENT_TOO_LARGE');
    expect(error.message).toContain(`${MAX_API_DOCUMENT_BYTES}-byte document cap`);
  });
});

describe('Scenario: behavior — assertFullyReadable refuses partially read locations', () => {
  it('when every operation is fully readable, should not throw', () => {
    // given: a valid readable document
    // when: assertFullyReadable runs after parsing
    // then: it returns without throwing
    const doc = validDoc();
    const parsed = parseOpenApiDocument('openapi.json', doc);
    expect(() => assertFullyReadable(parsed, 'openapi.json', 'checked')).not.toThrow();
  });

  it('when a later operation has a composition issue, should throw naming method, path and location', () => {
    // given: one readable operation followed by one whose response uses allOf
    // when: assertFullyReadable runs
    // then: the refusal identifies the second operation and its location issue
    const doc = {
      openapi: '3.0.3',
      paths: {
        '/ok': {
          get: {
            responses: {
              '200': {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: { type: 'object', properties: { id: { type: 'string' } } }
                  }
                }
              }
            }
          }
        },
        '/bad': {
          post: {
            responses: {
              '200': {
                description: 'bad',
                content: {
                  'application/json': {
                    schema: {
                      allOf: [{ type: 'object', properties: { id: { type: 'string' } } }]
                    }
                  }
                }
              }
            }
          }
        }
      }
    };
    const parsed = parseOpenApiDocument('openapi.json', doc);
    expect(parsed.operations).toHaveLength(2);
    const error = catchError(() =>
      assertFullyReadable(parsed, 'openapi.json', 'checked')
    ) as ApiCheckInputError;
    expect(error).toBeInstanceOf(ApiCheckInputError);
    expect(error.reason).toBe('INCOMPLETE_SCHEMA_READ');
    expect(error.message).toContain('openapi.json cannot be checked: POST /bad response.200');
    expect(error.message).toContain('allOf');
  });
});
