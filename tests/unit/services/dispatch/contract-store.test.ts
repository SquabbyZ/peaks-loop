// tests/unit/services/dispatch/contract-store.test.ts
//
// Behavior coverage for the contract broadcast store: path resolution,
// canonical hashing, write/read/list round-trips, validation refusals,
// orphan TTL checks, and prompt-injection formatting.
//
// Dimensions covered: behavior (hash, formatting, lookup), integration
// (real contract files under os.tmpdir()), a11y (typed error messages).
// Omitted: render (the injection block is plain text asserted as strings,
// no CLI/stdout rendering surface).

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  CONTRACT_TTL_DAYS,
  ContractStoreError,
  contractPath,
  contractsDir,
  formatContractInjection,
  hashContract,
  isOrphanContract,
  listContracts,
  readContract,
  writeContract,
  type SliceContract,
  type WriteContractInput
} from '../../../../src/services/dispatch/contract-store.js';

declareDimensions(
  'tests/unit/services/dispatch/contract-store.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns typed objects and plain text, no rendered CLI output' }]
);

let projectRoot: string;
let cleanupDirs: string[];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function baseInput(overrides: Partial<WriteContractInput> = {}): WriteContractInput {
  return {
    sliceId: 's1',
    sessionId: 'sess-1',
    exports: ['beta', 'alpha'],
    types: ['SliceContract'],
    publicSignatures: ['run(): void', 'stop(): void'],
    ...overrides
  };
}

beforeEach(() => {
  cleanupDirs = [];
  projectRoot = makeDir('peaks-contract-root-');
});

afterEach(() => {
  for (const dir of cleanupDirs) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  cleanupDirs = [];
});

