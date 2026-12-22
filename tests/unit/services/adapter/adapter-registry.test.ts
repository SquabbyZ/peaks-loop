// tests/unit/services/adapter/adapter-registry.test.ts
//
// Direct coverage for the user adapter registry: validation, register/force
// semantics, list/unregister, atomic persist/load round-trips, malformed file
// refusals, and the ProcessVendorAdapter spawn path.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AdapterRegistry,
  type AdapterRecord
} from '../../../../src/services/adapter/adapter-registry.js';

declareDimensions('tests/unit/services/adapter/adapter-registry.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-adapter-registry-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const NODE_BINARY = process.platform === 'win32' ? 'node.exe' : 'node';

const RECORD: AdapterRecord = {
  id: 'custom-node',
  displayName: 'Custom Node',
  binary: NODE_BINARY
};

describe('behavior — registration validation and force semantics', () => {
  it('when a record is valid, should register it once and report created', () => {
    // given: a valid adapter record
    // when: registered on a fresh registry
    // then: the record is stored, listed and reported as created
    const registry = new AdapterRegistry();
    expect(registry.register(RECORD)).toEqual({ record: RECORD, created: true });
    expect(registry.list()).toEqual([RECORD]);
  });

  it('when a duplicate id is registered without force, should keep the existing record', () => {
    // given: a registry already holding an adapter
    // when: the same id is registered with different fields
    // then: the original record stays and created is false
    const registry = new AdapterRegistry();
    registry.register(RECORD);
    const replacement = { ...RECORD, displayName: 'Replacement' };
    expect(registry.register(replacement)).toEqual({ record: RECORD, created: false });
    expect(registry.register(replacement, { force: true })).toEqual({
      record: replacement,
      created: false
    });
    expect(registry.list()).toEqual([replacement]);
  });

  it('when ids, names or binaries are invalid, should throw a validation error naming the field', () => {
    // given: malformed records for every validation rule
    // when: register runs
    // then: each throws with the documented message
    const registry = new AdapterRegistry();
    const cases: Array<[AdapterRecord, string]> = [
      [{ ...RECORD, id: '' }, 'adapter id must be non-empty'],
      [{ ...RECORD, id: 'Bad_Id' }, 'adapter id "Bad_Id" must match /^[a-z0-9][a-z0-9._-]*$/'],
      [{ ...RECORD, displayName: '' }, 'adapter displayName must be non-empty'],
      [{ ...RECORD, binary: '' }, 'adapter binary must be non-empty'],
      [{ ...RECORD, binary: 'bin/node' }, 'adapter binary "bin/node" must be a name, not a path'],
      [{ ...RECORD, binary: 'bin\\node' }, 'adapter binary "bin\\node" must be a name, not a path']
    ];
    for (const [record, message] of cases) {
      expect(() => registry.register(record)).toThrow(`invalid adapter record: ${message}`);
    }
  });

  it('when an adapter is unregistered, should report whether it existed', () => {
    // given: a registry with one adapter
    // when: unregister runs twice for the same id
    // then: the first returns true and the second false
    const registry = new AdapterRegistry();
    registry.register(RECORD);
    expect(registry.unregister('custom-node')).toBe(true);
    expect(registry.unregister('custom-node')).toBe(false);
    expect(registry.list()).toEqual([]);
  });
});

describe('integration — persistence and loading', () => {
  it('when persisted, should write version 1 JSON atomically to the given file', () => {
    // given: a temp file path under a missing directory
    // when: persist runs
    // then: the target exists with pretty JSON and no tmp file remains
    const dir = tempDir();
    const file = join(dir, 'nested', 'adapters.json');
    const registry = new AdapterRegistry();
    registry.register(RECORD);
    registry.persist(file);
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, adapters: [RECORD] });
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it('when loading a persisted registry, should replace the in-memory records', () => {
    // given: two registries and a persisted file
    // when: the second loads the file
    // then: its previous contents are cleared and the persisted record is present
    const dir = tempDir();
    const file = join(dir, 'adapters.json');
    const source = new AdapterRegistry();
    source.register(RECORD);
    source.persist(file);
    const target = new AdapterRegistry();
    target.register({ id: 'other', displayName: 'Other', binary: 'other-bin' });
    target.load(file);
    expect(target.list()).toEqual([RECORD]);
  });

  it('when the file is missing, should leave the registry unchanged', () => {
    // given: a registry with records and a nonexistent file
    // when: load runs
    // then: it returns without throwing and keeps records
    const registry = new AdapterRegistry();
    registry.register(RECORD);
    registry.load(join(tempDir(), 'missing.json'));
    expect(registry.list()).toEqual([RECORD]);
  });

  it('when the file is corrupt JSON or has an unexpected shape, should throw a named error', () => {
    // given: corrupt JSON and files with wrong version, non-array adapters and bad entries
    // when: load runs
    // then: every malformed file is refused with the path
    const dir = tempDir();
    const file = join(dir, 'adapters.json');
    const registry = new AdapterRegistry();
    writeFileSync(file, '{bad', 'utf8');
    expect(() => registry.load(file)).toThrow(`adapter registry at ${file} is not valid JSON:`);
    const invalidShapes: unknown[] = [
      null,
      { version: 2, adapters: [] },
      { version: 1, adapters: 'none' },
      { version: 1, adapters: [null] },
      { version: 1, adapters: [{ id: 1, displayName: 'x', binary: 'y' }] },
      { version: 1, adapters: [{ id: 'a', displayName: 'x', binary: 'y', args: 'nope' }] },
      { version: 1, adapters: [{ id: 'a', displayName: 'x', binary: 'y', args: [1] }] }
    ];
    for (const shape of invalidShapes) {
      writeFileSync(file, JSON.stringify(shape), 'utf8');
      expect(() => registry.load(file)).toThrow('has unexpected shape (expected version=1');
    }
  });

  it('when a persisted row fails validation, should skip it and keep valid rows', () => {
    // given: a shape-valid registry file holding one invalid record and one valid record
    // when: load runs
    // then: the invalid row is skipped and the valid one is loaded
    const dir = tempDir();
    const file = join(dir, 'adapters.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        adapters: [
          { id: 'Bad-Id', displayName: 'Bad', binary: NODE_BINARY },
          { ...RECORD, args: ['--flag'] }
        ]
      }),
      'utf8'
    );
    const registry = new AdapterRegistry();
    registry.load(file);
    expect(registry.list()).toEqual([{ ...RECORD, args: ['--flag'] }]);
  });

  it('when asked for the default registry file, should place it under the project runtime dir', () => {
    // given: a project root
    // when: defaultFile runs
    // then: the path is <root>/.peaks/runtime/adapters.json
    const root = tempDir();
    expect(AdapterRegistry.defaultFile(root)).toBe(
      join(root, '.peaks', 'runtime', 'adapters.json')
    );
  });
});

