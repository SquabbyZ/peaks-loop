// tests/unit/services/code/step-08-session-readers.test.ts
//
// Branch coverage for the step-0.8 session readers: invalid session ids,
// missing files/directories, corrupt progress.json, field-shape validation,
// expected FS misses versus unexpected errors, and sorted ledger job ids.
//
// Dimensions covered: behavior, integration (real temp fs), render (progress
// and prompt return shapes), a11y (unexpected errors surface with their text).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ledgerJobIds,
  readProgressIfAny,
  readPromptFromLastPromptFile
} from '../../../../src/services/code/step-08-session-readers.js';

const fsControl = vi.hoisted(() => ({
  readError: null as null | { match: string; error: Error },
  readdirError: null as null | { match: string; error: Error }
}));

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  const readFile = actual.readFileSync as unknown as (p: unknown, o?: unknown) => unknown;
  const readDir = actual.readdirSync as unknown as (p: unknown, o?: unknown) => unknown;
  return {
    ...actual,
    readFileSync: (path: unknown, options?: unknown): unknown => {
      if (fsControl.readError && String(path).includes(fsControl.readError.match)) {
        throw fsControl.readError.error;
      }
      return readFile(path, options);
    },
    readdirSync: (path: unknown, options?: unknown): unknown => {
      if (fsControl.readdirError && String(path).includes(fsControl.readdirError.match)) {
        throw fsControl.readdirError.error;
      }
      return readDir(path, options);
    }
  };
});

declareDimensions('tests/unit/services/code/step-08-session-readers.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-step08-readers-'));
  roots.push(root);
  return root;
}

function sessionDir(root: string, sessionId = 'sid-readers'): string {
  return join(root, '.peaks', '_runtime', sessionId);
}

function writeProgress(root: string, jid: string, body: unknown): void {
  const dir = join(sessionDir(root), 'job', jid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'progress.json'),
    typeof body === 'string' ? body : JSON.stringify(body),
    'utf8'
  );
}

function validProgress(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    jobId: 'j-1',
    done: 2,
    total: 5,
    currentSlice: 'slice-a',
    lastCommitSha: 'abc123',
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides
  };
}

function codedError(code: string, message = 'boom'): Error {
  return Object.assign(new Error(message), { code });
}

afterEach(() => {
  fsControl.readError = null;
  fsControl.readdirError = null;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — invalid ids and missing paths read as empty', () => {
  it('when the session id is not a single path segment, should return empty results', () => {
    // given: a temp project and an id containing a separator
    // when: every reader is called with the invalid id
    // then: none throws and each returns its empty value
    const root = tempRoot();
    const progress = readProgressIfAny(root, 'a/b', 'j-1');
    const prompt = readPromptFromLastPromptFile(root, 'a/b');
    const ledgers = ledgerJobIds(root, 'a/b');
    expect(progress).toBeNull();
    expect(prompt).toBe('');
    expect(ledgers).toEqual([]);
  });

  it('when no progress file exists, should return null', () => {
    // given: a valid session directory with no job files
    // when: progress is read
    // then: absence is represented as null
    const root = tempRoot();
    mkdirSync(sessionDir(root), { recursive: true });
    const result = readProgressIfAny(root, 'sid-readers', 'j-missing');
    expect(result).toBeNull();
  });

  it('when no prompt file exists, should return an empty string', () => {
    // given: a valid session directory with no txt/last-prompt.txt
    // when: the prompt is read
    // then: it falls back to the empty string
    const root = tempRoot();
    mkdirSync(sessionDir(root), { recursive: true });
    const result = readPromptFromLastPromptFile(root, 'sid-readers');
    expect(result).toBe('');
  });

  it('when the job directory is absent, should return no ledger ids', () => {
    // given: a valid session directory without a job folder
    // when: ledger ids are listed
    // then: the empty list is returned
    const root = tempRoot();
    mkdirSync(sessionDir(root), { recursive: true });
    const result = ledgerJobIds(root, 'sid-readers');
    expect(result).toEqual([]);
  });
});