describe('integration — path resolution and contract writing', () => {
  it('when the session id is resolvable, should resolve the contracts directory and file path', () => {
    // given: a valid project root and session id
    // when: the contracts directory and contract path are resolved
    // then: both paths are under the session dispatch/contracts directory
    const dir = contractsDir(projectRoot, 'sess-1');
    const file = contractPath(projectRoot, 'sess-1', 'slice-a');
    expect(dir).not.toBeNull();
    expect(dir?.replace(/\\/g, '/')).toContain('/.peaks/_runtime/sess-1/dispatch/contracts');
    expect(file?.replace(/\\/g, '/').endsWith('/dispatch/contracts/slice-a.json')).toBe(true);
  });

  it('when the session id cannot name a session dir, should return null paths', () => {
    // given: a traversal-shaped session id
    // when: the contracts directory and contract path are resolved
    // then: both resolve to null
    expect(contractsDir(projectRoot, '../escape')).toBeNull();
    expect(contractPath(projectRoot, '../escape', 'slice-a')).toBeNull();
  });

  it('when a contract is written, should persist it with a computed hash and default timestamp', () => {
    // given: a valid contract input without completedAt
    // when: the contract is written
    // then: the file exists, is valid JSON, and matches the returned contract
    const { path, contract } = writeContract(projectRoot, 'sess-1', baseInput());
    expect(existsSync(path)).toBe(true);
    expect(contract.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(contract.contractHash).toBe(
      hashContract({ ...baseInput(), completedAt: contract.completedAt })
    );
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as SliceContract;
    expect(onDisk).toEqual(contract);
    expect(readFileSync(path, 'utf8').endsWith('\n')).toBe(true);
  });

  it('when a contract is written with an explicit completedAt and broadcastTo, should keep both', () => {
    // given: an input with an explicit timestamp and downstream slice list
    // when: the contract is written
    // then: the returned contract preserves the timestamp and broadcast targets
    const { contract } = writeContract(
      projectRoot,
      'sess-1',
      baseInput({ completedAt: '2026-12-01T00:00:00.000Z', broadcastTo: ['s3', 's2'] })
    );
    expect(contract.completedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(contract.broadcastTo).toEqual(['s3', 's2']);
  });

  it('when a contract is written a second time, should overwrite in place when the directory already exists', () => {
    // given: an existing session contract
    // when: the same slice contract is written again with a changed export list
    // then: the file is replaced and reads back the new content
    writeContract(projectRoot, 'sess-1', baseInput());
    const { path, contract } = writeContract(
      projectRoot,
      'sess-1',
      baseInput({ exports: ['gamma'] })
    );
    expect(contract.exports).toEqual(['gamma']);
    expect(readContract(projectRoot, 'sess-1', 's1')).toEqual(contract);
    expect(readFileSync(path, 'utf8')).toContain('gamma');
  });

  it('when the caller mutates its input arrays, should keep the stored contract snapshot', () => {
    // given: an input with mutable arrays
    // when: the contract is written and the input arrays are mutated
    // then: the returned contract keeps copies of the arrays
    const exports = ['a', 'b'];
    const { contract } = writeContract(projectRoot, 'sess-1', baseInput({ exports }));
    exports.push('mutated');
    expect(contract.exports).toEqual(['a', 'b']);
  });

  it('when contract inputs are missing required values, should throw ContractStoreError', () => {
    // given: empty project roots, empty session ids, empty slice ids, and non-array fields
    // when: each invalid contract is written
    // then: every refusal is a typed ContractStoreError with the documented message
    expect(() => writeContract('', 'sess-1', baseInput())).toThrow(ContractStoreError);
    expect(() => writeContract(projectRoot, '', baseInput())).toThrow(
      'projectRoot and sessionId are required'
    );
    expect(() => writeContract(projectRoot, 'sess-1', baseInput({ sliceId: '' }))).toThrow(
      'sliceId is required'
    );
    expect(() =>
      writeContract(projectRoot, 'sess-1', {
        ...baseInput(),
        exports: 'nope'
      } as unknown as WriteContractInput)
    ).toThrow('exports, types, publicSignatures must be arrays');
    expect(() =>
      writeContract(projectRoot, 'sess-1', {
        ...baseInput(),
        types: null
      } as unknown as WriteContractInput)
    ).toThrow('exports, types, publicSignatures must be arrays');
    expect(() =>
      writeContract(projectRoot, 'sess-1', {
        ...baseInput(),
        publicSignatures: {}
      } as unknown as WriteContractInput)
    ).toThrow('exports, types, publicSignatures must be arrays');
  });

  it('when the session id is unsafe, should refuse the write with a typed error', () => {
    // given: a session id that escapes the runtime directory
    // when: the contract is written
    // then: the write is refused with the invalid-session message
    expect(() => writeContract(projectRoot, '../escape', baseInput())).toThrow(ContractStoreError);
    expect(() => writeContract(projectRoot, '../escape', baseInput())).toThrow(
      'Invalid session id: ../escape (must be a single path segment)'
    );
  });
});

describe('behavior — hashing and reading', () => {
  it('when arrays are reordered, should produce the same canonical contract hash', () => {
    // given: two inputs differing only in array order and broadcastTo order
    // when: both are hashed
    // then: the hashes are equal
    const a = hashContract(
      baseInput({
        exports: ['b', 'a'],
        types: ['T2', 'T1'],
        publicSignatures: ['y', 'x'],
        broadcastTo: ['c', 'b']
      })
    );
    const b = hashContract(
      baseInput({
        exports: ['a', 'b'],
        types: ['T1', 'T2'],
        publicSignatures: ['x', 'y'],
        broadcastTo: ['b', 'c']
      })
    );
    expect(a).toBe(b);
  });

  it('when content or optional fields differ, should produce different hashes', () => {
    // given: inputs differing by slice id, timestamp, broadcast targets, or undefined timestamp
    // when: each is hashed
    // then: only the undefined-timestamp variant matches the base hash
    const base = baseInput();
    const baseHash = hashContract(base);
    expect(hashContract(baseInput({ sliceId: 's2' }))).not.toBe(baseHash);
    expect(hashContract(baseInput({ completedAt: '2026-12-01T00:00:00.000Z' }))).not.toBe(baseHash);
    expect(hashContract(baseInput({ broadcastTo: ['s2'] }))).not.toBe(baseHash);
    const undefinedTimestamp = { ...base, completedAt: undefined } as unknown as WriteContractInput;
    expect(hashContract(undefinedTimestamp)).toBe(baseHash);
  });

  it('when a contract is missing or the session id is invalid, should read as null', () => {
    // given: a valid session with no contracts and a traversal session id
    // when: a contract is read
    // then: both return null
    expect(readContract(projectRoot, 'sess-1', 'missing')).toBeNull();
    expect(readContract(projectRoot, '../escape', 's1')).toBeNull();
  });

  it('when the contract file contains invalid JSON, should throw a ContractStoreError naming the path', () => {
    // given: a corrupt contract file on disk
    // when: the contract is read
    // then: the parse failure is surfaced as ContractStoreError with the path
    const path = contractPath(projectRoot, 'sess-bad', 'broken');
    expect(path).not.toBeNull();
    if (path === null) throw new Error('unreachable');
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '{not-json', 'utf8');
    let caught: unknown;
    try {
      readContract(projectRoot, 'sess-bad', 'broken');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ContractStoreError);
    expect((caught as Error).message).toContain('failed to parse contract at');
    expect((caught as Error).message).toContain(path);
  });

  it('when a session has several contracts, should list them sorted by slice id and ignore non-json files', () => {
    // given: contracts written out of order plus a stray text file
    // when: the session contracts are listed
    // then: json contracts come back sorted by sliceId
    writeContract(projectRoot, 'sess-list', baseInput({ sliceId: 'zz' }));
    writeContract(projectRoot, 'sess-list', baseInput({ sliceId: 'aa' }));
    writeContract(projectRoot, 'sess-list', baseInput({ sliceId: 'mm' }));
    const dir = contractsDir(projectRoot, 'sess-list');
    if (dir === null) throw new Error('unreachable');
    writeFileSync(join(dir, 'notes.txt'), 'ignored', 'utf8');
    expect(listContracts(projectRoot, 'sess-list').map((c) => c.sliceId)).toEqual([
      'aa',
      'mm',
      'zz'
    ]);
  });

  it('when the session id is invalid or the contracts directory is absent, should list an empty array', () => {
    // given: a traversal session id and a valid session with no directory
    // when: contracts are listed
    // then: both return an empty list
    expect(listContracts(projectRoot, '../escape')).toEqual([]);
    expect(listContracts(projectRoot, 'sess-none')).toEqual([]);
  });
});

describe('integration — orphan TTL detection', () => {
  it('when the session id is invalid or the contract is missing, should report orphaned', () => {
    // given: an invalid session id and a missing slice contract
    // when: orphan status is checked
    // then: both read as orphaned
    expect(isOrphanContract({ projectRoot, sessionId: '../escape', sliceId: 's1' })).toBe(true);
    expect(isOrphanContract({ projectRoot, sessionId: 'sess-1', sliceId: 'missing' })).toBe(true);
  });

  it('when a contract was just written, should not be orphaned', () => {
    // given: a freshly written contract
    // when: orphan status is checked with the current clock
    // then: the age is inside the TTL
    writeContract(projectRoot, 'sess-ttl', baseInput());
    expect(isOrphanContract({ projectRoot, sessionId: 'sess-ttl', sliceId: 's1' })).toBe(false);
  });

  it('when the contract is older than the TTL, should report orphaned', () => {
    // given: a contract whose mtime is set beyond CONTRACT_TTL_DAYS
    // when: orphan status is checked with the default clock
    // then: the old file is orphaned
    const { path } = writeContract(projectRoot, 'sess-old', baseInput());
    const oldDate = new Date(Date.now() - (CONTRACT_TTL_DAYS + 1) * 24 * 60 * 60 * 1000);
    utimesSync(path, oldDate, oldDate);
    expect(isOrphanContract({ projectRoot, sessionId: 'sess-old', sliceId: 's1' })).toBe(true);
  });

  it('when an explicit now is given at the TTL edge, should judge age against that clock', () => {
    // given: a fresh contract and two explicit clocks, one within and one past the TTL
    // when: orphan status is checked with each clock
    // then: only the clock past the TTL reports orphaned
    const { path } = writeContract(projectRoot, 'sess-edge', baseInput());
    const mtimeMs = statSync(path).mtimeMs;
    const ttlMs = CONTRACT_TTL_DAYS * 24 * 60 * 60 * 1000;
    expect(
      isOrphanContract({
        projectRoot,
        sessionId: 'sess-edge',
        sliceId: 's1',
        now: new Date(mtimeMs + ttlMs - 1000)
      })
    ).toBe(false);
    expect(
      isOrphanContract({
        projectRoot,
        sessionId: 'sess-edge',
        sliceId: 's1',
        now: new Date(mtimeMs + ttlMs + 1000)
      })
    ).toBe(true);
  });
});

describe('a11y — prompt injection formatting and error surface', () => {
  it('when no contracts are supplied, should return an empty block', () => {
    // given: an empty contract list
    // when: the injection block is formatted
    // then: the result is an empty string
    expect(formatContractInjection([])).toBe('');
  });

  it('when a contract has surface entries, should format exports, types, signatures, and the hash prefix', () => {
    // given: one written contract with exports, types, and two signatures
    // when: the injection block is formatted
    // then: every entry appears with the 12-character hash prefix
    const { contract } = writeContract(projectRoot, 'sess-fmt', {
      ...baseInput(),
      completedAt: '2026-12-01T00:00:00.000Z'
    });
    const block = formatContractInjection([contract]);
    expect(block).toContain(
      '## Ancestor slice contracts (do not import source — use this surface)'
    );
    expect(block).toContain(
      `### slice s1 (completed 2026-12-01T00:00:00.000Z, hash=${contract.contractHash.slice(0, 12)})`
    );
    expect(block).toContain('- exports: beta, alpha');
    expect(block).toContain('- types: SliceContract');
    expect(block).toContain('- publicSignatures:');
    expect(block).toContain('  - `run(): void`');
    expect(block).toContain('  - `stop(): void`');
  });

  it('when a contract has empty surface lists, should render the none placeholders', () => {
    // given: a contract with empty exports, types, and signatures
    // when: the injection block is formatted
    // then: each empty section uses its documented placeholder
    const contract: SliceContract = {
      sliceId: 'empty',
      sessionId: 'sess-1',
      completedAt: '2026-12-01T00:00:00.000Z',
      exports: [],
      types: [],
      publicSignatures: [],
      contractHash: 'abcdef0123456789'
    };
    expect(formatContractInjection([contract])).toBe(
      [
        '## Ancestor slice contracts (do not import source — use this surface)',
        '',
        '### slice empty (completed 2026-12-01T00:00:00.000Z, hash=abcdef012345)',
        '- exports: (none)',
        '- types: (none)',
        '- publicSignatures:',
        '  - (none)'
      ].join('\n')
    );
  });

  it('when multiple contracts are supplied, should render one block per contract in order', () => {
    // given: two contracts ordered b then a
    // when: the injection block is formatted
    // then: both slice headings appear in the supplied order
    const contracts: SliceContract[] = [
      {
        sliceId: 'b',
        sessionId: 's',
        completedAt: '2026-01-02T00:00:00.000Z',
        exports: ['x'],
        types: [],
        publicSignatures: [],
        contractHash: 'bbbbbbbbbbbbbbbb'
      },
      {
        sliceId: 'a',
        sessionId: 's',
        completedAt: '2026-01-01T00:00:00.000Z',
        exports: [],
        types: ['Y'],
        publicSignatures: ['z()'],
        contractHash: 'aaaaaaaaaaaaaaaa'
      }
    ];
    const block = formatContractInjection(contracts);
    const bIndex = block.indexOf('### slice b');
    const aIndex = block.indexOf('### slice a');
    expect(bIndex).toBeGreaterThan(-1);
    expect(aIndex).toBeGreaterThan(bIndex);
    expect(block).toContain('- exports: x');
    expect(block).toContain('- types: Y');
    expect(block).toContain('  - `z()`');
  });

  it('when ContractStoreError is constructed, should expose its name and code', () => {
    // given: a message
    // when: a ContractStoreError is constructed
    // then: the instance carries the typed code, name, and message
    const error = new ContractStoreError('boom');
    expect(error.name).toBe('ContractStoreError');
    expect(error.code).toBe('CONTRACT_STORE_ERROR');
    expect(error.message).toBe('boom');
    expect(error).toBeInstanceOf(Error);
  });
});
