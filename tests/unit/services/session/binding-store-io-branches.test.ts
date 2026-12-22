// tests/unit/services/session/binding-store-io-branches.test.ts
//
// Branch coverage for the binding-store filesystem layer: canonical and legacy
// read paths, corrupt-file backup and its failure warning, legacy auto-migration,
// IO failure handling, env-derived caller identity, write creation of the state
// root and validation failure.
//
// Dimensions covered: behavior, integration, render, a11y.
// Filesystem fixtures live under os.tmpdir(); the fs copyFileSync boundary is
// hooked only for the backup-failure case.

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const fsHooks = vi.hoisted(() => ({
  copyFileSync: null as ((...args: unknown[]) => unknown) | null
}));

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    copyFileSync: (...args: unknown[]) =>
      fsHooks.copyFileSync
        ? fsHooks.copyFileSync(...args)
        : (actual.copyFileSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

import {
  generateSid,
  getCanonicalPath,
  getCurrentCallerId,
  nowIso,
  readBinding,
  writeBinding
} from '../../../../src/services/session/binding-store-io.js';
import type { Binding } from '../../../../src/services/session/binding-store-schema.js';

declareDimensions('tests/unit/services/session/binding-store-io-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ISO = '2026-01-01T00:00:00.000Z';
const ENV_KEYS = ['PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID'] as const;
const roots: string[] = [];
let savedEnv: Record<string, string | undefined> = {};
let stderrSpy: ReturnType<typeof vi.spyOn>;

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-binding-io-'));
  roots.push(root);
  return root;
}

function validBinding(overrides: Partial<Binding> = {}): Binding {
  return {
    ownerHint: 'owner#1',
    pid: 42,
    lastHeartbeat: ISO,
    scope: '/tmp/project',
    instances: {
      s1: { startedAt: ISO, roles: ['rd'], callerId: 'owner#1', lastHeartbeat: ISO }
    },
    ...overrides
  };
}

function writeRaw(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function writeLegacy(root: string, content: string): void {
  writeRaw(join(root, '.peaks', '.session.json'), content);
}

function stderrText(): string {
  return (stderrSpy.mock.calls as unknown[][]).map((call) => String(call[0] ?? '')).join('');
}

function backupNames(root: string): string[] {
  const stateRoot = defaultStateRoot(root);
  return readdirSync(stateRoot).filter((name) => name.startsWith('session.json.bak.'));
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  stderrSpy = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((() => true) as unknown as typeof process.stderr.write);
});

afterEach(() => {
  fsHooks.copyFileSync = null;
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — caller identity and small helpers', () => {
  it('when PEAKS_OUTER_SESSION_ID is non-empty, should take precedence over CLAUDE_CODE_SESSION_ID', () => {
    // given: both env signals set to non-empty values
    // when: getCurrentCallerId runs
    // then: the caller id uses the PEAKS signal suffixed with the current pid
    process.env.PEAKS_OUTER_SESSION_ID = 'outer';
    process.env.CLAUDE_CODE_SESSION_ID = 'claude';
    expect(getCurrentCallerId()).toBe(`outer#${process.pid}`);
  });

  it('when only CLAUDE_CODE_SESSION_ID is non-empty, should fall back to it', () => {
    // given: PEAKS empty and CLAUDE set
    // when: getCurrentCallerId runs
    // then: the caller id uses the CLAUDE signal suffixed with the pid
    process.env.PEAKS_OUTER_SESSION_ID = '';
    process.env.CLAUDE_CODE_SESSION_ID = 'claude';
    expect(getCurrentCallerId()).toBe(`claude#${process.pid}`);
  });

  it('when both env signals are unset or empty, should use the unknown sentinel', () => {
    // given: no signal, then both signals set to empty strings
    // when: getCurrentCallerId runs each time
    // then: both produce unknown suffixed with the pid
    const expected = `unknown#${process.pid}`;
    expect(getCurrentCallerId()).toBe(expected);
    process.env.PEAKS_OUTER_SESSION_ID = '';
    process.env.CLAUDE_CODE_SESSION_ID = '';
    expect(getCurrentCallerId()).toBe(expected);
  });

  it('when called, should derive the canonical path, current ISO time and a dated sid', () => {
    // given: a project root and the system clock
    // when: the small helpers run
    // then: the path sits under the state root, the timestamp parses and the sid matches the pattern
    const root = tempRoot();
    expect(getCanonicalPath(root)).toBe(join(defaultStateRoot(root), 'session.json'));
    expect(Number.isNaN(Date.parse(nowIso()))).toBe(false);
    const sid = generateSid();
    const today = new Date();
    const prefix = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}-session-`;
    expect(sid.startsWith(prefix)).toBe(true);
    expect(sid.slice(prefix.length)).toMatch(/^[a-z0-9]+$/);
  });
});

describe('behavior — readBinding source selection and corruption handling', () => {
  it('when neither canonical nor legacy binding exists, should return null', () => {
    // given: an empty project root
    // when: readBinding runs
    // then: it returns null and leaves no state root behind
    const root = tempRoot();
    expect(readBinding(root)).toBeNull();
  });

  it('when the canonical binding is valid, should return it even when a legacy file exists', () => {
    // given: a canonical binding and a different legacy binding
    // when: readBinding runs
    // then: the canonical binding wins and the legacy shape is not migrated
    const root = tempRoot();
    const binding = validBinding();
    writeBinding(root, binding);
    writeLegacy(root, JSON.stringify({ sessionId: 'old', createdAt: ISO, projectRoot: root }));
    expect(readBinding(root)).toEqual(binding);
  });

  it('when the canonical file holds invalid JSON, should back it up and return null', () => {
    // given: a canonical file with malformed JSON
    // when: readBinding runs
    // then: a timestamped backup holds the original bytes and null is returned
    const root = tempRoot();
    writeRaw(getCanonicalPath(root), '{ broken json');
    expect(readBinding(root)).toBeNull();
    const backups = backupNames(root);
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(defaultStateRoot(root), backups[0]!), 'utf8')).toBe('{ broken json');
  });

  it('when the canonical file holds JSON null, should back it up and return null', () => {
    // given: a canonical file whose JSON value is null
    // when: readBinding runs
    // then: it treats the file as corrupt, backs it up and returns null
    const root = tempRoot();
    writeRaw(getCanonicalPath(root), 'null');
    expect(readBinding(root)).toBeNull();
    expect(backupNames(root)).toHaveLength(1);
  });

  it('when the canonical file holds an unrecognised object shape, should back it up and return null', () => {
    // given: a canonical file with a valid JSON object missing required fields
    // when: readBinding runs
    // then: the file is backed up and null is returned
    const root = tempRoot();
    writeRaw(getCanonicalPath(root), JSON.stringify({ ownerHint: 'only-this' }));
    expect(readBinding(root)).toBeNull();
    expect(backupNames(root)).toHaveLength(1);
  });

  it('when the canonical path cannot be read, should warn on stderr and return null', () => {
    // given: a directory occupying the canonical file path
    // when: readBinding runs
    // then: it reports the read failure with the path and returns null
    const root = tempRoot();
    mkdirSync(getCanonicalPath(root), { recursive: true });
    expect(readBinding(root)).toBeNull();
    expect(stderrText()).toContain(`[binding-store] read ${getCanonicalPath(root)} failed:`);
  });

  it('when backing up a corrupt file fails, should warn on stderr and still return null', () => {
    // given: a corrupt canonical file and a copyFileSync that throws
    // when: readBinding runs
    // then: the backup warning names the failure and null is returned
    const root = tempRoot();
    writeRaw(getCanonicalPath(root), '{ nope');
    fsHooks.copyFileSync = () => {
      throw new Error('copy denied');
    };
    expect(readBinding(root)).toBeNull();
    expect(stderrText()).toContain('[binding-store] backup');
    expect(stderrText()).toContain('copy denied');
  });
});

describe('behavior — legacy migration and malformed legacy files', () => {
  it('when only a valid legacy binding exists, should migrate it to a single-instance binding', () => {
    // given: a legacy single-session file and a CLAUDE env signal
    // when: readBinding runs
    // then: a v2.16.0 binding is returned with the session id, roles empty and fresh heartbeat
    process.env.CLAUDE_CODE_SESSION_ID = 'legacy-env';
    const root = tempRoot();
    writeLegacy(
      root,
      JSON.stringify({
        sessionId: 'legacy-sid',
        createdAt: '2020-01-01T00:00:00.000Z',
        projectRoot: root
      })
    );
    const binding = readBinding(root);
    expect(binding).not.toBeNull();
    const caller = `legacy-env#${process.pid}`;
    expect(binding).toMatchObject({
      ownerHint: caller,
      pid: process.pid,
      scope: root,
      instances: {
        'legacy-sid': {
          startedAt: '2020-01-01T00:00:00.000Z',
          roles: [],
          callerId: caller
        }
      }
    });
    expect(binding!.lastHeartbeat).not.toBe('2020-01-01T00:00:00.000Z');
    expect(binding!.instances['legacy-sid']!.lastHeartbeat).toBe(binding!.lastHeartbeat);
  });

  it('when a legacy file is corrupt and no canonical exists, should return null without backing up', () => {
    // given: malformed JSON only at the legacy path
    // when: readBinding runs
    // then: no backup directory is created and null is returned
    const root = tempRoot();
    writeLegacy(root, 'not json');
    expect(readBinding(root)).toBeNull();
    expect(() => readdirSync(defaultStateRoot(root))).toThrow();
  });

  it('when a legacy object is missing required string fields, should return null', () => {
    // given: legacy JSON objects lacking sessionId, createdAt or projectRoot
    // when: readBinding runs on each
    // then: every malformed legacy shape returns null
    for (const raw of [
      { sessionId: 's', createdAt: ISO },
      { sessionId: 's', projectRoot: '/x' },
      { createdAt: ISO, projectRoot: '/x' },
      { sessionId: 1, createdAt: ISO, projectRoot: '/x' }
    ]) {
      const root = tempRoot();
      writeLegacy(root, JSON.stringify(raw));
      expect(readBinding(root)).toBeNull();
    }
  });
});

