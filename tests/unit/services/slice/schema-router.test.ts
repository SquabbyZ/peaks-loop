// tests/unit/services/slice/schema-router.test.ts
//
// Behavior, filesystem integration and error-message coverage for the dual-read
// DecompositionResult router: v1/v2 dispatch, unknown-schema rejection,
// defensive schemaVersion rendering and JSON round-tripping.
//
// Dimensions covered:
//   - behavior:    dispatch on schemaVersion and UnknownSchemaVersionError throws
//   - integration: temp JSON files read/written via node:fs
//   - a11y:        stable error code, name and human-readable message
//   - render:      OMITTED — writeResult emits JSON data, no rendered text surface

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  UnknownSchemaVersionError,
  readResult,
  writeResult
} from '../../../../src/services/slice/schema-router.js';
import type { DecompositionResult } from '../../../../src/services/slice/slice-decompose-types.js';
import type { DecompositionResultV2 } from '../../../../src/services/slice/slice-topology-types.js';

declareDimensions(
  'tests/unit/services/slice/schema-router.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'writeResult emits JSON data; no rendered text surface' }]
);

const roots: string[] = [];

function makeDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-schema-router-'));
  roots.push(root);
  return root;
}

function writeJson(root: string, name: string, content: string): string {
  const file = join(root, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

/** Run readResult on a real file while JSON.parse returns a synthetic value. */
function readWithParsed(root: string, parsed: unknown): () => unknown {
  const file = writeJson(root, 'stub.json', '{}');
  return () => {
    const spy = vi.spyOn(JSON, 'parse').mockReturnValueOnce(parsed as never);
    try {
      return readResult(file);
    } finally {
      spy.mockRestore();
    }
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — schemaVersion dispatch', () => {
  it('when a result carries schemaVersion v2, should return it as the v2 shape', () => {
    // given: a JSON file with schemaVersion v2 and a payload field
    // when: readResult reads the file
    // then: the parsed object is returned unchanged
    const root = makeDir();
    const file = writeJson(root, 'v2.json', JSON.stringify({ schemaVersion: 'v2', rid: 'r-1' }));
    expect(readResult(file)).toEqual({ schemaVersion: 'v2', rid: 'r-1' });
  });

  it('when a result omits schemaVersion, should treat it as the legacy v1 shape', () => {
    // given: a JSON file with no schemaVersion discriminator
    // when: readResult reads the file
    // then: the parsed object is returned as a v1 result
    const root = makeDir();
    const file = writeJson(root, 'v1.json', JSON.stringify({ rid: 'legacy', candidates: [] }));
    const result = readResult(file);
    expect(result).toEqual({ rid: 'legacy', candidates: [] });
    expect('schemaVersion' in result).toBe(false);
  });

  it('when the JSON value is not an object, should throw with the parsed value in the message', () => {
    // given: JSON files holding null, a string and a number
    // when: readResult reads each
    // then: each throws UnknownSchemaVersionError naming the parsed value
    const root = makeDir();
    const cases: Array<{ content: string; label: string }> = [
      { content: 'null', label: 'null' },
      { content: '"text"', label: 'text' },
      { content: '42', label: '42' }
    ];
    for (const { content, label } of cases) {
      const file = writeJson(root, `bad-${label}.json`, content);
      expect(() => readResult(file)).toThrow(
        `Unknown schemaVersion: ${label}. Supported: v1 (no field), v2.`
      );
    }
  });

  it('when schemaVersion is an unsupported JSON value, should render primitives and JSON containers', () => {
    // given: files with null, string, number, boolean, object and array schemaVersions
    // when: readResult rejects each unknown version
    // then: the message shows the value verbatim or JSON-encoded
    const root = makeDir();
    const cases: Array<{ schemaVersion: unknown; rendered: string }> = [
      { schemaVersion: null, rendered: 'null' },
      { schemaVersion: 'v3', rendered: 'v3' },
      { schemaVersion: 7, rendered: '7' },
      { schemaVersion: true, rendered: 'true' },
      { schemaVersion: { minor: 3 }, rendered: '{"minor":3}' },
      { schemaVersion: [1, 2], rendered: '[1,2]' }
    ];
    for (const [index, { schemaVersion, rendered }] of cases.entries()) {
      const file = writeJson(root, `unknown-${index}.json`, JSON.stringify({ schemaVersion }));
      let caught: unknown;
      try {
        readResult(file);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UnknownSchemaVersionError);
      expect((caught as Error).message).toBe(
        `Unknown schemaVersion: ${rendered}. Supported: v1 (no field), v2.`
      );
    }
  });

  it('when schemaVersion is the literal v1 string, should reject it because v1 omits the field', () => {
    // given: a file that explicitly sets schemaVersion to v1
    // when: readResult reads it
    // then: it throws UnknownSchemaVersionError instead of accepting it as v1
    const root = makeDir();
    const file = writeJson(root, 'explicit-v1.json', JSON.stringify({ schemaVersion: 'v1' }));
    expect(() => readResult(file)).toThrow(
      'Unknown schemaVersion: v1. Supported: v1 (no field), v2.'
    );
  });

  it('when schemaVersion holds non-JSON defensive values, should describe them without throwing', () => {
    // given: synthetic parsed objects whose schemaVersion is a bigint, symbol, function or circular
    // when: readResult builds the unknown-version error
    // then: the message uses the defensive renderer labels instead of crashing
    const root = makeDir();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const cases: Array<{ value: unknown; rendered: string }> = [
      { value: 10n, rendered: '10' },
      { value: Symbol('tag'), rendered: 'Symbol(tag)' },
      { value: () => undefined, rendered: '[function]' },
      { value: circular, rendered: '[unserializable]' }
    ];
    for (const { value, rendered } of cases) {
      const run = readWithParsed(root, { schemaVersion: value });
      expect(run).toThrow(`Unknown schemaVersion: ${rendered}. Supported: v1 (no field), v2.`);
    }
  });

  it('when a JSON.stringify-able value serializes to undefined, should render it as null', () => {
    // given: a schemaVersion object whose toJSON returns undefined
    // when: readResult rejects the unknown version
    // then: the message falls back to the literal null label
    const root = makeDir();
    const run = readWithParsed(root, { schemaVersion: { toJSON: () => undefined } });
    expect(run).toThrow('Unknown schemaVersion: null. Supported: v1 (no field), v2.');
  });

  it('when the file contains malformed JSON, should propagate the parse error', () => {
    // given: a file that is not valid JSON
    // when: readResult parses it
    // then: a SyntaxError surfaces rather than a schema-version error
    const root = makeDir();
    const file = writeJson(root, 'broken.json', '{not json');
    expect(() => readResult(file)).toThrow(SyntaxError);
  });
});

describe('integration — writeResult and readResult round trip', () => {
  it('when a v1 result is written, should serialize pretty JSON without a schemaVersion field', () => {
    // given: a v1 result object without schemaVersion
    // when: writeResult writes it and readResult reads it back
    // then: the file is 2-space pretty JSON and the round trip preserves the object
    const root = makeDir();
    const file = join(root, 'roundtrip-v1.json');
    const v1 = { rid: 'r-1', candidates: [{ id: 'W1' }] } as unknown as DecompositionResult;
    writeResult(file, v1);
    const raw = readFileSync(file, 'utf8');
    expect(raw).toBe(JSON.stringify(v1, null, 2));
    expect(readResult(file)).toEqual(v1);
  });

  it('when a v2 result is written, should preserve the schemaVersion discriminator on disk', () => {
    // given: a v2 result carrying schemaVersion v2 and a passes array
    // when: writeResult writes it and readResult reads it back
    // then: the parsed file still carries schemaVersion v2 and the passes payload
    const root = makeDir();
    const file = join(root, 'roundtrip-v2.json');
    const v2 = { schemaVersion: 'v2', rid: 'r-2', passes: [] } as unknown as DecompositionResultV2;
    writeResult(file, v2);
    const raw = readFileSync(file, 'utf8');
    expect(JSON.parse(raw)).toEqual(v2);
    const loaded = readResult(file);
    expect(loaded).toEqual(v2);
    expect((loaded as DecompositionResultV2).schemaVersion).toBe('v2');
  });
});

describe('a11y — error surface', () => {
  it('when UnknownSchemaVersionError is constructed, should expose a stable name and code', () => {
    // given: a message passed directly to the error constructor
    // when: the error is inspected
    // then: it is an Error with the stable name and UNKNOWN_SCHEMA_VERSION code
    const error = new UnknownSchemaVersionError('bad schema');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('UnknownSchemaVersionError');
    expect(error.code).toBe('UNKNOWN_SCHEMA_VERSION');
    expect(error.message).toBe('bad schema');
  });

  it('when readResult rejects a file, should throw with a migration hint listing supported schemas', () => {
    // given: an unsupported schemaVersion file
    // when: readResult throws
    // then: the message names the unsupported value and both supported schemas
    const root = makeDir();
    const file = writeJson(root, 'v9.json', JSON.stringify({ schemaVersion: 'v9' }));
    let caught: unknown;
    try {
      readResult(file);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UnknownSchemaVersionError);
    expect((caught as UnknownSchemaVersionError).code).toBe('UNKNOWN_SCHEMA_VERSION');
    expect((caught as Error).message).toBe(
      'Unknown schemaVersion: v9. Supported: v1 (no field), v2.'
    );
  });
});
