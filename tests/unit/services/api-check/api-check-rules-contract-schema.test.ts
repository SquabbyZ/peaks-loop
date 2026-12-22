// tests/unit/services/api-check/api-check-rules-contract-schema.test.ts
//
// Branch coverage for the schema-walking contract rules API007, API011, API012
// and API013: every pointer, skipped node and malformed schema shape.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ruleAdditionalProperties,
  ruleMoney,
  ruleNoSecrets,
  ruleTimestamps
} from '../../../../src/services/api-check/api-check-rules-contract.js';
import type { ApiCheckViolation } from '../../../../src/services/api-check/api-check-types.js';

declareDimensions(
  'tests/unit/services/api-check/api-check-rules-contract-schema.test.ts',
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

describe('Scenario: behavior — API007 additionalProperties', () => {
  it('when object schemas omit additionalProperties false, should walk every root', () => {
    // given: nested request/response schemas, composition arrays, items and a duplicate parameter
    // when: ruleAdditionalProperties runs
    // then: each offending object pointer is reported and the duplicate location is suppressed
    const nestedQuery = { type: 'object', properties: { a: { type: 'string' } } };
    const violations = ruleAdditionalProperties(
      doc({
        '/v1/u': {
          parameters: [
            { in: 'query', name: 'q', schema: nestedQuery },
            null,
            { in: 'query', schema: { type: 'object', properties: { noName: {} } } },
            { in: 'query', name: 'skipped' }
          ],
          post: {
            parameters: [{ in: 'query', name: 'q', schema: nestedQuery }],
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      payload: { type: 'object', properties: { a: { type: 'string' } } }
                    }
                  }
                }
              }
            },
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  good: {
                    type: 'object',
                    additionalProperties: false,
                    properties: { x: { type: 'string' } }
                  },
                  bad: { type: 'object', properties: { child: { type: 'string' } } },
                  arr: {
                    type: 'array',
                    items: { type: 'object', properties: { item: { type: 'string' } } }
                  },
                  extra: {
                    type: 'object',
                    properties: {},
                    additionalProperties: {
                      type: 'object',
                      properties: { inner: { type: 'string' } }
                    }
                  },
                  combo: {
                    allOf: 'not-an-array',
                    oneOf: [{ type: 'object', properties: { a: { type: 'string' } } }],
                    anyOf: [{ type: 'object', properties: { b: { type: 'string' } } }]
                  }
                }
              })
            }
          }
        }
      })
    );
    const locations = locationList(violations);
    expect(locations).toContain('API007 POST /v1/u (parameter.q)');
    expect(locations.filter((location) => location.includes('(parameter.q)'))).toHaveLength(1);
    expect(locations).toContain('API007 POST /v1/u (response.200)');
    expect(locations).toContain('API007 POST /v1/u (response.200.properties.bad)');
    expect(locations).toContain('API007 POST /v1/u (response.200.properties.arr.items)');
    expect(locations).toContain('API007 POST /v1/u (response.200.properties.extra)');
    expect(locations).toContain(
      'API007 POST /v1/u (response.200.properties.extra.additionalProperties)'
    );
    expect(locations).toContain('API007 POST /v1/u (response.200.properties.combo.oneOf[0])');
    expect(locations).toContain('API007 POST /v1/u (response.200.properties.combo.anyOf[0])');
    expect(locations).toContain('API007 POST /v1/u (request.properties.payload)');
    expect(locations).not.toContain('API007 POST /v1/u (response.200.properties.good)');
  });
});

