// tests/unit/shared/json-schema-mini.test.ts
//
// Direct coverage for the dependency-free JSON-schema subset used by the
// OpenSpec renderer. Covers every type check, string/number/array/object rule,
// oneOf branching and the path formatting of nested issues.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  validateAgainstSchema,
  type JsonSchemaNode
} from '../../../src/shared/json-schema-mini.js';

declareDimensions('tests/unit/shared/json-schema-mini.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

describe('behavior — type checks and scalar constraints', () => {
  it('when a value matches the declared scalar type, should report valid with no errors', () => {
    // given: schemas for every supported primitive type
    // when: matching values are validated
    // then: each result is valid with an empty issue list
    const cases: Array<[unknown, JsonSchemaNode]> = [
      ['text', { type: 'string' }],
      [3, { type: 'integer' }],
      [3.5, { type: 'number' }],
      [true, { type: 'boolean' }],
      [null, { type: 'null' }],
      [['a'], { type: 'array' }],
      [{ a: 1 }, { type: 'object' }]
    ];
    for (const [value, schema] of cases) {
      expect(validateAgainstSchema(value, schema)).toEqual({ valid: true, errors: [] });
    }
  });

  it('when the runtime type differs from the schema type, should name both types', () => {
    // given: mismatched values for each type name
    // when: validated
    // then: the message names the expected type and the observed type
    const failures: Array<[unknown, string, string]> = [
      [5, 'string', 'integer'],
      ['x', 'integer', 'string'],
      [1.5, 'integer', 'number'],
      [[], 'object', 'array'],
      [null, 'string', 'null'],
      [true, 'number', 'boolean'],
      [{ a: 1 }, 'string', 'object'],
      [Number.NaN, 'number', 'number'],
      [Infinity, 'number', 'number']
    ];
    for (const [value, expectedType, observed] of failures) {
      const result = validateAgainstSchema(value, { type: expectedType });
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toEqual({
        path: '/',
        message: `expected type ${expectedType}, got ${observed}`
      });
    }
  });

  it('when strings violate minLength, pattern or enum, should report each constraint', () => {
    // given: a string schema carrying all three constraints
    // when: short, non-matching and disallowed strings are validated
    // then: every violation is listed with a concrete message
    const schema: JsonSchemaNode = {
      type: 'string',
      minLength: 3,
      pattern: '^[a-z]+$',
      enum: ['abc', 'xyz']
    };
    const result = validateAgainstSchema('A', schema);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      { path: '/', message: 'string shorter than minLength 3' },
      { path: '/', message: 'string does not match pattern ^[a-z]+$' },
      { path: '/', message: 'value "A" is not in enum' }
    ]);
    expect(validateAgainstSchema('abcd', { type: 'string', pattern: '^[a-z]+$' }).valid).toBe(true);
  });

  it('when numbers fall below the minimum, should report the bound and its value', () => {
    // given: a numeric schema with a minimum
    // when: a smaller value is validated
    // then: the issue names minimum and the value
    const result = validateAgainstSchema(0, { type: 'number', minimum: 1 });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([{ path: '/', message: 'number below minimum 1' }]);
  });
});

