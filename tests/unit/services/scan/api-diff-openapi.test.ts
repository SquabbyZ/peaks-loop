// tests/unit/services/scan/api-diff-openapi.test.ts
//
// Branch coverage for schemaToTypeString and collectFields: type-string
// rendering, schema field collection and its incomplete reasons, exercised
// through parseOpenApiDocument.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { DocOperation } from '../../../../src/services/scan/api-diff-types.js';
import {
  parseOpenApiDocument,
  schemaToTypeString
} from '../../../../src/services/scan/api-diff-openapi.js';

declareDimensions('tests/unit/services/scan/api-diff-openapi.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

function parseRequest(schema: unknown, schemas: Record<string, unknown> = {}): DocOperation {
  const doc = {
    openapi: '3.0.3',
    components: { schemas },
    paths: {
      '/x': {
        post: {
          requestBody: { content: { 'application/json': { schema } } },
          responses: {}
        }
      }
    }
  };
  return parseOpenApiDocument('doc.json', doc).operations[0]!;
}

function asObject(map: Map<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(map ?? new Map<string, string>());
}

const DEEP_CHAIN = {
  S1: { $ref: '#/components/schemas/S2' },
  S2: { $ref: '#/components/schemas/S3' },
  S3: { $ref: '#/components/schemas/S4' },
  S4: { $ref: '#/components/schemas/S5' },
  S5: { type: 'object', properties: { tail: { type: 'string' } } }
};

describe('behavior — schemaToTypeString scalar, ref and enum forms', () => {
  it('when the schema is not an object or cannot resolve, should answer unknown', () => {
    // given: null, a string and a schema that is not a record
    // when: schemaToTypeString renders each
    // then: every unreadable schema becomes unknown
    expect(schemaToTypeString(null, {}, 0)).toBe('unknown');
    expect(schemaToTypeString('string', {}, 0)).toBe('unknown');
    expect(schemaToTypeString(undefined, {}, 0)).toBe('unknown');
  });

  it('when a schema holds a $ref, should answer the referenced name and honor nullable', () => {
    // given: $ref nodes with and without nullable true, plus an unresolvable ref
    // when: schemaToTypeString renders them
    // then: nested refs stay named and nullable adds the null union
    expect(schemaToTypeString({ $ref: '#/components/schemas/User' }, {}, 0)).toBe('User');
    expect(schemaToTypeString({ $ref: '#/components/schemas/User', nullable: true }, {}, 0)).toBe(
      'User | null'
    );
    expect(schemaToTypeString({ $ref: '#/components/schemas/Missing' }, {}, 0)).toBe('Missing');
  });

  it('when a scalar schema is nullable, should append the null union', () => {
    // given: nullable string and non-nullable boolean schemas
    // when: schemaToTypeString renders them
    // then: only the nullable one gets the union suffix
    expect(schemaToTypeString({ type: 'string', nullable: true }, {}, 0)).toBe('string | null');
    expect(schemaToTypeString({ type: 'boolean' }, {}, 0)).toBe('boolean');
  });

  it('when a schema lists enum values, should join quoted strings and stringified non-strings', () => {
    // given: an enum mixing strings, a number and a boolean, and an empty enum
    // when: schemaToTypeString renders them
    // then: strings are JSON-quoted, others stringified, and an empty enum falls through
    expect(schemaToTypeString({ enum: ['a', 'b', 1, true] }, {}, 0)).toBe('"a" | "b" | 1 | true');
    expect(schemaToTypeString({ enum: [], type: 'string' }, {}, 0)).toBe('string');
    expect(schemaToTypeString({ enum: 'not-array', type: 'number' }, {}, 0)).toBe('number');
  });

  it('when a schema composes variants, should join allOf with & and oneOf/anyOf with |', () => {
    // given: an allOf pair, a oneOf pair and an anyOf pair
    // when: schemaToTypeString renders each
    // then: allOf uses intersection and the others use union
    expect(schemaToTypeString({ allOf: [{ type: 'object' }, { type: 'string' }] }, {}, 0)).toBe(
      'object & string'
    );
    expect(schemaToTypeString({ oneOf: [{ type: 'string' }, { type: 'number' }] }, {}, 0)).toBe(
      'string | number'
    );
    expect(schemaToTypeString({ anyOf: [{ type: 'integer' }, { type: 'boolean' }] }, {}, 0)).toBe(
      'number | boolean'
    );
  });

  it('when the only composition key is an empty array, should ignore it and read the plain type', () => {
    // given: allOf empty plus a scalar type
    // when: schemaToTypeString renders it
    // then: the empty composition does not hijack the type
    expect(schemaToTypeString({ allOf: [], type: 'string' }, {}, 0)).toBe('string');
  });

  it('when type is an OpenAPI 3.1 array, should map known scalars and stringify unknown entries', () => {
    // given: type arrays with known scalars, null, an unknown string and a number entry
    // when: schemaToTypeString renders them
    // then: known scalars map and the rest fall back to String(entry)
    expect(schemaToTypeString({ type: ['string', 'null'] }, {}, 0)).toBe('string | null');
    expect(schemaToTypeString({ type: ['integer', 'null'] }, {}, 0)).toBe('number | null');
    expect(schemaToTypeString({ type: ['weird'] }, {}, 0)).toBe('weird');
    expect(schemaToTypeString({ type: ['string', 7] }, {}, 0)).toBe('string | 7');
  });

  it('when type is array, should descend into items or mark missing items as unknown', () => {
    // given: arrays with no items, scalar items, ref items and nullable
    // when: schemaToTypeString renders them
    // then: items render inside Array<...> and missing items become unknown
    expect(schemaToTypeString({ type: 'array' }, {}, 0)).toBe('Array<unknown>');
    expect(schemaToTypeString({ type: 'array', items: { type: 'integer' } }, {}, 0)).toBe(
      'Array<number>'
    );
    expect(
      schemaToTypeString({ type: 'array', items: { $ref: '#/components/schemas/Row' } }, {}, 0)
    ).toBe('Array<Row>');
    expect(
      schemaToTypeString({ type: 'array', items: { type: 'string' }, nullable: true }, {}, 0)
    ).toBe('Array<string> | null');
  });

  it('when type is object, a mapped scalar or unknown, should answer accordingly', () => {
    // given: object, integer, string, unknown-string and non-string type forms
    // when: schemaToTypeString renders them
    // then: object/scalars map and unknown forms answer unknown
    expect(schemaToTypeString({ type: 'object' }, {}, 0)).toBe('object');
    expect(schemaToTypeString({ type: 'integer' }, {}, 0)).toBe('number');
    expect(schemaToTypeString({ type: 'number' }, {}, 0)).toBe('number');
    expect(schemaToTypeString({ type: 'string' }, {}, 0)).toBe('string');
    expect(schemaToTypeString({ type: 'weird' }, {}, 0)).toBe('unknown');
    expect(schemaToTypeString({}, {}, 0)).toBe('unknown');
    expect(schemaToTypeString({ type: 42 }, {}, 0)).toBe('unknown');
  });
});

describe('behavior — collectFields through parseOpenApiDocument', () => {
  it('when the root schema is readable and required, should mark required and optional fields', () => {
    // given: an object schema with one required and one optional field
    // when: the request schema is parsed
    // then: required has no undefined suffix and optional does
    const operation = parseRequest({
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'integer' }, nickname: { type: 'string' } }
    });
    expect(asObject(operation.locations.get('request'))).toEqual({
      id: 'number',
      nickname: 'string | undefined'
    });
    expect(operation.locationIssues.has('request')).toBe(false);
  });

  it('when required is absent or not an array or holds non-strings, should treat fields as optional accordingly', () => {
    // given: schemas with absent required, string required, and mixed required entries
    // when: each request schema is parsed
    // then: only string entries in a required array make a field required
    const absent = parseRequest({
      type: 'object',
      properties: { a: { type: 'string' } }
    });
    const nonArray = parseRequest({
      type: 'object',
      required: 'a',
      properties: { a: { type: 'string' } }
    });
    const mixed = parseRequest({
      type: 'object',
      required: ['a', 7],
      properties: { a: { type: 'string' }, b: { type: 'string' } }
    });
    expect(asObject(absent.locations.get('request'))).toEqual({ a: 'string | undefined' });
    expect(asObject(nonArray.locations.get('request'))).toEqual({ a: 'string | undefined' });
    expect(asObject(mixed.locations.get('request'))).toEqual({
      a: 'string',
      b: 'string | undefined'
    });
  });

  it('when a root schema is a resolvable $ref, should read the referenced properties', () => {
    // given: a body schema pointing at a component object
    // when: the request schema is parsed
    // then: the referenced properties become the field set
    const operation = parseRequest(
      { $ref: '#/components/schemas/Body' },
      {
        Body: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer' }, name: { type: 'string' } }
        }
      }
    );
    expect(asObject(operation.locations.get('request'))).toEqual({
      id: 'number',
      name: 'string | undefined'
    });
  });

  it('when a property is a nested $ref, should keep the referenced name and nullable suffix', () => {
    // given: properties referencing User and a nullable User
    // when: the request schema is parsed
    // then: nested refs render as names rather than being dereferenced to object
    const operation = parseRequest({
      type: 'object',
      required: ['owner', 'maybeOwner'],
      properties: {
        owner: { $ref: '#/components/schemas/User' },
        maybeOwner: { $ref: '#/components/schemas/User', nullable: true }
      }
    });
    expect(asObject(operation.locations.get('request'))).toEqual({
      owner: 'User',
      maybeOwner: 'User | null'
    });
  });

  it('when the schema is not a record, should record an unreadable-schema issue', () => {
    // given: a request body schema that is a plain string
    // when: the request schema is parsed
    // then: the location is recorded with the could-not-be-read reason
    const operation = parseRequest('not-a-schema');
    expect(operation.locations.get('request')?.size).toBe(0);
    expect(operation.locationIssues.get('request')).toBe('its schema could not be read');
  });

  it('when the root schema is a ref chain deeper than the reader resolves, should record the unresolved-ref issue', () => {
    // given: a component chain four refs deep
    // when: the request schema is parsed
    // then: the location is marked with the unresolved-ref reason
    const operation = parseRequest({ $ref: '#/components/schemas/S1' }, DEEP_CHAIN);
    expect(operation.locationIssues.get('request')).toBe(
      'its schema is a `$ref` chain deeper than the reader resolves'
    );
  });

  it('when the root schema composes or declares additionalProperties, should record that construct', () => {
    // given: root schemas with allOf and with additionalProperties true
    // when: each request schema is parsed
    // then: each unreadable construct is named in the location issue
    const composed = parseRequest({ allOf: [{ type: 'object' }] });
    const additional = parseRequest({
      type: 'object',
      additionalProperties: true,
      properties: { a: { type: 'string' } }
    });
    expect(composed.locationIssues.get('request')).toContain('allOf');
    expect(additional.locationIssues.get('request')).toContain('additionalProperties');
  });

  it('when additionalProperties is false, should still read the listed properties', () => {
    // given: an object schema with additionalProperties false and one property
    // when: the request schema is parsed
    // then: the field set is read without an issue
    const operation = parseRequest({
      type: 'object',
      additionalProperties: false,
      properties: { a: { type: 'string' } }
    });
    expect(operation.locationIssues.has('request')).toBe(false);
    expect(asObject(operation.locations.get('request'))).toEqual({ a: 'string | undefined' });
  });

  it('when an array schema has unreadable items, should record the matching issue', () => {
    // given: arrays with missing items, null items, a deep ref item and a composed item
    // when: each request schema is parsed
    // then: each unreadable items form yields its own reason
    const missing = parseRequest({ type: 'array' });
    const nullItems = parseRequest({ type: 'array', items: null });
    const deep = parseRequest(
      { type: 'array', items: { $ref: '#/components/schemas/S1' } },
      DEEP_CHAIN
    );
    const composed = parseRequest({ type: 'array', items: { oneOf: [{ type: 'object' }] } });
    expect(missing.locationIssues.get('request')).toBe('its array items schema could not be read');
    expect(nullItems.locationIssues.get('request')).toBe(
      'its array items schema could not be read'
    );
    expect(deep.locationIssues.get('request')).toBe(
      'its schema is a `$ref` chain deeper than the reader resolves'
    );
    expect(composed.locationIssues.get('request')).toContain('oneOf');
  });

  it('when an array schema has readable items, should read the fields from the items schema', () => {
    // given: an array of Row objects with one required field
    // when: the request schema is parsed
    // then: the Row fields become the location field set
    const operation = parseRequest(
      { type: 'array', items: { $ref: '#/components/schemas/Row' } },
      {
        Row: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'integer' }, tag: { type: 'string' } }
        }
      }
    );
    expect(asObject(operation.locations.get('request'))).toEqual({
      id: 'number',
      tag: 'string | undefined'
    });
  });

  it('when a non-array schema declares items, should still descend into items', () => {
    // given: an object-typed schema that also carries an items object
    // when: the request schema is parsed
    // then: the items branch is taken and its properties become the field set
    const operation = parseRequest({
      type: 'object',
      items: { type: 'object', properties: { only: { type: 'boolean' } } }
    });
    expect(asObject(operation.locations.get('request'))).toEqual({
      only: 'boolean | undefined'
    });
  });

  it('when the schema lists no properties, should record the no-properties issue', () => {
    // given: an object without properties and a scalar schema
    // when: each request schema is parsed
    // then: both are reported as having no properties
    const objectOnly = parseRequest({ type: 'object' });
    const scalar = parseRequest({ type: 'string' });
    const expected = 'its schema lists no `properties`, so no field set could be read from it';
    expect(objectOnly.locationIssues.get('request')).toBe(expected);
    expect(scalar.locationIssues.get('request')).toBe(expected);
  });

  it('when an object has an empty properties map, should omit the location entirely', () => {
    // given: a valid schema whose properties map is empty
    // when: the request schema is parsed
    // then: there are neither fields nor issues to record
    const operation = parseRequest({ type: 'object', properties: {} });
    expect(operation.locations.has('request')).toBe(false);
    expect(operation.locationIssues.has('request')).toBe(false);
  });
});
