// tests/unit/services/scan/api-diff-openapi-document.test.ts
//
// Branch coverage for document-level OpenAPI parsing: validation errors,
// operation enumeration, parameters, request bodies, responses and the
// resulting parsed-document shapes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { ApiDiffInputError } from '../../../../src/services/scan/api-diff-types.js';
import { parseOpenApiDocument } from '../../../../src/services/scan/api-diff-openapi.js';

declareDimensions('tests/unit/services/scan/api-diff-openapi-document.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

function captureError(fn: () => unknown): ApiDiffInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiDiffInputError) return error;
    throw error;
  }
  throw new Error('expected ApiDiffInputError to be thrown');
}

function asObject(map: Map<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(map ?? new Map<string, string>());
}

describe('integration — document validation and operation enumeration', () => {
  it('when the openapi version is missing or not 3.x, should raise NOT_OPENAPI_3 with the found value', () => {
    // given: docs missing openapi, with a numeric version and with a 2.x string
    // when: each is parsed
    // then: the error code and found-value rendering name what was seen
    const missing = captureError(() => parseOpenApiDocument('a.json', { paths: {} }));
    const numeric = captureError(() => parseOpenApiDocument('b.json', { openapi: 3, paths: {} }));
    const old = captureError(() => parseOpenApiDocument('c.json', { openapi: '2.0', paths: {} }));
    expect(missing.code).toBe('NOT_OPENAPI_3');
    expect(missing.message).toContain('a.json');
    expect(missing.message).toContain('found nothing');
    expect(numeric.message).toContain('found 3');
    expect(old.message).toContain('found "2.0"');
  });

  it('when the openapi version is 3.x with surrounding whitespace, should accept it', () => {
    // given: an openapi string with leading and trailing spaces
    // when: the document is parsed
    // then: the trimmed version passes validation
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '  3.1.0  ',
      paths: { '/x': { get: {} } }
    });
    expect(parsed.openapi).toBe('  3.1.0  ');
    expect(parsed.operations).toHaveLength(1);
  });

  it('when paths is missing or not an object, should raise NO_PATHS', () => {
    // given: docs with no paths, array paths and null paths
    // when: each is parsed
    // then: every non-record paths value raises NO_PATHS naming the version
    const missing = captureError(() => parseOpenApiDocument('a.json', { openapi: '3.0.0' }));
    const array = captureError(() =>
      parseOpenApiDocument('b.json', { openapi: '3.0.0', paths: [] })
    );
    const nullPaths = captureError(() =>
      parseOpenApiDocument('c.json', { openapi: '3.0.0', paths: null })
    );
    expect(missing.code).toBe('NO_PATHS');
    expect(missing.message).toContain('openapi 3.0.0');
    expect(array.code).toBe('NO_PATHS');
    expect(nullPaths.code).toBe('NO_PATHS');
  });

  it('when paths declare no readable operations, should raise NO_OPERATIONS', () => {
    // given: empty paths, a path with no methods, and paths with null/non-record entries
    // when: each is parsed
    // then: every case refuses to print an empty diff
    const empty = captureError(() =>
      parseOpenApiDocument('a.json', { openapi: '3.0.0', paths: {} })
    );
    const noMethods = captureError(() =>
      parseOpenApiDocument('b.json', { openapi: '3.0.0', paths: { '/x': {} } })
    );
    const junk = captureError(() =>
      parseOpenApiDocument('c.json', {
        openapi: '3.0.0',
        paths: { '/a': null, '/b': 'not-a-path-item', '/c': { get: 'not-an-operation' } }
      })
    );
    expect(empty.code).toBe('NO_OPERATIONS');
    expect(empty.message).toContain('declares no operations');
    expect(noMethods.code).toBe('NO_OPERATIONS');
    expect(junk.code).toBe('NO_OPERATIONS');
  });

  it('when a path item is a $ref, should dereference it and enumerate its operations under the alias path', () => {
    // given: a path alias referencing a top-level definition carrying a get
    // when: the document is parsed
    // then: the operation is reported under the alias path
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      defs: { real: { get: { responses: {} } } },
      paths: { '/alias': { $ref: '#/defs/real' } }
    });
    expect(parsed.operations).toHaveLength(1);
    expect(parsed.operations[0]).toMatchObject({ method: 'get', path: '/alias' });
  });

  it('when a path item declares several HTTP methods and non-method keys, should enumerate only the methods', () => {
    // given: a path item with get, post, patch and a summary plus a custom key
    // when: the document is parsed
    // then: the three methods are collected and the non-method keys are ignored
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/multi': {
          summary: 'ignored',
          'x-custom': { get: {} },
          get: {},
          post: {},
          patch: {}
        }
      }
    });
    expect(parsed.operations.map((op) => op.method)).toEqual(['get', 'post', 'patch']);
  });

  it('when info title is a string, should carry it; when it is absent or non-string, should omit it', () => {
    // given: docs with a string title, a numeric title, string info and no info
    // when: each is parsed
    // then: only the string title appears on the parsed document
    const titled = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      info: { title: 'My API' },
      paths: { '/x': { get: {} } }
    });
    const numeric = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      info: { title: 42 },
      paths: { '/x': { get: {} } }
    });
    const stringInfo = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      info: 'not-a-record',
      paths: { '/x': { get: {} } }
    });
    const absent = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/x': { get: {} } }
    });
    expect(titled.title).toBe('My API');
    expect(numeric.title).toBeUndefined();
    expect('title' in numeric).toBe(false);
    expect(stringInfo.title).toBeUndefined();
    expect(absent.title).toBeUndefined();
  });
});

