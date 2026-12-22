// tests/unit/services/api-check/api-check-rules-contract-branches.test.ts
//
// Branch coverage for the contract-shaped API rules API004-API006: idempotency,
// pagination and versioned paths, including skip conditions and malformed docs.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ruleIdempotency,
  rulePagination,
  ruleVersionedPaths
} from '../../../../src/services/api-check/api-check-rules-contract.js';
import type { ApiCheckViolation } from '../../../../src/services/api-check/api-check-types.js';

declareDimensions(
  'tests/unit/services/api-check/api-check-rules-contract-branches.test.ts',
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

function jsonSchema(schema: unknown): Json {
  return { description: 'ok', content: { 'application/json': { schema } } };
}

function locationList(violations: readonly ApiCheckViolation[]): string[] {
  return violations.map((violation) => `${violation.ruleId} ${violation.location}`);
}

describe('Scenario: behavior — API004 idempotency', () => {
  it('when a POST lacks an Idempotency-Key header, should report API004', () => {
    // given: a POST with no header parameter and a GET that is exempt
    // when: ruleIdempotency runs
    // then: only the POST is reported
    const violations = ruleIdempotency(
      doc({
        '/v1/items': {
          post: { responses: {} },
          get: { responses: {} }
        }
      })
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      ruleId: 'API004',
      location: 'POST /v1/items'
    });
  });

  it('when the Idempotency-Key header is declared on the operation or path item, should accept it', () => {
    // given: one POST with an operation header and one with a path-item header, mixed case
    // when: ruleIdempotency runs
    // then: neither is reported
    const violations = ruleIdempotency(
      doc({
        '/v1/a': {
          post: {
            parameters: [{ in: 'header', name: 'idempotency-key', schema: { type: 'string' } }],
            responses: {}
          }
        },
        '/v1/b': {
          parameters: [{ in: 'header', name: 'Idempotency-Key' }],
          post: { responses: {} }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when a header parameter has a non-string name or wrong name, should still report API004', () => {
    // given: POSTs with a numeric header name and an unrelated header
    // when: ruleIdempotency runs
    // then: both POSTs are reported and a document without paths is empty
    const violations = ruleIdempotency(
      doc({
        '/v1/a': { post: { parameters: [{ in: 'header', name: 42 }], responses: {} } },
        '/v1/b': { post: { parameters: [{ in: 'header', name: 'X-Other' }], responses: {} } }
      })
    );
    expect(violations).toHaveLength(2);
    expect(ruleIdempotency({})).toEqual([]);
    expect(ruleIdempotency({ paths: 'nope' })).toEqual([]);
  });
});

describe('Scenario: behavior — API005 pagination', () => {
  const listSchema = {
    type: 'object',
    properties: {
      data: { type: 'array', items: { type: 'string' } },
      meta: {
        type: 'object',
        properties: { nextCursor: { type: 'string' }, hasMore: { type: 'boolean' } }
      }
    }
  };

  it('when a list endpoint caps limit, declares cursor and meta fields, should pass', () => {
    // given: a GET list whose parameters resolve through refs and schemas
    // when: rulePagination runs with success, 204 and error responses
    // then: no API005 violation is emitted
    const violations = rulePagination(
      doc(
        {
          '/v1/items': {
            parameters: {},
            get: {
              parameters: [
                null,
                { in: 'header', name: 'x' },
                { in: 'query', name: 123, schema: {} },
                { $ref: '#/components/parameters/Limit' },
                { $ref: '#/components/parameters/Cursor' }
              ],
              responses: {
                '204': jsonSchema({ type: 'object', properties: { data: { type: 'array' } } }),
                '404': jsonSchema({ type: 'object', properties: { data: { type: 'array' } } }),
                '200': jsonSchema({ $ref: '#/components/schemas/List' })
              }
            }
          }
        },
        {
          components: {
            parameters: {
              Limit: {
                in: 'query',
                name: 'limit',
                schema: { $ref: '#/components/schemas/LimitSchema' }
              },
              Cursor: { in: 'query', name: 'cursor', schema: { type: 'string' } }
            },
            schemas: {
              List: listSchema,
              LimitSchema: { type: 'integer', maximum: 100 }
            }
          }
        }
      )
    );
    expect(violations).toEqual([]);
  });

  it('when a list endpoint omits limit cap, cursor and meta fields, should report three problems', () => {
    // given: a GET list with an uncapped limit, no cursor and meta missing hasMore
    // when: rulePagination runs
    // then: three API005 violations name each gap at the operation location
    const violations = rulePagination(
      doc({
        '/v1/items': {
          get: {
            parameters: [{ in: 'query', name: 'limit', schema: { type: 'integer' } }],
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  data: { items: { type: 'string' } },
                  meta: { type: 'object', properties: { nextCursor: { type: 'string' } } }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toHaveLength(3);
    expect(violations.map((violation) => violation.message)).toEqual([
      'list endpoint does not cap its `limit` query parameter',
      'list endpoint does not declare a `cursor` query parameter',
      'paginated response `meta` does not declare both nextCursor and hasMore'
    ]);
  });

  it('when responses skip non-list or non-success shapes, should ignore those operations', () => {
    // given: a 204-only list, a response without content and a data schema that is not a list
    // when: rulePagination runs
    // then: no violations are emitted for any of them
    const violations = rulePagination(
      doc({
        '/v1/a': {
          get: {
            responses: {
              '204': jsonSchema({ type: 'object', properties: { data: { type: 'array' } } }),
              '404': jsonSchema({ type: 'object', properties: { data: { type: 'array' } } })
            }
          }
        },
        '/v1/b': {
          get: {
            responses: {
              '200': { description: 'no content' },
              '201': jsonSchema({ type: 'object' }),
              '202': jsonSchema({ type: 'object', properties: { data: { type: 'string' } } }),
              '203': jsonSchema({
                type: 'object',
                properties: { data: { type: 'string' }, meta: { type: 'string' } }
              }),
              '204': jsonSchema(listSchema)
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when a list endpoint declares no limit parameter at all, should report only the limit gap', () => {
    // given: a list GET with cursor and complete meta but no limit parameter
    // when: rulePagination runs
    // then: the limit violation fires alone
    const violations = rulePagination(
      doc({
        '/v1/items': {
          get: {
            parameters: [{ in: 'query', name: 'cursor', schema: { type: 'string' } }],
            responses: { '200': jsonSchema(listSchema) }
          }
        }
      })
    );
    expect(violations.map((violation) => violation.message)).toEqual([
      'list endpoint does not cap its `limit` query parameter'
    ]);
  });

  it('when limit schema is missing or meta is not an object, should report the gaps', () => {
    // given: a limit parameter with no schema and response meta as a string
    // when: rulePagination runs
    // then: limit and meta violations fire while cursor passes
    const violations = rulePagination(
      doc({
        '/v1/items': {
          post: { responses: {} },
          get: {
            parameters: [
              { in: 'query', name: 'limit' },
              { in: 'query', name: 'cursor', schema: { type: 'string' } }
            ],
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  data: { type: 'array', items: { type: 'string' } },
                  meta: 'not-an-object'
                }
              })
            }
          }
        }
      })
    );
    expect(violations.map((violation) => violation.message)).toEqual([
      'list endpoint does not cap its `limit` query parameter',
      'paginated response `meta` does not declare both nextCursor and hasMore'
    ]);
  });
});

describe('Scenario: behavior — API006 versioned paths', () => {
  it('when paths lack a major version or blur the segment, should report each path once', () => {
    // given: versioned paths, an unversioned path with two methods and a /v1x path
    // when: ruleVersionedPaths runs
    // then: each offending path is reported once and versioned paths pass
    const violations = ruleVersionedPaths(
      doc({
        '/v1/items': { get: {}, post: {} },
        '/v2': { get: {} },
        '/items': { get: {}, post: {} },
        '/v1x/a': { get: {} }
      })
    );
    expect(locationList(violations)).toEqual(['API006 GET /items', 'API006 GET /v1x/a']);
  });
});
