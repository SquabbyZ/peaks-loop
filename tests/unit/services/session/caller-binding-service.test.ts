// tests/unit/services/session/caller-binding-service.test.ts
//
// Behavior and fs-integration coverage for the per-caller binding service:
// path derivation guards, binding reads with malformed/mismatched files,
// resolution (bound / stale / absent), writes, session repointing, listing and
// legacy presence reconciliation. All fixtures live in os.tmpdir().
//
// Dimensions covered: behavior, integration, render (record shapes), a11y
// (error and reason messages).
// Omitted: none.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  getActiveSkillFileForCaller,
  getCallerBinding,
  getCallerBindingFile,
  listCallerBindings,
  reconcileLegacyCallerPresence,
  resolveCallerBinding,
  setCallerBinding,
  synthesiseLegacyCallerId,
  updateCallerBindingSessionId
} from '../../../../src/services/session/caller-binding-service.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import type { CallerBinding } from '../../../../src/services/session/caller-id-types.js';

declareDimensions('tests/unit/services/session/caller-binding-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ISO = '2026-01-01T00:00:00.000Z';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-caller-binding-'));
  roots.push(root);
  return root;
}

function makeBinding(callerId: string, overrides: Partial<CallerBinding> = {}): CallerBinding {
  return {
    callerId,
    peakSessionId: 'peak-1',
    projectRoot: '/project',
    createdAt: ISO,
    skill: 'peaks-code',
    mode: 'full-auto',
    gate: 'startup',
    ...overrides
  };
}

function writeRawBinding(root: string, fileName: string, body: string): void {
  const file = join(defaultStateRoot(root), 'callers', fileName);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, 'utf8');
}

