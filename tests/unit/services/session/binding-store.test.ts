// tests/unit/services/session/binding-store.test.ts
//
// Binding store registration paths (first binding, resume, auto-resume, new
// caller, empty-callerId default) and the legacy callerId rebuild migration
// including lock contention, no-op paths and atomic rewrite.
// Filesystem fixtures live under os.tmpdir().
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BindingSchema,
  rebuildBindingFromLegacy,
  readBinding,
  registerInstance,
  writeBinding,
  type Binding,
  type InstanceRecord
} from '../../../../src/services/session/binding-store.js';

declareDimensions('tests/unit/services/session/binding-store.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const ISO = '2026-01-01T00:00:00.000Z';
const ENV_KEYS = ['PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID'] as const;
const roots: string[] = [];
let savedEnv: Record<string, string | undefined> = {};

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-binding-store-'));
  roots.push(root);
  return root;
}

function makeInstance(callerId: string, overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    startedAt: ISO,
    roles: ['rd'],
    callerId,
    lastHeartbeat: ISO,
    ...overrides
  };
}

function makeBinding(
  instances: Record<string, InstanceRecord>,
  overrides: Partial<Binding> = {}
): Binding {
  return {
    ownerHint: 'owner#1',
    pid: 777,
    lastHeartbeat: ISO,
    scope: '/tmp/project',
    instances,
    ...overrides
  };
}

function lockPathOf(root: string): string {
  return join(defaultStateRoot(root), '.rebuild-binding.lock');
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — first binding registration', () => {
  it('when no binding exists, should create one with the generated sid, process pid and default empty roles', () => {
    // given: an empty project root and no env signal
    // when: registerInstance registers a new caller without explicit roles or sid
    // then: a single-instance binding is written with default caller identity and roles
    const root = tempRoot();

    const { binding, sid } = registerInstance(root, { callerId: 'caller-a' });

    expect(sid).toMatch(/^\d{4}-\d{2}-\d{2}-session-[a-z0-9]+$/);
    expect(binding.ownerHint).toBe('caller-a');
    expect(binding.pid).toBe(process.pid);
    expect(binding.scope).toBe(root);
    expect(binding.instances[sid]).toEqual({
      startedAt: binding.lastHeartbeat,
      roles: [],
      callerId: 'caller-a',
      lastHeartbeat: binding.lastHeartbeat
    });
    expect(readBinding(root)).toEqual(binding);
  });

  it('when a first binding supplies existingSid and roles, should use the caller-supplied sid and roles', () => {
    // given: an empty project root and an explicit sid and roles
    // when: registerInstance runs
    // then: the binding stores exactly that sid and role list
    const root = tempRoot();

    const { binding, sid } = registerInstance(root, {
      callerId: 'caller-b',
      roles: ['peaks-code', 'peaks-qa'],
      existingSid: '2026-12-01-session-abc123'
    });

    expect(sid).toBe('2026-12-01-session-abc123');
    expect(binding.instances[sid]).toMatchObject({
      roles: ['peaks-code', 'peaks-qa'],
      callerId: 'caller-b'
    });
    expect(Object.keys(binding.instances)).toEqual([sid]);
  });

  it('when callerId is empty, should default to the env-signal-plus-pid identity', () => {
    // given: PEAKS_OUTER_SESSION_ID set in the process environment
    // when: registerInstance is called with an empty callerId
    // then: the stored callerId is the outer signal suffixed with the current pid
    process.env.PEAKS_OUTER_SESSION_ID = 'session-outer';
    const root = tempRoot();
    const expected = `session-outer#${process.pid}`;

    const { binding, sid } = registerInstance(root, { callerId: '' });

    expect(binding.instances[sid]!.callerId).toBe(expected);
    expect(binding.ownerHint).toBe(expected);
  });
});