describe('Scenario: behavior — API011 secret fields in responses', () => {
  it('when response schemas expose secret-like fields, should report each response pointer', () => {
    // given: a response schema with every secret spelling at top level and nested
    // when: ruleNoSecrets runs
    // then: each secret key is reported and non-secret plus request fields are skipped
    const nested = {
      type: 'object',
      properties: {
        api_key: { type: 'string' },
        clientSecret: { type: 'string' },
        CVV: { type: 'string' },
        ssn: { type: 'string' },
        socialSecurityNumber: { type: 'string' },
        privateKey: { type: 'string' },
        cardNumber: { type: 'string' },
        card_number: { type: 'string' },
        passwd: { type: 'string' },
        secret: { type: 'string' },
        client_secret: { type: 'string' },
        apiKey: { type: 'string' },
        private_key: { type: 'string' },
        name: { type: 'string' }
      }
    };
    const violations = ruleNoSecrets(
      doc(
        {
          '/v1/s': {
            post: {
              requestBody: {
                content: {
                  'application/json': {
                    schema: { type: 'object', properties: { password: { type: 'string' } } }
                  }
                }
              },
              responses: {
                '201': { description: 'no schema' },
                '200': jsonSchema({
                  $ref: '#/components/schemas/SecretResp'
                })
              }
            }
          }
        },
        {
          components: {
            schemas: {
              SecretResp: {
                type: 'object',
                properties: {
                  password: { type: 'string' },
                  name: { type: 'string' },
                  nested
                }
              }
            }
          }
        }
      )
    );
    const locations = violations.map((violation) => violation.location);
    expect(locations).toContain('POST /v1/s (response.200.properties.password)');
    expect(locations).toContain('POST /v1/s (response.200.properties.nested.properties.api_key)');
    expect(locations).toContain(
      'POST /v1/s (response.200.properties.nested.properties.socialSecurityNumber)'
    );
    expect(locations).toContain(
      'POST /v1/s (response.200.properties.nested.properties.card_number)'
    );
    expect(locations.some((location) => location.includes('name'))).toBe(false);
    expect(locations.some((location) => location.startsWith('POST /v1/s (request'))).toBe(false);
    expect(violations).toHaveLength(14);
  });
});

