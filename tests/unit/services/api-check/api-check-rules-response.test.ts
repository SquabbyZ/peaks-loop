// tests/unit/services/api-check/api-check-rules-response.test.ts
//
// Branch coverage for the envelope and status rules API001–API002:
// success/error envelopes and the 201 Location / 204 body rules.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ruleEnvelope,
  ruleStatusCodes
} from '../../../../src/services/api-check/api-check-rules-response.js';
import type { ApiCheckViolation } from '../../../../src/services/api-check/api-check-types.js';

declareDimensions(
  'tests/unit/services/api-check/api-check-rules-response.test.ts',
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

function responseWithSchema(schema: unknown): Json {
  return {
    get: { responses: { '200': jsonResponse(schema) } }
  };
}

function messages(violations: readonly ApiCheckViolation[]): string[] {
  return violations.map((violation) => violation.message);
}

function locations(violations: readonly ApiCheckViolation[]): string[] {
  return violations.map((violation) => `${violation.ruleId} ${violation.location}`);
}

describe('Scenario: behavior — API001 envelope rules', () => {
  it('when a document has no paths or no response body schema, should report nothing', () => {
    // given: docs with non-record paths, skipped statuses and contentless responses
    // when: ruleEnvelope walks them
    // then: every skip branch yields an empty violation list
    expect(ruleEnvelope({})).toEqual([]);
    expect(ruleEnvelope({ paths: 'nope' })).toEqual([]);
    const violations = ruleEnvelope(
      doc({
        '/v1/a': {
          get: {
            responses: {
              default: jsonResponse({ type: 'object', properties: { ok: { const: true } } }),
              '204': jsonResponse({ type: 'object', properties: {} }),
              '302': jsonResponse({ type: 'object', properties: {} }),
              '200': { description: 'no content' },
              '201': jsonResponse({ type: 'object' }),
              '400': 'not-an-object'
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when a success response omits ok and data and declares error, should report three violations', () => {
    // given: a 200 response whose properties lack ok/data and include error
    // when: ruleEnvelope runs
    // then: three API001 violations name each missing or forbidden field
    const violations = ruleEnvelope(
      doc({ '/v1/items': responseWithSchema({ type: 'object', properties: { error: {} } }) })
    );
    expect(locations(violations)).toEqual([
      'API001 GET /v1/items 200',
      'API001 GET /v1/items 200',
      'API001 GET /v1/items 200'
    ]);
    expect(messages(violations)).toEqual([
      'success response does not declare `ok`',
      'success response does not declare `data`',
      'success response declares `error`'
    ]);
  });

  it('when a success response ok is not the constant true, should report each non-const shape', () => {
    // given: ok schemas that are non-record, const false, enum without true, enum with both, and enum false
    // when: ruleEnvelope runs on each
    // then: every shape fails with the not-constant-true message
    const shapes: unknown[] = [
      true,
      { const: false },
      { enum: [false] },
      { enum: [true, false] },
      { enum: ['true'] },
      { type: 'boolean' }
    ];
    for (const okSchema of shapes) {
      const violations = ruleEnvelope(
        doc({
          '/v1/items': responseWithSchema({
            type: 'object',
            properties: { ok: okSchema, data: { type: 'object' } }
          })
        })
      );
      expect(violations).toHaveLength(1);
      expect(violations[0]?.message).toBe('success response `ok` is not the constant true');
    }
  });

  it('when a success response ok is const true or single-true enum, should pass', () => {
    // given: one response with const true and one with enum [true]
    // when: ruleEnvelope runs
    // then: no violations are reported
    const violations = ruleEnvelope(
      doc({
        '/v1/a': responseWithSchema({
          type: 'object',
          properties: { ok: { const: true }, data: { type: 'object' } }
        }),
        '/v1/b': responseWithSchema({
          type: 'object',
          properties: { ok: { enum: [true] }, data: { type: 'object' } }
        })
      })
    );
    expect(violations).toEqual([]);
  });

  it('when a success response ok is a $ref to a constant true schema, should resolve and pass', () => {
    // given: ok pointing at a component schema with const true
    // when: ruleEnvelope runs
    // then: the resolved schema satisfies the envelope check
    const violations = ruleEnvelope(
      doc(
        {
          '/v1/items': responseWithSchema({
            type: 'object',
            properties: { ok: { $ref: '#/components/schemas/Ok' }, data: { type: 'object' } }
          })
        },
        { components: { schemas: { Ok: { const: true } } } }
      )
    );
    expect(violations).toEqual([]);
  });

  it('when an error response omits ok and error and declares data, should report three violations', () => {
    // given: a 400 response whose properties lack ok/error and include data
    // when: ruleEnvelope runs
    // then: three API001 violations name each error-envelope gap
    const violations = ruleEnvelope(
      doc({
        '/v1/items': {
          post: {
            responses: {
              '400': jsonResponse({ type: 'object', properties: { data: { type: 'object' } } })
            }
          }
        }
      })
    );
    expect(locations(violations)).toEqual([
      'API001 POST /v1/items 400',
      'API001 POST /v1/items 400',
      'API001 POST /v1/items 400'
    ]);
    expect(messages(violations)).toEqual([
      'error response does not declare `ok`',
      'error response does not declare `error`',
      'error response declares `data`'
    ]);
  });

  it('when an error response ok is not the constant false, should report each non-const shape', () => {
    // given: ok schemas that are non-record, const true, enum [true], enum [false, true]
    // when: ruleEnvelope runs on each
    // then: every shape fails with the not-constant-false message
    const shapes: unknown[] = [false, { const: true }, { enum: [true] }, { enum: [false, true] }];
    for (const okSchema of shapes) {
      const violations = ruleEnvelope(
        doc({
          '/v1/items': {
            delete: {
              responses: {
                '500': jsonResponse({
                  type: 'object',
                  properties: { ok: okSchema, error: { type: 'object' } }
                })
              }
            }
          }
        })
      );
      expect(violations).toHaveLength(1);
      expect(violations[0]?.message).toBe('error response `ok` is not the constant false');
    }
  });

  it('when an error response has const false ok and an error property, should pass', () => {
    // given: a 401 response with ok const false and error declared
    // when: ruleEnvelope runs
    // then: no violations are reported
    const violations = ruleEnvelope(
      doc({
        '/v1/items': {
          get: {
            responses: {
              '401': jsonResponse({
                type: 'object',
                properties: {
                  ok: { const: false },
                  error: { type: 'object', properties: { code: { type: 'string' } } }
                }
              }),
              '503': jsonResponse({
                type: 'object',
                properties: { ok: { enum: [false] }, error: { type: 'object' } }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });
});

describe('Scenario: behavior — API002 status-code rules', () => {
  it('when a 201 response lacks a Location header, should report it', () => {
    // given: a 201 response with no headers and one with unrelated headers
    // when: ruleStatusCodes runs
    // then: both are reported at the operation location
    const violations = ruleStatusCodes(
      doc({
        '/v1/a': {
          post: {
            responses: {
              '201': jsonResponse({ type: 'object' }),
              '202': jsonResponse({ type: 'object' })
            }
          }
        },
        '/v1/b': {
          post: {
            responses: {
              '201': jsonResponse({ type: 'object' }, { headers: { 'X-Trace': {} } })
            }
          }
        },
        '/v1/c': {
          post: { responses: { '201': jsonResponse({ type: 'object' }, { headers: 'bad' }) } }
        }
      })
    );
    expect(locations(violations)).toEqual([
      'API002 POST /v1/a 201',
      'API002 POST /v1/b 201',
      'API002 POST /v1/c 201'
    ]);
    expect(violations[0]?.message).toBe('201 Created does not declare a Location header');
  });

  it('when a 201 response declares a Location header in any case, should pass', () => {
    // given: 201 responses carrying Location and lower-case location headers
    // when: ruleStatusCodes runs
    // then: no violation is emitted
    const violations = ruleStatusCodes(
      doc({
        '/v1/a': {
          post: {
            responses: {
              '201': jsonResponse({ type: 'object' }, { headers: { Location: {} } })
            }
          }
        },
        '/v1/b': {
          post: {
            responses: {
              '201': jsonResponse({ type: 'object' }, { headers: { location: {} } })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when a 204 response declares a non-empty body, should report it', () => {
    // given: a 204 with one content media type, a 204 with empty content and a 204 with bad content
    // when: ruleStatusCodes runs
    // then: only the non-empty body response is reported
    const violations = ruleStatusCodes(
      doc({
        '/v1/a': { delete: { responses: { '204': jsonResponse({ type: 'object' }) } } },
        '/v1/b': { delete: { responses: { '204': { description: 'empty', content: {} } } } },
        '/v1/c': { delete: { responses: { '204': { description: 'bad', content: 'nope' } } } },
        '/v1/d': { delete: { responses: { '204': { description: 'none' } } } }
      })
    );
    expect(locations(violations)).toEqual(['API002 DELETE /v1/a 204']);
    expect(violations[0]?.message).toBe('204 No Content declares a response body');
  });
});