describe('behavior — registering into an existing binding', () => {
  it('when a new caller joins an existing binding, should add a fresh sid and preserve existing instances', () => {
    // given: an existing binding with one caller
    // when: a different caller registers with new roles
    // then: a new instance is added under a new sid and the original instance is untouched
    const root = tempRoot();
    const first = registerInstance(root, {
      callerId: 'caller-a',
      roles: ['peaks-rd'],
      existingSid: 'sid-a'
    });

    const second = registerInstance(root, { callerId: 'caller-b', roles: ['peaks-qa'] });

    expect(second.sid).not.toBe('sid-a');
    expect(Object.keys(second.binding.instances).sort()).toEqual(['sid-a', second.sid].sort());
    expect(second.binding.instances['sid-a']).toEqual(first.binding.instances['sid-a']);
    expect(second.binding.instances[second.sid]).toMatchObject({
      roles: ['peaks-qa'],
      callerId: 'caller-b'
    });
    expect(second.binding.ownerHint).toBe(first.binding.ownerHint);
    expect(second.binding.pid).toBe(first.binding.pid);
  });

  it('when the same caller registers again, should auto-resume its sid and merge roles without duplicates', () => {
    // given: an existing binding for caller-a with one role
    // when: caller-a registers again with a duplicate role and a new role
    // then: the same sid is returned and roles are merged uniquely
    const root = tempRoot();
    const first = registerInstance(root, {
      callerId: 'caller-a',
      roles: ['peaks-rd'],
      existingSid: 'sid-a'
    });

    const second = registerInstance(root, {
      callerId: 'caller-a',
      roles: ['peaks-rd', 'peaks-qa']
    });

    expect(second.sid).toBe('sid-a');
    expect(second.binding.instances['sid-a']!.roles).toEqual(['peaks-rd', 'peaks-qa']);
    expect(Object.keys(second.binding.instances)).toEqual(['sid-a']);
    expect(first.binding.instances['sid-a']!.roles).toEqual(['peaks-rd']);
  });

  it('when the same caller re-registers without roles, should keep its existing roles', () => {
    // given: an existing binding for caller-a with a role
    // when: caller-a registers with roles omitted
    // then: the existing role list survives the merge
    const root = tempRoot();
    registerInstance(root, {
      callerId: 'caller-a',
      roles: ['peaks-rd'],
      existingSid: 'sid-a'
    });

    const second = registerInstance(root, { callerId: 'caller-a' });

    expect(second.sid).toBe('sid-a');
    expect(second.binding.instances['sid-a']!.roles).toEqual(['peaks-rd']);
  });

  it('when an existingSid resumes a known instance, should merge roles into that sid and keep its identity', () => {
    // given: a binding with two instances and an existingSid pointing at the second
    // when: a third callerId registers with that existingSid
    // then: roles merge into the named sid, its callerId is preserved and no instance is added
    const root = tempRoot();
    writeBinding(
      root,
      makeBinding({
        'sid-1': makeInstance('caller-one'),
        'sid-2': makeInstance('caller-two', { roles: ['peaks-prd'] })
      })
    );

    const result = registerInstance(root, {
      callerId: 'caller-three',
      roles: ['peaks-txt'],
      existingSid: 'sid-2'
    });

    expect(result.sid).toBe('sid-2');
    expect(Object.keys(result.binding.instances).sort()).toEqual(['sid-1', 'sid-2']);
    expect(result.binding.instances['sid-2']).toMatchObject({
      callerId: 'caller-two',
      roles: ['peaks-prd', 'peaks-txt']
    });
  });

  it('when existingSid points at a missing instance but the caller exists, should fall back to the caller sid', () => {
    // given: a binding containing caller-a under sid-a
    // when: caller-a registers with a non-existent existingSid
    // then: the fallback caller lookup auto-resumes sid-a
    const root = tempRoot();
    writeBinding(root, makeBinding({ 'sid-a': makeInstance('caller-a') }));

    const result = registerInstance(root, {
      callerId: 'caller-a',
      roles: ['peaks-qa'],
      existingSid: 'missing-sid'
    });

    expect(result.sid).toBe('sid-a');
    expect(Object.keys(result.binding.instances)).toEqual(['sid-a']);
    expect(result.binding.instances['sid-a']!.roles).toEqual(['rd', 'peaks-qa']);
  });

  it('when existingSid points at a missing instance and the caller is new, should create a new instance', () => {
    // given: a binding for caller-a
    // when: a new caller registers with a missing existingSid
    // then: a fresh sid is allocated instead of reusing the bogus sid
    const root = tempRoot();
    writeBinding(root, makeBinding({ 'sid-a': makeInstance('caller-a') }));

    const result = registerInstance(root, {
      callerId: 'caller-new',
      roles: ['peaks-sc'],
      existingSid: 'missing-sid'
    });

    expect(result.sid).not.toBe('missing-sid');
    expect(result.sid).not.toBe('sid-a');
    expect(Object.keys(result.binding.instances)).toEqual(['sid-a', result.sid]);
  });
});