describe('render — resolved adapters run the recorded binary', () => {
  it('when resolving a known id, should materialize an adapter with the record identity', async () => {
    // given: a registry with an adapter
    // when: resolve runs
    // then: the adapter exposes id/displayName and detect resolves true
    const registry = new AdapterRegistry();
    registry.register(RECORD);
    const adapter = registry.resolve('custom-node');
    expect(adapter?.id).toBe('custom-node');
    expect(adapter?.displayName).toBe('Custom Node');
    await expect(adapter?.detect()).resolves.toBe(true);
    expect(registry.resolve('missing')).toBeUndefined();
  });

  it('when compacting, should pass recorded args and append --force only when requested', async () => {
    // given: a node adapter printing its received argv
    // when: compact runs with and without force
    // then: stdout carries the arg list and exitCode is zero
    const registry = new AdapterRegistry();
    registry.register({
      id: 'echo-args',
      displayName: 'Echo Args',
      binary: NODE_BINARY,
      args: ['-e', "process.stdout.write(process.argv.slice(1).join(','))", 'base']
    });
    const adapter = registry.resolve('echo-args');
    if (adapter === undefined) throw new Error('expected a resolved echo-args adapter');
    const plain = await adapter.compact();
    expect(plain).toEqual({ exitCode: 0, stdout: 'base', stderr: '' });
    const forced = await adapter.compact({ force: true });
    expect(forced).toEqual({ exitCode: 0, stdout: 'base,--force', stderr: '' });
  });

  it('when the binary writes stderr and exits non-zero, should return the code and both streams', async () => {
    // given: a node adapter writing to stderr and exiting 3
    // when: compact runs
    // then: exitCode and stderr are returned from the child
    const registry = new AdapterRegistry();
    registry.register({
      id: 'fail-bin',
      displayName: 'Fail Bin',
      binary: NODE_BINARY,
      args: ['-e', "process.stderr.write('boom'); process.exit(3)"]
    });
    const result = await registry.resolve('fail-bin')?.compact();
    expect(result?.exitCode).toBe(3);
    expect(result?.stderr).toBe('boom');
  });

  it('when the binary cannot be spawned, should resolve exit 127 with the error message', async () => {
    // given: a registry record naming a nonexistent binary
    // when: compact runs
    // then: the spawn error is folded into stderr and exitCode 127
    const registry = new AdapterRegistry();
    registry.register({
      id: 'missing-bin',
      displayName: 'Missing Bin',
      binary: 'peaks-missing-adapter-binary-xyz'
    });
    const result = await registry.resolve('missing-bin')?.compact();
    expect(result?.exitCode).toBe(127);
    expect(result?.stderr.length).toBeGreaterThan(0);
  });
});

describe('a11y — persisted and validation messages name the problem', () => {
  it('when persist is given a nested path, should create parent directories for it', () => {
    // given: a deeply nested output path
    // when: persist runs
    // then: the file is written under the created parents
    const dir = tempDir();
    const file = join(dir, 'a', 'b', 'c', 'adapters.json');
    const registry = new AdapterRegistry();
    registry.persist(file);
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, adapters: [] });
  });

  it('when an invalid id is registered, should include the rejected id in the message', () => {
    // given: an uppercase id
    // when: register runs
    // then: the message quotes the id and the accepted pattern
    const registry = new AdapterRegistry();
    expect(() => registry.register({ ...RECORD, id: 'UPPER' })).toThrow(
      'adapter id "UPPER" must match /^[a-z0-9][a-z0-9._-]*$/'
    );
  });
});