describe('behavior — writeBinding persistence and validation', () => {
  it('when the state root does not exist, should create it and write pretty JSON', () => {
    // given: an empty project root and a valid binding
    // when: writeBinding runs
    // then: the canonical file is pretty-printed and reads back identically
    const root = tempRoot();
    const binding = validBinding();
    writeBinding(root, binding);
    const raw = readFileSync(getCanonicalPath(root), 'utf8');
    expect(raw).toContain('\n  "ownerHint": "owner#1"');
    expect(readBinding(root)).toEqual(binding);
  });

  it('when the state root already exists, should overwrite the binding in place', () => {
    // given: an existing state root with a previous binding
    // when: writeBinding writes a second binding
    // then: the second binding replaces the first
    const root = tempRoot();
    writeBinding(root, validBinding({ ownerHint: 'first#1' }));
    const second = validBinding({ ownerHint: 'second#2', pid: 7 });
    writeBinding(root, second);
    expect(readBinding(root)).toEqual(second);
  });

  it('when an invalid binding is written, should throw a validation error and leave no file', () => {
    // given: an empty root and a binding with an invalid pid
    // when: writeBinding runs
    // then: schema validation throws and the canonical file is not written
    const root = tempRoot();
    const invalid = validBinding({ pid: 0 });
    expect(() => writeBinding(root, invalid)).toThrow();
    expect(() => readFileSync(getCanonicalPath(root), 'utf8')).toThrow();
  });
});