describe('Scenario: behavior — API012 timestamps', () => {
  it('when timestamp schemas are well-formed UTC strings, should report nothing', () => {
    // given: string and array-typed date-time fields with valid UTC examples
    // when: ruleTimestamps runs
    // then: no violation is emitted
    const violations = ruleTimestamps(
      doc({
        '/v1/t': {
          get: {
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  createdAt: {
                    type: 'string',
                    format: 'date-time',
                    example: '2026-01-01T00:00:00Z'
                  },
                  updatedAt: {
                    type: ['string', 'null'],
                    format: 'date-time',
                    examples: ['2026-01-01T00:00:00.123Z', '2026-01-01T00:00:00+00:00', 5],
                    default: '2026-01-01T00:00:00Z'
                  },
                  name: { type: 'string' }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when timestamp schemas break the rules, should name every problem and pointer', () => {
    // given: request, response, parameter and nested timestamp fields with each defect
    // when: ruleTimestamps runs
    // then: each defect is reported with its location and problem text
    const violations = ruleTimestamps(
      doc(
        {
          '/v1/t': {
            parameters: [
              {
                in: 'query',
                name: 'since',
                schema: {
                  type: 'object',
                  properties: { sinceAt: { type: 'number' } }
                }
              }
            ],
            post: {
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: { requestTime: { type: 'number' } }
                    }
                  }
                }
              },
              responses: {
                '200': jsonSchema({
                  type: 'object',
                  properties: {
                    end_time: { type: 'number' },
                    Timestamp: { type: 'number', example: 5 },
                    event_timestamp: {
                      type: ['string', 'null'],
                      format: 'date-time',
                      example: 'not-iso'
                    },
                    timestamp: { type: ['number', 'null'] },
                    TIME: { type: 'string' },
                    hugeAt: {
                      type: 'string',
                      format: 'date-time',
                      example: 'X'.repeat(100)
                    },
                    unresolvedAt: null,
                    brokenRefAt: { $ref: '#/components/schemas/Missing' },
                    weirdAt: {
                      type: 'string',
                      format: 'date-time',
                      examples: 'not-an-array'
                    },
                    defaultAt: {
                      type: 'string',
                      format: 'date-time',
                      default: '2020-01-01'
                    },
                    nested: {
                      type: 'object',
                      properties: { nestedAt: { type: 'number' } }
                    }
                  }
                })
              }
            }
          }
        },
        { components: { schemas: {} } }
      )
    );
    const byLocation = new Map(violations.map((violation) => [violation.location, violation]));
    expect(byLocation.get('POST /v1/t (response.200.properties.end_time)')?.message).toContain(
      'type is "number", not "string"'
    );
    expect(byLocation.get('POST /v1/t (response.200.properties.Timestamp)')?.message).toContain(
      'type is "number", not "string"'
    );
    expect(byLocation.get('POST /v1/t (response.200.properties.event_timestamp)')?.message).toBe(
      'timestamp field `event_timestamp` is not ISO 8601 UTC: example "not-iso" is not ISO 8601 UTC'
    );
    expect(byLocation.get('POST /v1/t (response.200.properties.timestamp)')?.message).toContain(
      'type is ["number","null"], not "string"'
    );
    expect(byLocation.get('POST /v1/t (response.200.properties.TIME)')?.message).toContain(
      'missing `format: date-time`'
    );
    expect(byLocation.get('POST /v1/t (response.200.properties.hugeAt)')?.message).toContain('…');
    expect(byLocation.has('POST /v1/t (response.200.properties.unresolvedAt)')).toBe(false);
    expect(byLocation.has('POST /v1/t (response.200.properties.brokenRefAt)')).toBe(false);
    expect(byLocation.get('POST /v1/t (response.200.properties.defaultAt)')?.message).toContain(
      'example "2020-01-01" is not ISO 8601 UTC'
    );
    expect(
      byLocation.get('POST /v1/t (response.200.properties.nested.properties.nestedAt)')?.message
    ).toContain('type is "number"');
    expect(byLocation.get('POST /v1/t (request.properties.requestTime)')?.message).toContain(
      'type is "number"'
    );
    expect(byLocation.get('POST /v1/t (parameter.since.properties.sinceAt)')?.message).toContain(
      'type is "number"'
    );
  });

  it('when timestamp schemas are valid with no examples, should pass', () => {
    // given: timestamp fields without example, examples or default
    // when: ruleTimestamps runs
    // then: no violation is emitted
    const violations = ruleTimestamps(
      doc({
        '/v1/t': {
          get: {
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  startTime: { type: 'string', format: 'date-time' },
                  created_at: { type: 'string', format: 'date-time' }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });
});

describe('Scenario: behavior — API013 money integer minor units', () => {
  it('when money fields are integers or integer arrays, should accept them', () => {
    // given: amount and totals declared as integer or containing integer
    // when: ruleMoney runs
    // then: no violation is emitted
    const violations = ruleMoney(
      doc({
        '/v1/m': {
          get: {
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  amount: { type: 'integer' },
                  totalCents: { type: ['integer', 'null'] },
                  price_cents: { type: 'integer' },
                  quantity: { type: 'number' }
                }
              })
            }
          }
        }
      })
    );
    expect(violations).toEqual([]);
  });

  it('when money fields are floats or unresolved, should report the observed type', () => {
    // given: number, string-array, null, nested, request and parameter money fields
    // when: ruleMoney runs
    // then: each offending field is reported with its JSON type
    const violations = ruleMoney(
      doc({
        '/v1/m': {
          parameters: [
            {
              in: 'query',
              name: 'filter',
              schema: {
                type: 'object',
                properties: { cost: { type: 'string' } }
              }
            }
          ],
          post: {
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: { amount: { type: 'number' } }
                  }
                }
              }
            },
            responses: {
              '200': jsonSchema({
                type: 'object',
                properties: {
                  price: { type: 'number' },
                  fee: null,
                  balance: { type: ['string', 'null'] },
                  total: { type: 'string' },
                  nested: {
                    type: 'object',
                    properties: { totalCents: { type: 'number' } }
                  },
                  note: { type: 'number' }
                }
              })
            }
          }
        }
      })
    );
    const messages = violations.map((violation) => `${violation.location}: ${violation.message}`);
    expect(messages).toContain(
      'POST /v1/m (response.200.properties.price): money field `price` is not an integer minor unit (got "number")'
    );
    expect(messages).toContain(
      'POST /v1/m (response.200.properties.fee): money field `fee` is not an integer minor unit (got undefined)'
    );
    expect(messages).toContain(
      'POST /v1/m (response.200.properties.balance): money field `balance` is not an integer minor unit (got ["string","null"])'
    );
    expect(messages).toContain(
      'POST /v1/m (response.200.properties.nested.properties.totalCents): money field `totalCents` is not an integer minor unit (got "number")'
    );
    expect(messages).toContain(
      'POST /v1/m (request.properties.amount): money field `amount` is not an integer minor unit (got "number")'
    );
    expect(messages).toContain(
      'POST /v1/m (parameter.filter.properties.cost): money field `cost` is not an integer minor unit (got "string")'
    );
    expect(violations.some((violation) => violation.location.includes('note'))).toBe(false);
    expect(violations).toHaveLength(7);
  });
});