describe('integration — real files drive the progress and prompt readers', () => {
  it('when a valid progress file exists, should return the structured progress', () => {
    // given: a progress.json with every required field
    // when: progress is read
    // then: all fields come back with the stored values
    const root = tempRoot();
    writeProgress(root, 'j-1', validProgress());
    const result = readProgressIfAny(root, 'sid-readers', 'j-1');
    expect(result).toEqual({
      jobId: 'j-1',
      done: 2,
      total: 5,
      currentSlice: 'slice-a',
      lastCommitSha: 'abc123',
      updatedAt: '2026-12-22T00:00:00.000Z'
    });
  });

  it('when lastCommitSha is absent or non-string, should normalize it to null', () => {
    // given: two progress files, one null sha and one missing sha
    // when: both are read
    // then: both report a null lastCommitSha
    const root = tempRoot();
    writeProgress(root, 'j-null', validProgress({ lastCommitSha: null }));
    writeProgress(root, 'j-missing', validProgress({ lastCommitSha: 42 }));
    const nullSha = readProgressIfAny(root, 'sid-readers', 'j-null');
    const missingSha = readProgressIfAny(root, 'sid-readers', 'j-missing');
    expect(nullSha?.lastCommitSha).toBeNull();
    expect(missingSha?.lastCommitSha).toBeNull();
  });

  it('when a required progress field has the wrong type, should reject the file', () => {
    // given: one progress file per invalid required field
    // when: each variant is written and read
    // then: every type mismatch reads as null
    const root = tempRoot();
    const variants: Array<Record<string, unknown>> = [
      validProgress({ jobId: 1 }),
      validProgress({ done: '2' }),
      validProgress({ total: '5' }),
      validProgress({ currentSlice: 3 }),
      validProgress({ updatedAt: 4 })
    ];
    const results = variants.map((variant, index) => {
      writeProgress(root, `j-bad-${index}`, variant);
      return readProgressIfAny(root, 'sid-readers', `j-bad-${index}`);
    });
    expect(results).toEqual(variants.map(() => null));
  });

  it('when a prompt file exists, should return its exact contents', () => {
    // given: a last-prompt.txt with trailing newline
    // when: the prompt is read
    // then: the text is returned verbatim
    const root = tempRoot();
    const txtDir = join(sessionDir(root), 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'please do the thing\n', 'utf8');
    const result = readPromptFromLastPromptFile(root, 'sid-readers');
    expect(result).toBe('please do the thing\n');
  });

  it('when job folders contain state ledgers, should return sorted ids with state only', () => {
    // given: two ledgers, one job folder without a state file, and a loose file
    // when: ledger ids are listed
    // then: only ledger-bearing folders appear, sorted ascending
    const root = tempRoot();
    const jobDir = join(sessionDir(root), 'job');
    mkdirSync(join(jobDir, 'zeta'), { recursive: true });
    mkdirSync(join(jobDir, 'alpha'), { recursive: true });
    mkdirSync(join(jobDir, 'no-state'), { recursive: true });
    writeFileSync(join(jobDir, 'zeta', 'state.json'), '{}', 'utf8');
    writeFileSync(join(jobDir, 'alpha', 'state.json'), '{}', 'utf8');
    writeFileSync(join(jobDir, 'loose.txt'), 'x', 'utf8');
    const result = ledgerJobIds(root, 'sid-readers');
    expect(result).toEqual(['alpha', 'zeta']);
  });
});