describe('integration — nested objects, arrays and oneOf', () => {
  const nested: JsonSchemaNode = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', minLength: 1 },
      tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
      meta: {
        type: 'object',
        properties: { count: { type: 'integer', minimum: 0 } }
      }
    }
  };

  it('when a nested document is valid, should pass without issues', () => {
    // given: an object with nested array and object values
    // when: validated
    // then: no errors are produced
    expect(
      validateAgainstSchema({ name: 'ok', tags: ['a', 'b'], meta: { count: 2 } }, nested)
    ).toEqual({ valid: true, errors: [] });
  });

  it('when required fields, array items or nested properties fail, should use their JSON pointer paths', () => {
    // given: an object missing name and carrying invalid items and nested count
    // when: validated
    // then: paths point at the root, array index and nested key
    const result = validateAgainstSchema({ tags: ['a', 'nope'], meta: { count: -1 } }, nested);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      { path: '/', message: 'missing required property: name' },
      { path: '/tags/1', message: 'value "nope" is not in enum' },
      { path: '/meta/count', message: 'number below minimum 0' }
    ]);
  });

  it('when an object is valid but an inherited key satisfies required, should still require an own property', () => {
    // given: an object whose prototype carries the required key
    // when: validated against a required-property schema
    // then: the missing own property is reported
    const prototype = { name: 'from-proto' };
    const value = Object.create(prototype) as Record<string, unknown>;
    const result = validateAgainstSchema(value, nested);
    expect(result.errors).toContainEqual({
      path: '/',
      message: 'missing required property: name'
    });
  });

  it('when schemas omit items or carry a non-object properties field, should ignore them safely', () => {
    // given: an array schema without items and an object schema with invalid properties
    // when: validated
    // then: no throw and no issues are produced
    expect(validateAgainstSchema([1, 'x'], { type: 'array' }).valid).toBe(true);
    expect(validateAgainstSchema({ a: 1 }, { type: 'object', properties: null }).valid).toBe(true);
    expect(validateAgainstSchema({ a: 1 }, { type: 'object', properties: 'bad' }).valid).toBe(true);
    expect(validateAgainstSchema(true, {}).valid).toBe(true);
  });

  it('when oneOf has a matching branch, should accept without recording failures', () => {
    // given: a oneOf schema for string or integer
    // when: values matching either branch are validated
    // then: both pass
    const schema: JsonSchemaNode = { oneOf: [{ type: 'string' }, { type: 'integer' }] };
    expect(validateAgainstSchema('x', schema)).toEqual({ valid: true, errors: [] });
    expect(validateAgainstSchema(7, schema)).toEqual({ valid: true, errors: [] });
  });

  it('when no oneOf branch matches, should report every branch summary at the same path', () => {
    // given: a oneOf schema for string or integer
    // when: a boolean is validated
    // then: the issue joins each branch error message
    const schema: JsonSchemaNode = { oneOf: [{ type: 'string' }, { type: 'integer' }] };
    const result = validateAgainstSchema(true, schema);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      {
        path: '/',
        message:
          'does not match any oneOf branch (expected type string, got boolean | expected type integer, got boolean)'
      }
    ]);
  });
});

describe('render — result shape and messages', () => {
  it('when a document fails, should keep errors as path/message pairs in insertion order', () => {
    // given: a schema with two failing properties
    // when: validated
    // then: the error list preserves schema order and each item has only path and message
    const result = validateAgainstSchema(
      { a: 1, b: 2 },
      {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' } }
      }
    );
    expect(result.errors.map((issue) => Object.keys(issue).sort())).toEqual([
      ['message', 'path'],
      ['message', 'path']
    ]);
    expect(result.errors.map((issue) => issue.path)).toEqual(['/a', '/b']);
  });

  it('when a top-level scalar fails, should report the root path', () => {
    // given: a root scalar failing its type
    // when: validated
    // then: the issue path is the JSON root pointer
    const result = validateAgainstSchema(1, { type: 'string' });
    expect(result.errors[0]?.path).toBe('/');
    expect(result.valid).toBe(false);
  });
});

describe('a11y — refusals are readable without a schema compiler', () => {
  it('when a value is reported in an enum error, should quote the literal value', () => {
    // given: an enum schema
    // when: an invalid value is checked
    // then: the message JSON-quotes the value a reader supplied
    const result = validateAgainstSchema('bad', { type: 'string', enum: ['ok'] });
    expect(result.errors[0]?.message).toBe('value "bad" is not in enum');
  });

  it('when an integer schema receives a float, should say integer and number', () => {
    // given: an integer schema and a fractional value
    // when: validated
    // then: the message tells a human the value is a number but not an integer
    expect(validateAgainstSchema(2.5, { type: 'integer' }).errors[0]?.message).toBe(
      'expected type integer, got number'
    );
  });
});
