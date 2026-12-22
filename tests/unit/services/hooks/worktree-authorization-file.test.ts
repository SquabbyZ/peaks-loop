// tests/unit/services/hooks/worktree-authorization-file.test.ts
//
// On-disk worktree authorization records: fingerprint derivation, strict
// fail-closed file validation, atomic writes, consume and revoke.
//
// Dimensions covered:
//   - behavior:    fingerprinting, validation, append, consume and revoke
//   - integration: real temp-dir JSON files and the session path resolver
//   - a11y:        named error class and refusal messages
// Omitted:
//   - render: no formatted output surface; only structured records and errors

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  WorktreeAuthFileInvalidError,
  clearAllGrants,
  currentAuthFingerprint,
  markConsumed,
  readAuthorization,
  syntheticAllow,
  worktreeAuthFilePath,
  writeAuthorization
} from '../../../../src/services/hooks/worktree-authorization-file.js';
import type {
  WorktreeAuthCheckInput,
  WorktreeAuthorization
} from '../../../../src/services/hooks/worktree-authorization-types.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions(
  'tests/unit/services/hooks/worktree-authorization-file.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'no formatted output surface; records and errors are structured' }]
);

const SESSION_ID = '2026-12-22-session-auth';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-worktree-auth-'));
  roots.push(root);
  return root;
}

function makeAuth(overrides: Partial<WorktreeAuthorization> = {}): WorktreeAuthorization {
  return {
    operation: 'git-worktree',
    reason: 'needed for task',
    promptHash: null,
    requestId: null,
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-12-31T00:00:00.000Z',
    consume: true,
    consumed: false,
    ...overrides
  };
}

