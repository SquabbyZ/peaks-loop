// tests/unit/services/api-check/api-check-rules-error-codes.test.ts
//
// Branch coverage for the error.code stability rule API003: skip conditions,
// non-enum/empty-enum schemas, $ref resolution and SCREAMING_SNAKE_CASE
// validation.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { ruleErrorCodes } from '../../../../src/services/api-check/api-check-rules-response.js';

declareDimensions(
  'tests/unit/services/api-check/api-check-rules-error-codes.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'rules inspect in-memory OpenAPI documents; no filesystem or process boundary'
    },
    {
      dim: 'a11y',
      reason: 'violations are structured records; human wording is asserted under render'
    }
  ]
);

type Json = Record<string, unknown>;

function doc(paths: unknown, extra: Json = {}): Json {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    paths,
    ...extra
  };
}

function jsonResponse(schema: unknown, extra: Json = {}): Json {
  return {
    description: 'ok',
    content: { 'application/json': { schema } },
    ...extra
  };
}

describe('Scenario: behavior — API003 error.code enum rules', () => {
  it('when an error response has no readable error property, should skip it', () => {
    // given: error responses without content, without error, with a non-record error, and a success response
    // when: ruleErrorCodes runs
    // then: nothing is reported for any of them
    const violations = ruleErrorCodes(
      doc({
        '/v1/a': { get: { responses: { '400': { description: 'no content' } } } },
        '/v1/b': {
          get: {
            responses: {
              '404': jsonResponse({ type: 'object', properties: { other: {} } })
            }
          }
        },
        '/v1/c': {
          get: {
            responses: {
              '500': jsonResponse({ type: 'object', properties: { error: 'bad' } })
            }
          }
        },
        '/v1/d': {
          get: {
            responses: {
              '200': jsonResponse({
                type: 'object',
                properties: {
                  error: { type: 'object', properties: { code: { type: 'string' } } }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when error.code is not an enum or is an empty enum, should report not-fixed-enum', () => {
    // given: code schemas that are a plain string, an empty enum and a non-array enum
    // when: ruleErrorCodes runs
    // then: each reports the not-a-fixed-enum message
    const codeSchemas: unknown[] = [{ type: 'string' }, { enum: [] }, { enum: 'NOT_ARRAY' }];
    for (const codeSchema of codeSchemas) {
      const violations = ruleErrorCodes(
        doc({
          '/v1/items': {
            get: {
              responses: {
                '400': jsonResponse({
                  type: 'object',
                  properties: {
                    error: { type: 'object', properties: { code: codeSchema } }
                  }
                })
              }
            }
          }
        })
      );
      expect(violations).toHaveLength(1);
      expect(violations[0]?.message).toBe('error.code is not a fixed enum');
      expect(violations[0]?.location).toBe('GET /v1/items 400');
    }
  });

  it('when error property has no code field, should skip the response', () => {
    // given: an error object schema with no code property and one with no properties
    // when: ruleErrorCodes runs
    // then: neither response is reported
    const violations = ruleErrorCodes(
      doc({
        '/v1/items': {
          get: {
            responses: {
              '400': jsonResponse({
                type: 'object',
                properties: { error: { type: 'object', properties: {} } }
              }),
              '401': jsonResponse({
                type: 'object',
                properties: { error: { type: 'object' } }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when error.code is a non-record schema, should report not-fixed-enum', () => {
    // given: error.code declared as the string "CODE" rather than a schema object
    // when: ruleErrorCodes runs
    // then: the missing schema shape still reports not-a-fixed-enum
    const violations = ruleErrorCodes(
      doc({
        '/v1/items': {
          get: {
            responses: {
              '422': jsonResponse({
                type: 'object',
                properties: { error: { type: 'object', properties: { code: 'CODE' } } }
              })
            }
          }
        }
      })
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toBe('error.code is not a fixed enum');
  });

  it('when error.code enum values are all SCREAMING_SNAKE_CASE, should pass', () => {
    // given: an enum of stable codes resolved through a $ref
    // when: ruleErrorCodes runs
    // then: no violation is reported
    const violations = ruleErrorCodes(
      doc(
        {
          '/v1/items': {
            get: {
              responses: {
                '409': jsonResponse({
                  type: 'object',
                  properties: {
                    error: {
                      type: 'object',
                      properties: { code: { $ref: '#/components/schemas/Code' } }
                    }
                  }
                })
              }
            }
          }
        },
        { components: { schemas: { Code: { enum: ['CONFLICT', 'BAD_REQUEST_2'] } } } }
      )
    );
    expect(violations).toEqual([]);
  });

  it('when error.code enum mixes lower-case or non-string values, should report instability', () => {
    // given: enum values that are lower-case or numeric
    // when: ruleErrorCodes runs on each
    // then: each reports the non SCREAMING_SNAKE_CASE message
    const enums: unknown[] = [['conflict'], ['OK', 2], ['lower']];
    for (const values of enums) {
      const violations = ruleErrorCodes(
        doc({
          '/v1/items': {
            delete: {
              responses: {
                '403': jsonResponse({
                  type: 'object',
                  properties: {
                    error: {
                      type: 'object',
                      properties: { code: { type: 'string', enum: values } }
                    }
                  }
                })
              }
            }
          }
        })
      );
      expect(violations).toHaveLength(1);
      expect(violations[0]?.message).toBe(
        'error.code enum contains a non SCREAMING_SNAKE_CASE value'
      );
      expect(violations[0]?.location).toBe('DELETE /v1/items 403');
    }
  });

  it('when error.code is an enum with a lower-case variant later, should report the whole enum', () => {
    // given: a code enum whose second value is lower-case
    // when: ruleErrorCodes runs
    // then: the enum is flagged once
    const violations = ruleErrorCodes(
      doc({
        '/v1/items': {
          get: {
            responses: {
              '429': jsonResponse({
                type: 'object',
                properties: {
                  error: {
                    type: 'object',
                    properties: { code: { enum: ['RATE_LIMITED', 'rate_limited'] } }
                  }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toBe(
      'error.code enum contains a non SCREAMING_SNAKE_CASE value'
    );
  });
});