describe('behavior — parameters, request bodies and responses', () => {
  it('when shared and own parameters are present, should merge path and query params and ignore invalid ones', () => {
    // given: path-level path params plus operation query params and invalid entries
    // when: the document is parsed
    // then: only path/query parameters with string names land in their buckets
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/items/{id}': {
          parameters: [
            { in: 'path', name: 'id', schema: { type: 'integer' } },
            { in: 'header', name: 'X-Trace', schema: { type: 'string' } }
          ],
          get: {
            parameters: [
              null,
              { in: 'query', name: 'q', schema: { type: 'string' } },
              { in: 'query', name: 7, schema: { type: 'string' } },
              { in: 'query', name: 'q2' }
            ],
            responses: {}
          }
        }
      }
    });
    const operation = parsed.operations[0]!;
    expect(asObject(operation.locations.get('pathParams'))).toEqual({ id: 'number' });
    expect(asObject(operation.locations.get('queryParams'))).toEqual({
      q: 'string',
      q2: 'unknown'
    });
  });

  it('when parameters is not an array, should treat it as no parameters', () => {
    // given: path-level and operation-level parameters strings
    // when: the document is parsed
    // then: no parameter buckets are created
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/x': {
          parameters: 'bad',
          get: { parameters: { in: 'query', name: 'q' }, responses: {} }
        }
      }
    });
    expect(parsed.operations[0]?.locations.size).toBe(0);
  });

  it('when a request body uses application/xml, should read the first media type', () => {
    // given: a requestBody whose only content is application/xml with a schema
    // when: the document is parsed
    // then: the fallback media entry supplies the request fields
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/x': {
          post: {
            requestBody: {
              content: {
                'application/xml': {
                  schema: {
                    type: 'object',
                    required: ['name'],
                    properties: { name: { type: 'string' } }
                  }
                }
              }
            },
            responses: {}
          }
        }
      }
    });
    expect(asObject(parsed.operations[0]?.locations.get('request'))).toEqual({ name: 'string' });
  });

  it('when application/json is present beside another media type, should prefer application/json', () => {
    // given: request content with both xml and json schemas
    // when: the document is parsed
    // then: the json schema wins
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/x': {
          post: {
            requestBody: {
              content: {
                'application/xml': {
                  schema: { type: 'object', properties: { wrong: { type: 'string' } } }
                },
                'application/json': {
                  schema: { type: 'object', properties: { right: { type: 'integer' } } }
                }
              }
            },
            responses: {}
          }
        }
      }
    });
    expect(asObject(parsed.operations[0]?.locations.get('request'))).toEqual({
      right: 'number | undefined'
    });
  });

  it('when requestBody is absent, non-record or carries no schema, should record no request location', () => {
    // given: operations with a string requestBody, empty content and a schema-less media entry
    // when: each is parsed
    // then: none creates a request location
    const stringBody = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/a': { post: { requestBody: 'bad', responses: {} } } }
    });
    const emptyContent = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/b': { post: { requestBody: { content: {} }, responses: {} } } }
    });
    const noSchema = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/c': {
          post: {
            requestBody: { content: { 'application/json': { example: 1 } } },
            responses: {}
          }
        }
      }
    });
    expect(stringBody.operations[0]?.locations.has('request')).toBe(false);
    expect(emptyContent.operations[0]?.locations.has('request')).toBe(false);
    expect(noSchema.operations[0]?.locations.has('request')).toBe(false);
  });

  it('when responses contain invalid and schema-less entries, should record only readable response schemas', () => {
    // given: responses with null, an empty response, a non-record content and a valid 202
    // when: the operation is parsed
    // then: only response.202 is recorded
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: {
        '/x': {
          get: {
            responses: {
              '200': null,
              '201': {},
              '202': {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      required: ['ok'],
                      properties: { ok: { type: 'boolean' } }
                    }
                  }
                }
              },
              '203': { content: 'not-a-record' }
            }
          }
        }
      }
    });
    const operation = parsed.operations[0]!;
    expect([...operation.locations.keys()]).toEqual(['response.202']);
    expect(asObject(operation.locations.get('response.202'))).toEqual({ ok: 'boolean' });
  });

  it('when responses is not a record, should record no response locations', () => {
    // given: an operation whose responses field is an array
    // when: the document is parsed
    // then: the responses loop is skipped
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/x': { get: { responses: [] } } }
    });
    expect(parsed.operations[0]?.locations.size).toBe(0);
  });

  it('when operationId is a string or a non-string, should include or omit the optional field', () => {
    // given: operations with a string operationId, a numeric one and none
    // when: each is parsed
    // then: only the string operationId appears on the parsed operation
    const stringId = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/a': { get: { operationId: 'getA', responses: {} } } }
    });
    const numericId = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/b': { get: { operationId: 42, responses: {} } } }
    });
    const noId = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/c': { get: { responses: {} } } }
    });
    expect(stringId.operations[0]?.operationId).toBe('getA');
    expect(numericId.operations[0]?.operationId).toBeUndefined();
    expect('operationId' in (numericId.operations[0] ?? {})).toBe(false);
    expect(noId.operations[0]?.operationId).toBeUndefined();
  });
});