function posix(value: string): string {
  return value.replace(/\\/g, '/');
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

describe('behavior — path derivation', () => {
  it('when callerId is valid, should derive the callers binding file path', () => {
    // given: a project root and a valid callerId
    // when: getCallerBindingFile runs
    // then: the path ends under .peaks/_runtime/callers with the callerId filename
    expect(posix(getCallerBindingFile('/proj', 'caller-1'))).toBe(
      '/proj/.peaks/_runtime/callers/caller-1.json'
    );
  });

  it('when callerId is malformed, should throw from getCallerBindingFile', () => {
    // given: callerIds with path separators or empty text
    // when: getCallerBindingFile runs
    // then: it refuses before any path composition
    expect(() => getCallerBindingFile('/proj', 'bad/id')).toThrow(
      'getCallerBindingFile: invalid callerId "bad/id"'
    );
    expect(() => getCallerBindingFile('/proj', '')).toThrow(
      'getCallerBindingFile: invalid callerId ""'
    );
  });

  it('when callerId is valid, should derive the per-caller active skill file', () => {
    // given: a project root, session id and caller id
    // when: getActiveSkillFileForCaller runs
    // then: the path joins the session directory with active-skill-<id>.json
    const file = getActiveSkillFileForCaller('/proj', 'peak-1', 'caller-1');

    expect(posix(file)).toBe('/proj/.peaks/_runtime/peak-1/active-skill-caller-1.json');
  });

  it('when callerId or session id is invalid, should throw from getActiveSkillFileForCaller', () => {
    // given: a malformed caller id and a traversal session id
    // when: getActiveSkillFileForCaller runs
    // then: the caller id guard and the session id guard both refuse
    expect(() => getActiveSkillFileForCaller('/proj', 'peak-1', 'bad/id')).toThrow(
      'getActiveSkillFileForCaller: invalid callerId "bad/id"'
    );
    expect(() => getActiveSkillFileForCaller('/proj', '../escape', 'caller-1')).toThrow(
      'Invalid session id: ../escape'
    );
  });

  it('when synthesising a legacy caller id, should be deterministic with the legacy prefix', () => {
    // given: two hash inputs
    // when: synthesiseLegacyCallerId runs on each
    // then: the ids are legacy-<8hex> and differ across inputs
    const first = synthesiseLegacyCallerId('session-a');
    const again = synthesiseLegacyCallerId('session-a');
    const second = synthesiseLegacyCallerId('session-b');

    expect(first).toBe(again);
    expect(first).toMatch(/^legacy-[0-9a-f]{8}$/);
    expect(first).not.toBe(second);
  });
});

describe('integration — reading and validating bindings', () => {
  it('when no binding file exists, should return null', () => {
    // given: an empty temp project
    // when: getCallerBinding runs for a caller
    // then: the missing file reads as null
    const root = tempRoot();

    expect(getCallerBinding(root, 'caller-1')).toBeNull();
  });

  it('when a valid binding is written, should read it back with a resolved project root', () => {
    // given: a written binding for caller-1
    // when: setCallerBinding then getCallerBinding run
    // then: the stored record matches with projectRoot resolved against cwd
    const root = tempRoot();
    setCallerBinding(root, 'caller-1', makeBinding('caller-1', { projectRoot: root }));

    expect(getCallerBinding(root, 'caller-1')).toEqual(
      makeBinding('caller-1', { projectRoot: resolve(root) })
    );
    expect(existsSync(getCallerBindingFile(root, 'caller-1'))).toBe(true);
  });

  it('when the file is malformed JSON or a JSON null, should return null', () => {
    // given: one truncated JSON file and one literal null JSON file
    // when: getCallerBinding reads each
    // then: both parse failures are swallowed into null
    const root = tempRoot();
    writeRawBinding(root, 'broken.json', '{not json');
    writeRawBinding(root, 'nullish.json', 'null');

    expect(getCallerBinding(root, 'broken')).toBeNull();
    expect(getCallerBinding(root, 'nullish')).toBeNull();
  });

  it('when the stored callerId mismatches, should return null', () => {
    // given: files whose callerId field is wrong or non-string
    // when: getCallerBinding reads them
    // then: both shape violations return null
    const root = tempRoot();
    writeRawBinding(
      root,
      'mismatch.json',
      JSON.stringify(makeBinding('other', { projectRoot: root }))
    );
    writeRawBinding(
      root,
      'numeric.json',
      JSON.stringify({ ...makeBinding('numeric', { projectRoot: root }), callerId: 7 })
    );

    expect(getCallerBinding(root, 'mismatch')).toBeNull();
    expect(getCallerBinding(root, 'numeric')).toBeNull();
  });

  it('when peakSessionId is missing, empty or non-string, should return null', () => {
    // given: three binding files with invalid peakSessionId values
    // when: getCallerBinding reads each
    // then: every invalid session reference is rejected
    const root = tempRoot();
    const cases: Array<[string, unknown]> = [
      ['absent', undefined],
      ['empty', ''],
      ['number', 12]
    ];
    for (const [id, peakSessionId] of cases) {
      const base = makeBinding(id, { projectRoot: root });
      writeRawBinding(root, `${id}.json`, JSON.stringify({ ...base, peakSessionId }));
      expect(getCallerBinding(root, id)).toBeNull();
    }
  });

  it('when projectRoot is missing, empty or non-string, should return null', () => {
    // given: three binding files with invalid projectRoot values
    // when: getCallerBinding reads each
    // then: every invalid project root is rejected
    const root = tempRoot();
    const cases: Array<[string, unknown]> = [
      ['absent', undefined],
      ['empty', ''],
      ['number', 3]
    ];
    for (const [id, projectRoot] of cases) {
      const base = makeBinding(id);
      writeRawBinding(root, `${id}.json`, JSON.stringify({ ...base, projectRoot }));
      expect(getCallerBinding(root, id)).toBeNull();
    }
  });
});

describe('behavior — resolveCallerBinding statuses', () => {
  it('when no binding exists, should resolve to absent', () => {
    // given: an empty temp project
    // when: resolveCallerBinding runs
    // then: the tagged result is absent
    expect(resolveCallerBinding(tempRoot(), 'caller-1')).toEqual({ status: 'absent' });
  });

  it('when a binding exists but its session directory is missing, should resolve to stale', () => {
    // given: a written binding whose peakSessionId has no session directory
    // when: resolveCallerBinding runs
    // then: the result is stale and carries the binding
    const root = tempRoot();
    const binding = makeBinding('caller-1', { projectRoot: resolve(root) });
    setCallerBinding(root, 'caller-1', binding);

    expect(resolveCallerBinding(root, 'caller-1')).toEqual({ status: 'stale', binding });
  });

  it('when a binding has its session directory, should resolve to bound', () => {
    // given: a written binding and a created session directory
    // when: resolveCallerBinding runs
    // then: the result is bound and carries the binding
    const root = tempRoot();
    const binding = makeBinding('caller-1', { projectRoot: resolve(root) });
    setCallerBinding(root, 'caller-1', binding);
    mkdirSync(getSessionDir(root, 'peak-1'), { recursive: true });

    expect(resolveCallerBinding(root, 'caller-1')).toEqual({ status: 'bound', binding });
  });
});

describe('behavior — writes, repointing and listing', () => {
  it('when binding.callerId mismatches the argument, should throw', () => {
    // given: a binding for caller-a passed under caller-b
    // when: setCallerBinding runs
    // then: the mismatch message names both ids
    const root = tempRoot();
    expect(() => setCallerBinding(root, 'caller-b', makeBinding('caller-a'))).toThrow(
      'setCallerBinding: binding.callerId "caller-a" does not match callerId "caller-b"'
    );
  });

  it('when the callerId is invalid, should throw before writing', () => {
    // given: a malformed caller id
    // when: setCallerBinding runs
    // then: the invalid callerId error propagates
    expect(() => setCallerBinding(tempRoot(), 'bad/id', makeBinding('bad/id'))).toThrow(
      'getCallerBindingFile: invalid callerId "bad/id"'
    );
  });

  it('when a binding exists, should repoint only its peakSessionId and keep other fields', () => {
    // given: an existing binding with skill, mode, gate and createdAt values
    // when: updateCallerBindingSessionId points it at peak-2
    // then: it returns true and preserves every other field
    const root = tempRoot();
    setCallerBinding(
      root,
      'caller-1',
      makeBinding('caller-1', { projectRoot: resolve(root), skill: 'peaks-qa', mode: 'm' })
    );

    expect(updateCallerBindingSessionId(root, 'caller-1', 'peak-2')).toBe(true);
    expect(getCallerBinding(root, 'caller-1')).toEqual(
      makeBinding('caller-1', {
        projectRoot: resolve(root),
        peakSessionId: 'peak-2',
        skill: 'peaks-qa',
        mode: 'm'
      })
    );
  });

  it('when no binding exists, should not create one on session repoint', () => {
    // given: an empty temp project
    // when: updateCallerBindingSessionId runs
    // then: it returns false and writes nothing
    const root = tempRoot();
    expect(updateCallerBindingSessionId(root, 'caller-1', 'peak-2')).toBe(false);
    expect(existsSync(getCallerBindingFile(root, 'caller-1'))).toBe(false);
  });

  it('when the callers directory is absent, should list no bindings', () => {
    // given: a temp project with no callers directory
    // when: listCallerBindings runs
    // then: the list is empty
    expect(listCallerBindings(tempRoot())).toEqual([]);
  });

  it('when the callers path is unreadable as a directory, should return an empty list', () => {
    // given: a regular file occupying the callers directory path
    // when: listCallerBindings runs
    // then: the readdir failure is swallowed into an empty list
    const root = tempRoot();
    const callers = join(defaultStateRoot(root), 'callers');
    mkdirSync(dirname(callers), { recursive: true });
    writeFileSync(callers, 'not a directory', 'utf8');

    expect(listCallerBindings(root)).toEqual([]);
  });

  it('when valid and malformed entries coexist, should list only valid json bindings', () => {
    // given: two valid bindings plus an invalid name, a non-json file, a subdirectory and a broken binding
    // when: listCallerBindings runs
    // then: only the two valid bindings are returned
    const root = tempRoot();
    setCallerBinding(root, 'caller-a', makeBinding('caller-a', { projectRoot: resolve(root) }));
    setCallerBinding(root, 'caller-b', makeBinding('caller-b', { projectRoot: resolve(root) }));
    writeRawBinding(root, 'notes.txt', 'not json');
    writeRawBinding(root, 'bad name.json', JSON.stringify(makeBinding('bad name')));
    mkdirSync(join(defaultStateRoot(root), 'callers', 'nested.json'), { recursive: true });
    writeRawBinding(root, 'broken.json', '{oops');

    const listed = listCallerBindings(root).sort((a, b) => a.callerId.localeCompare(b.callerId));

    expect(listed).toEqual([
      makeBinding('caller-a', { projectRoot: resolve(root) }),
      makeBinding('caller-b', { projectRoot: resolve(root) })
    ]);
  });
});

describe('integration — legacy presence reconciliation', () => {
  it('when no legacy file exists, should report missing-legacy', () => {
    // given: a temp project with no active-skill file for the caller
    // when: reconcileLegacyCallerPresence runs
    // then: it reports missing-legacy and does not migrate
    expect(
      reconcileLegacyCallerPresence({
        projectRoot: tempRoot(),
        callerId: 'caller-1',
        peakSessionId: 'peak-1'
      })
    ).toEqual({ migrated: false, reason: 'missing-legacy' });
  });

  it('when a legacy file carries a string skill, should report success', () => {
    // given: a legacy active-skill file with a string skill field
    // when: reconcileLegacyCallerPresence runs
    // then: it reports a successful migration
    const root = tempRoot();
    const file = getActiveSkillFileForCaller(root, 'peak-1', 'caller-1');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ skill: 'peaks-code', mode: 'full-auto' }), 'utf8');

    expect(
      reconcileLegacyCallerPresence({
        projectRoot: root,
        callerId: 'caller-1',
        peakSessionId: 'peak-1'
      })
    ).toEqual({ migrated: true, reason: 'success' });
  });

  it('when a legacy file lacks a string skill, should report an io-error with malformed text', () => {
    // given: a legacy active-skill file whose skill is not a string
    // when: reconcileLegacyCallerPresence runs
    // then: it reports io-error with the malformed message
    const root = tempRoot();
    const file = getActiveSkillFileForCaller(root, 'peak-1', 'caller-1');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ skill: 42 }), 'utf8');

    expect(
      reconcileLegacyCallerPresence({
        projectRoot: root,
        callerId: 'caller-1',
        peakSessionId: 'peak-1'
      })
    ).toEqual({ migrated: false, reason: 'io-error', error: 'legacy file malformed' });
  });

  it('when a legacy file is invalid JSON, should report io-error with the parse message', () => {
    // given: a legacy active-skill file containing invalid JSON
    // when: reconcileLegacyCallerPresence runs
    // then: it reports io-error carrying a non-empty parser message
    const root = tempRoot();
    const file = getActiveSkillFileForCaller(root, 'peak-1', 'caller-1');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{invalid', 'utf8');

    const result = reconcileLegacyCallerPresence({
      projectRoot: root,
      callerId: 'caller-1',
      peakSessionId: 'peak-1'
    });

    expect(result.migrated).toBe(false);
    expect(result.reason).toBe('io-error');
    expect(result.error?.length).toBeGreaterThan(0);
  });

  it('when the callerId is invalid, should throw before touching disk', () => {
    // given: a malformed callerId
    // when: reconcileLegacyCallerPresence runs
    // then: the caller id guard throws
    expect(() =>
      reconcileLegacyCallerPresence({
        projectRoot: tempRoot(),
        callerId: 'bad/id',
        peakSessionId: 'peak-1'
      })
    ).toThrow('getActiveSkillFileForCaller: invalid callerId "bad/id"');
  });
});