function writeRawAuthFile(root: string, value: unknown, raw = false): string {
  const path = worktreeAuthFilePath(root, SESSION_ID);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, raw ? String(value) : `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return path;
}

function makeCheckInput(overrides: Partial<WorktreeAuthCheckInput> = {}): WorktreeAuthCheckInput {
  return {
    projectRoot: 'D:/tmp/project',
    sessionId: SESSION_ID,
    toolName: 'Bash',
    command: null,
    isolation: null,
    requestId: null,
    leaseId: null,
    containerLeaseId: null,
    ...overrides
  };
}

describe('Scenario: behavior — fingerprints and error shape', () => {
  it('when given session, tool and args, should derive a 16-hex sha1 fingerprint', () => {
    // given: a check input with a command and isolation value
    // when: currentAuthFingerprint hashes the four-part seed
    // then: it matches the sha1 prefix and changes when any seed part changes
    const input = makeCheckInput({ command: 'git worktree add ../w', isolation: 'worktree' });
    const expectedSeed = `${SESSION_ID}|Bash|git worktree add ../w|worktree`;
    const expected = createHash('sha1').update(expectedSeed).digest('hex').slice(0, 16);

    const fingerprint = currentAuthFingerprint(input);
    expect(fingerprint).toBe(expected);
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(currentAuthFingerprint(makeCheckInput())).not.toBe(fingerprint);
    expect(currentAuthFingerprint({ ...input, toolName: 'Agent' })).not.toBe(fingerprint);
    expect(currentAuthFingerprint({ ...input, command: 'git worktree remove ../w' })).not.toBe(
      fingerprint
    );
    expect(currentAuthFingerprint({ ...input, sessionId: 'other-session' })).not.toBe(fingerprint);
  });

  it('when a check input has null args, should hash empty segments for those args', () => {
    // given: a check input whose command and isolation are both null
    // when: currentAuthFingerprint derives the seed
    // then: null args collapse to empty strings
    const expectedSeed = `${SESSION_ID}|Bash||`;
    const expected = createHash('sha1').update(expectedSeed).digest('hex').slice(0, 16);
    expect(currentAuthFingerprint(makeCheckInput())).toBe(expected);
  });

  it('when constructed directly, should expose its name and path fields', () => {
    // given: an explicit path passed to the error constructor
    // when: a WorktreeAuthFileInvalidError is built
    // then: the error carries the stable name and path property
    const err = new WorktreeAuthFileInvalidError('bad file', { path: 'C:/tmp/auth.json' });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('WorktreeAuthFileInvalidError');
    expect(err.path).toBe('C:/tmp/auth.json');
    expect(err.message).toBe('bad file');
  });
});

describe('Scenario: integration — session file path and read validation', () => {
  it('when asked for the auth file path, should join the session dir and file name', () => {
    // given: a temp project root and session id
    // when: worktreeAuthFilePath resolves the location
    // then: it points at worktree-auth.json inside the canonical session dir
    const root = makeRoot();
    expect(worktreeAuthFilePath(root, SESSION_ID)).toBe(
      join(getSessionDir(root, SESSION_ID), 'worktree-auth.json')
    );
    expect(() => worktreeAuthFilePath(root, '../escape')).toThrow(/Invalid session id/);
  });

  it('when no auth file exists, should return null without error', () => {
    // given: a temp project root with no worktree-auth.json
    // when: readAuthorization runs
    // then: it returns null and does not create the file
    const root = makeRoot();
    expect(readAuthorization(root, SESSION_ID)).toBeNull();
    expect(existsSync(worktreeAuthFilePath(root, SESSION_ID))).toBe(false);
  });

  it('when the auth file contains invalid JSON, should throw a named invalid-file error', () => {
    // given: a worktree-auth.json containing malformed JSON
    // when: readAuthorization parses the file
    // then: it throws WorktreeAuthFileInvalidError carrying the path and parse detail
    const root = makeRoot();
    const path = writeRawAuthFile(root, '{not json', true);
    let caught: unknown;
    try {
      readAuthorization(root, SESSION_ID);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorktreeAuthFileInvalidError);
    expect((caught as WorktreeAuthFileInvalidError).name).toBe('WorktreeAuthFileInvalidError');
    expect((caught as WorktreeAuthFileInvalidError).path).toBe(path);
    expect((caught as Error).message).toMatch(/invalid JSON/);
  });

  it('when the file shape violates the schema, should throw the shape error for each case', () => {
    // given: malformed AuthorizationFile and grant candidates
    // when: readAuthorization validates each parsed document
    // then: every candidate is rejected with the shape-mismatch error
    const root = makeRoot();
    const baseGrant = makeAuth();
    const validFile = {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [baseGrant]
    };
    const invalidDocuments: unknown[] = [
      null,
      'plain string',
      [],
      { ...validFile, schemaVersion: 2 },
      { ...validFile, sessionId: 42 },
      { ...validFile, createdAt: null },
      { ...validFile, grants: 'not-an-array' },
      { ...validFile, grants: [null] },
      { ...validFile, grants: [{ ...baseGrant, operation: 'unknown-op' }] },
      { ...validFile, grants: [{ ...baseGrant, reason: 7 }] },
      { ...validFile, grants: [{ ...baseGrant, issuedAt: 1 }] },
      { ...validFile, grants: [{ ...baseGrant, expiresAt: 1 }] },
      { ...validFile, grants: [{ ...baseGrant, promptHash: 3 }] },
      { ...validFile, grants: [{ ...baseGrant, requestId: 3 }] },
      { ...validFile, grants: [{ ...baseGrant, consume: 'yes' }] },
      { ...validFile, grants: [{ ...baseGrant, consumed: 0 }] },
      {
        ...validFile,
        grants: [{ ...baseGrant, promptHash: undefined, requestId: undefined }]
      }
    ];

    for (const doc of invalidDocuments) {
      writeRawAuthFile(root, doc);
      expect(() => readAuthorization(root, SESSION_ID)).toThrow(WorktreeAuthFileInvalidError);
      expect(() => readAuthorization(root, SESSION_ID)).toThrow(/shape does not match/);
    }
  });

  it('when the stored sessionId differs from the caller, should refuse with a mismatch message', () => {
    // given: a valid AuthorizationFile written for another session
    // when: readAuthorization runs for this session
    // then: it throws the sessionId mismatch error naming both sides
    const root = makeRoot();
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: 'other-session',
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: []
    });
    expect(() => readAuthorization(root, SESSION_ID)).toThrow(
      `worktree-auth.json: sessionId mismatch (file=other-session, caller=${SESSION_ID})`
    );
  });

  it('when a valid file lists all operation types, should return the parsed grants', () => {
    // given: a valid AuthorizationFile with every operation type and optional fields
    // when: readAuthorization parses it
    // then: the complete structured record is returned
    const root = makeRoot();
    const grants: WorktreeAuthorization[] = [
      makeAuth({ operation: 'git-worktree', promptHash: 'abc123', requestId: 'rid-1' }),
      makeAuth({ operation: 'agent-isolation-worktree' }),
      makeAuth({ operation: 'git-stash-mutating' }),
      makeAuth({ operation: 'git-worktree-other' })
    ];
    const file = {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants
    };
    writeRawAuthFile(root, file);
    expect(readAuthorization(root, SESSION_ID)).toEqual(file);
  });
});

describe('Scenario: behavior — writes, consume and revoke', () => {
  it('when authorizing twice, should append grants and preserve createdAt', () => {
    // given: an existing file with a fixed createdAt and one grant
    // when: writeAuthorization appends a second grant
    // then: the new file keeps createdAt and carries both grants in order
    const root = makeRoot();
    const first = makeAuth({ reason: 'first' });
    const second = makeAuth({ reason: 'second', consume: false });
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2020-01-01T00:00:00.000Z',
      grants: [first]
    });

    writeAuthorization(root, SESSION_ID, second);

    const stored = readAuthorization(root, SESSION_ID);
    expect(stored).toEqual({
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2020-01-01T00:00:00.000Z',
      grants: [first, second]
    });
    const raw = readFileSync(worktreeAuthFilePath(root, SESSION_ID), 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(JSON.parse(raw)).toEqual(stored);
  });

  it('when no auth file exists yet, should create directories and stamp createdAt', () => {
    // given: a fresh project root with no session directory
    // when: writeAuthorization writes the first grant
    // then: the session directories and a valid AuthorizationFile are written
    const root = makeRoot();
    const grant = makeAuth();
    writeAuthorization(root, SESSION_ID, grant);

    const stored = readAuthorization(root, SESSION_ID);
    expect(stored).not.toBeNull();
    expect(stored?.schemaVersion).toBe(1);
    expect(stored?.sessionId).toBe(SESSION_ID);
    expect(Number.isNaN(Date.parse(stored?.createdAt ?? ''))).toBe(false);
    expect(stored?.grants).toEqual([grant]);
  });

  it('when a matching grant exists, should mark only it consumed by grant fields', () => {
    // given: a file with a matching grant and a different grant
    // when: markConsumed receives a clone with the same identifying fields
    // then: only the matching grant is flagged consumed
    const root = makeRoot();
    const target = makeAuth({ reason: 'consume me', promptHash: null });
    const other = makeAuth({ reason: 'keep me', issuedAt: '2026-02-02T00:00:00.000Z' });
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [other, target]
    });

    markConsumed(root, SESSION_ID, { ...target, promptHash: 'different-hash' });

    const stored = readAuthorization(root, SESSION_ID);
    expect(stored?.grants[0]).toEqual(other);
    expect(stored?.grants[1]).toEqual({ ...target, consumed: true });
    expect(stored?.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('when the auth file has vanished, should treat markConsumed as a no-op', () => {
    // given: a project root with no auth file
    // when: markConsumed runs
    // then: it returns without creating a partial file
    const root = makeRoot();
    markConsumed(root, SESSION_ID, makeAuth());
    expect(existsSync(worktreeAuthFilePath(root, SESSION_ID))).toBe(false);
  });

  it('when no auth file exists, should remove zero grants', () => {
    // given: a project root without a worktree-auth.json
    // when: clearAllGrants runs
    // then: it reports zero removed and writes nothing
    const root = makeRoot();
    expect(clearAllGrants(root, SESSION_ID)).toEqual({ removed: 0 });
    expect(existsSync(worktreeAuthFilePath(root, SESSION_ID))).toBe(false);
  });

  it('when all grants are unconsumed, should delete the file and report the count', () => {
    // given: a file with two unconsumed grants
    // when: clearAllGrants revokes pending grants
    // then: both are removed, the count is two and the file is gone
    const root = makeRoot();
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [makeAuth({ consumed: false }), makeAuth({ consumed: false, reason: 'second' })]
    });

    expect(clearAllGrants(root, SESSION_ID)).toEqual({ removed: 2 });
    expect(existsSync(worktreeAuthFilePath(root, SESSION_ID))).toBe(false);
  });

  it('when consumed and unconsumed grants are mixed, should keep only consumed grants', () => {
    // given: a file with one consumed and two unconsumed grants
    // when: clearAllGrants revokes pending grants
    // then: only the consumed grant remains in the rewritten file
    const root = makeRoot();
    const kept = makeAuth({ consumed: true, reason: 'done' });
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [kept, makeAuth({ consumed: false }), makeAuth({ consumed: false, reason: 'x' })]
    });

    expect(clearAllGrants(root, SESSION_ID)).toEqual({ removed: 2 });
    const stored = readAuthorization(root, SESSION_ID);
    expect(stored).toEqual({
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [kept]
    });
  });

  it('when all grants are already consumed, should rewrite the file with zero removed', () => {
    // given: a file whose grants are all consumed
    // when: clearAllGrants runs
    // then: nothing is removed and the consumed grant list is preserved
    const root = makeRoot();
    const kept = makeAuth({ consumed: true });
    writeRawAuthFile(root, {
      schemaVersion: 1,
      sessionId: SESSION_ID,
      createdAt: '2026-01-01T00:00:00.000Z',
      grants: [kept]
    });

    expect(clearAllGrants(root, SESSION_ID)).toEqual({ removed: 0 });
    expect(readAuthorization(root, SESSION_ID)?.grants).toEqual([kept]);
  });

  it('when syntheticAllow is requested, should return the passthrough allow record', () => {
    // given: no inputs beyond the function call
    // when: syntheticAllow builds the passthrough grant
    // then: it has stable epoch bounds and multi-use passthrough flags
    expect(syntheticAllow()).toEqual({
      operation: 'git-worktree',
      reason: 'passthrough',
      promptHash: null,
      requestId: null,
      issuedAt: '1970-01-01T00:00:00.000Z',
      expiresAt: '9999-12-31T23:59:59.999Z',
      consume: false,
      consumed: true
    });
  });
});