describe('behavior — legacy callerId rebuild migration', () => {
  it('when the rebuild lock is already held, should return the lock-held no-op result without touching the binding', () => {
    // given: an existing lock file at the canonical state root
    // when: rebuildBindingFromLegacy runs
    // then: it reports the lock-held error and noop true
    const root = tempRoot();
    const lockPath = lockPathOf(root);
    mkdirSync(join(defaultStateRoot(root)), { recursive: true });
    writeFileSyncLock(lockPath);
    const binding = makeBinding({ s1: makeInstance('legacy') });
    writeBinding(root, binding);

    const result = rebuildBindingFromLegacy(root);

    expect(result).toEqual({
      rewritten: 0,
      preserved: 0,
      errors: ['another peaks doctor --rebuild-binding is in progress (lock held)'],
      noop: true
    });
    expect(readBinding(root)).toEqual(binding);
  });

  it('when no binding exists, should return a clean no-op and release the lock', () => {
    // given: a project root with no binding file
    // when: rebuildBindingFromLegacy runs
    // then: it reports noop with no errors and a second call still succeeds (lock released)
    const root = tempRoot();

    const first = rebuildBindingFromLegacy(root);
    const second = rebuildBindingFromLegacy(root);

    expect(first).toEqual({ rewritten: 0, preserved: 0, errors: [], noop: true });
    expect(second).toEqual({ rewritten: 0, preserved: 0, errors: [], noop: true });
    expect(existsSync(lockPathOf(root))).toBe(false);
  });

  it('when every instance is already canonical, should return noop with preserved counts and leave the file unchanged', () => {
    // given: a binding whose callerIds already include pid suffixes
    // when: rebuildBindingFromLegacy runs
    // then: nothing is rewritten and the on-disk binding is unchanged
    const root = tempRoot();
    const binding = makeBinding({
      s1: makeInstance('env#111'),
      s2: makeInstance('other#222')
    });
    writeBinding(root, binding);

    const result = rebuildBindingFromLegacy(root);

    expect(result).toEqual({ rewritten: 0, preserved: 2, errors: [], noop: true });
    expect(readBinding(root)).toEqual(binding);
    expect(existsSync(lockPathOf(root))).toBe(false);
  });

  it('when a binding contains only the unknown caller, should report the skip error and remain noop', () => {
    // given: a binding whose single instance callerId is the unknown sentinel
    // when: rebuildBindingFromLegacy runs
    // then: the instance is preserved, an error explains the skip and noop is true
    const root = tempRoot();
    const binding = makeBinding({ s1: makeInstance('unknown') });
    writeBinding(root, binding);

    const result = rebuildBindingFromLegacy(root);

    expect(result).toEqual({
      rewritten: 0,
      preserved: 1,
      errors: ['sid s1: callerId="unknown" has no pid suffix source — skipped'],
      noop: true
    });
    expect(readBinding(root)).toEqual(binding);
  });

  it('when legacy callerIds exist, should suffix them with the stored binding pid and the ownerHint', () => {
    // given: a binding with a legacy caller, a canonical caller, an unknown caller and an un-suffixed ownerHint
    // when: rebuildBindingFromLegacy runs
    // then: only the legacy caller is rewritten with binding.pid and ownerHint gains the same suffix
    const root = tempRoot();
    writeBinding(
      root,
      makeBinding(
        {
          s1: makeInstance('legacy-a', { roles: ['keep-role'], startedAt: ISO }),
          s2: makeInstance('already#9'),
          s3: makeInstance('unknown')
        },
        { ownerHint: 'owner-hint', pid: 4242 }
      )
    );

    const result = rebuildBindingFromLegacy(root);

    expect(result).toEqual({
      rewritten: 1,
      preserved: 2,
      errors: ['sid s3: callerId="unknown" has no pid suffix source — skipped'],
      noop: false
    });
    const updated = readBinding(root)!;
    expect(updated.ownerHint).toBe('owner-hint#4242');
    expect(updated.instances['s1']).toEqual({
      startedAt: ISO,
      roles: ['keep-role'],
      callerId: 'legacy-a#4242',
      lastHeartbeat: ISO
    });
    expect(updated.instances['s2']!.callerId).toBe('already#9');
    expect(updated.instances['s3']!.callerId).toBe('unknown');
    expect(updated.lastHeartbeat).not.toBe(ISO);
  });

  it('when ownerHint already carries a pid suffix, should preserve it during a rewrite', () => {
    // given: a binding with a suffixed ownerHint and one legacy caller
    // when: rebuildBindingFromLegacy runs
    // then: the ownerHint is left unchanged and the caller is rewritten
    const root = tempRoot();
    writeBinding(
      root,
      makeBinding({ s1: makeInstance('legacy-only') }, { ownerHint: 'owner#55', pid: 55 })
    );

    const result = rebuildBindingFromLegacy(root);

    expect(result.rewritten).toBe(1);
    expect(result.noop).toBe(false);
    const updated = readBinding(root)!;
    expect(updated.ownerHint).toBe('owner#55');
    expect(updated.instances['s1']!.callerId).toBe('legacy-only#55');
  });
});

describe('render — exported schema and result shapes', () => {
  it('when a registration result is returned, should carry only binding and sid keys', () => {
    // given: an empty project root
    // when: registerInstance runs
    // then: the returned object exposes exactly binding and sid
    const root = tempRoot();

    const result = registerInstance(root, { callerId: 'shape-caller' });

    expect(Object.keys(result).sort()).toEqual(['binding', 'sid']);
    expect(BindingSchema.safeParse(result.binding).success).toBe(true);
  });
});

function writeFileSyncLock(path: string): void {
  // Test fixture: create a lock file directly so acquireRebuildLock sees EEXIST.
  writeFileSync(path, '', 'utf8');
}