describe('render — parsed document and operation map shapes', () => {
  it('when a document is parsed, should return openapi, optional title and operations array', () => {
    // given: a minimal document with one get operation
    // when: parseOpenApiDocument returns
    // then: the top-level shape carries openapi and operations
    const parsed = parseOpenApiDocument('doc.json', {
      openapi: '3.0.0',
      paths: { '/x': { get: {} } }
    });
    expect(Object.keys(parsed).sort()).toEqual(['openapi', 'operations']);
    expect(parsed.openapi).toBe('3.0.0');
    expect(parsed.operations[0]?.locations).toBeInstanceOf(Map);
    expect(parsed.operations[0]?.locationIssues).toBeInstanceOf(Map);
  });
});

describe('a11y — error messages name the file and the reason', () => {
  it('when validation fails, should state the file path and the actionable refusal', () => {
    // given: a non-OpenAPI document at a named path
    // when: the error message is rendered
    // then: it names the file and explains what was expected
    const error = captureError(() =>
      parseOpenApiDocument('docs/thing.json', { openapi: '2.0', paths: {} })
    );
    expect(error.name).toBe('ApiDiffInputError');
    expect(error.message).toContain('docs/thing.json');
    expect(error.message).toContain('expected a top-level `openapi: 3.x` string');
  });

  it('when no operations are declared, should explain that an empty diff is refused', () => {
    // given: an OpenAPI 3 document with empty paths
    // when: the error message is rendered
    // then: it refuses to print an empty diff and names the file
    const error = captureError(() =>
      parseOpenApiDocument('docs/empty.json', { openapi: '3.0.0', paths: {} })
    );
    expect(error.message).toContain('docs/empty.json');
    expect(error.message).toContain('refusing to print an empty diff');
  });
});