describe('behavior — corrupt JSON and expected FS misses', () => {
  it('when progress.json contains malformed JSON, should throw a SyntaxError', () => {
    // given: a corrupt progress.json
    // when: progress is read
    // then: the syntax error surfaces rather than reading as no progress
    const root = tempRoot();
    writeProgress(root, 'j-corrupt', '{not json');
    expect(() => readProgressIfAny(root, 'sid-readers', 'j-corrupt')).toThrow(SyntaxError);
  });

  it('when a progress file read fails with an expected fs code, should return null', () => {
    // given: existsSync sees the path but readFileSync fails with EACCES
    // when: progress is read
    // then: the expected miss is swallowed as null
    const root = tempRoot();
    writeProgress(root, 'j-fs', validProgress());
    fsControl.readError = { match: 'progress.json', error: codedError('EACCES') };
    const result = readProgressIfAny(root, 'sid-readers', 'j-fs');
    expect(result).toBeNull();
  });

  it('when a prompt read fails with an expected fs code, should return an empty string', () => {
    // given: a real prompt path whose read fails with EPERM
    // when: the prompt is read
    // then: the expected miss becomes the empty prompt
    const root = tempRoot();
    const txtDir = join(sessionDir(root), 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'text', 'utf8');
    fsControl.readError = { match: 'last-prompt.txt', error: codedError('EPERM') };
    const result = readPromptFromLastPromptFile(root, 'sid-readers');
    expect(result).toBe('');
  });

  it('when listing a job directory fails with an expected fs code, should return no ids', () => {
    // given: an existing job directory whose readdir fails with ENOENT
    // when: ledger ids are listed
    // then: the expected miss yields an empty list
    const root = tempRoot();
    mkdirSync(join(sessionDir(root), 'job'), { recursive: true });
    fsControl.readdirError = { match: 'job', error: codedError('ENOENT') };
    const result = ledgerJobIds(root, 'sid-readers');
    expect(result).toEqual([]);
  });
});

describe('render — returned shapes carry only the declared fields', () => {
  it('when progress is returned, should expose exactly the six progress keys', () => {
    // given: a valid progress file with an extra undeclared key
    // when: progress is read
    // then: the projection has only the declared keys
    const root = tempRoot();
    writeProgress(root, 'j-shape', { ...validProgress(), extra: 'ignored' });
    const result = readProgressIfAny(root, 'sid-readers', 'j-shape');
    expect(Object.keys(result ?? {}).sort()).toEqual([
      'currentSlice',
      'done',
      'jobId',
      'lastCommitSha',
      'total',
      'updatedAt'
    ]);
  });
});

describe('a11y — unexpected failures keep their message', () => {
  it('when progress read fails with an unexpected code, should propagate the original error', () => {
    // given: readFileSync fails with a non-fs-miss error
    // when: progress is read
    // then: the original message surfaces to the caller
    const root = tempRoot();
    writeProgress(root, 'j-eio', validProgress());
    fsControl.readError = {
      match: 'progress.json',
      error: codedError('EIO', 'disk exploded')
    };
    expect(() => readProgressIfAny(root, 'sid-readers', 'j-eio')).toThrow('disk exploded');
  });

  it('when prompt read fails with an unexpected error, should propagate it', () => {
    // given: a real prompt path whose read throws a plain error
    // when: the prompt is read
    // then: the error is raised instead of silently becoming an empty prompt
    const root = tempRoot();
    const txtDir = join(sessionDir(root), 'txt');
    mkdirSync(txtDir, { recursive: true });
    writeFileSync(join(txtDir, 'last-prompt.txt'), 'text', 'utf8');
    fsControl.readError = { match: 'last-prompt.txt', error: new Error('module broke') };
    expect(() => readPromptFromLastPromptFile(root, 'sid-readers')).toThrow('module broke');
  });

  it('when job listing fails with an unexpected error, should propagate the original error', () => {
    // given: an existing job directory whose readdir throws an unexpected error
    // when: ledger ids are listed
    // then: the original error text is not hidden
    const root = tempRoot();
    mkdirSync(join(sessionDir(root), 'job'), { recursive: true });
    fsControl.readdirError = { match: 'job', error: codedError('EIO', 'listing broke') };
    expect(() => ledgerJobIds(root, 'sid-readers')).toThrow('listing broke');
  });
});
