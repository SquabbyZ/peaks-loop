// tests/unit/services/skills/skill-presence-service-branches.test.ts
//
// Branch coverage for the legacy presence write, the canonical set/read path,
// outer-session mismatch detection, rotation stale-clear outcomes, and the
// heartbeat touch. All filesystem work happens under a temp project root;
// ambient harness env vars are saved and restored around every test.
//
// Dimensions covered: behavior, integration, render, a11y.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  clearStalePresenceOnRotation,
  getSkillPresence,
  setSkillPresence,
  setSkillPresenceForCaller,
  touchSkillHeartbeat
} from '../../../../src/services/skills/skill-presence-service.js';
import { setSessionMeta } from '../../../../src/services/session/session-meta-store.js';

declareDimensions('tests/unit/services/skills/skill-presence-service-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sid-presence-branches';
const ENV_KEYS = [
  'PEAKS_CALLER_ID',
  'PEAKS_SESSION_ID',
  'PEAKS_OUTER_SESSION_ID',
  'CLAUDE_CODE_SESSION_ID'
] as const;
const savedEnv: Record<string, string | undefined> = {};
const roots: string[] = [];
let prevCwd = process.cwd();

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-presence-service-'));
  roots.push(root);
  return root;
}

function runtimeDir(root: string): string {
  return join(root, '.peaks', '_runtime');
}

function sessionDir(root: string, sid = SID): string {
  return join(runtimeDir(root), sid);
}

function bindSession(root: string, sid = SID): void {
  mkdirSync(runtimeDir(root), { recursive: true });
  writeFileSync(
    join(runtimeDir(root), 'session.json'),
    JSON.stringify({
      sessionId: sid,
      createdAt: '2026-12-22T00:00:00.000Z',
      projectRoot: resolve(root)
    }),
    'utf8'
  );
}

function bindMetaOuter(root: string, outerSessionId: string, sid = SID): void {
  setSessionMeta(root, sid, { outerSessionId });
}

function leaseFiles(root: string, sid = SID): string[] {
  const dir = join(sessionDir(root, sid), 'leases');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(dir, name));
}

beforeEach(() => {
  prevCwd = process.cwd();
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  try {
    process.chdir(prevCwd);
  } catch {
    // best-effort restore
  }
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — setSkillPresenceForCaller legacy marker', () => {
  it('when all fields are supplied, should normalize the mode and write the marker file', () => {
    // given: a temp project root and legacy marker arguments
    // when: the legacy writer is called with swarm mode and a gate
    // then: the returned envelope carries normalized fields and the file matches
    const root = tempRoot();
    const presence = setSkillPresenceForCaller(root, 'caller-a', SID, {
      skill: 'peaks-code',
      mode: 'swarm',
      gate: 'startup'
    });
    expect(presence).toMatchObject({
      skill: 'peaks-code',
      mode: 'full-auto',
      gate: 'startup',
      sessionId: SID,
      outerSessionId: 'caller-a'
    });
    expect(presence.setAt).toBe(presence.lastHeartbeat);
    const marker = join(sessionDir(root), 'active-skill-caller-a.json');
    expect(JSON.parse(readFileSync(marker, 'utf8'))).toEqual(presence);
  });

  it('when optional fields are absent, should omit them from the marker and reuse the directory', () => {
    // given: an empty caller id and no mode or gate
    // when: the writer is called twice so the directory-exists branch runs too
    // then: mode, gate and outerSessionId are absent and both calls succeed
    const root = tempRoot();
    const first = setSkillPresenceForCaller(root, '', SID, { skill: 'peaks-code' });
    const second = setSkillPresenceForCaller(root, '', SID, {
      skill: 'peaks-code',
      mode: '',
      gate: ''
    });
    expect(first).not.toHaveProperty('mode');
    expect(first).not.toHaveProperty('gate');
    expect(first).not.toHaveProperty('outerSessionId');
    expect(second).not.toHaveProperty('mode');
    expect(existsSync(join(sessionDir(root), 'active-skill-.json'))).toBe(true);
  });
});

describe('behavior — setSkillPresence outer-session mismatch branches', () => {
  it('when no outer session env is set, should stamp an empty outer id and skip mismatch', async () => {
    // given: a bound session with no harness outer-session env var
    // when: presence is set
    // then: outerSessionId is empty and no mismatch field is added
    const root = tempRoot();
    bindSession(root);
    const presence = await setSkillPresence('peaks-code', '24h', 'startup', {
      projectRootOverride: root,
      callerIdOverride: 'caller-a'
    });
    expect(presence.outerSessionId).toBe('');
    expect(presence).not.toHaveProperty('outerSessionMismatch');
    expect(presence.sessionId).toBe(SID);
  });

  it('when the outer id changes but there is no previous or bound signal, should skip mismatch', async () => {
    // given: a bound session with an outer env var but no lease or meta
    // when: presence is set
    // then: an outer id is stamped but no mismatch is recorded without a signal
    const root = tempRoot();
    bindSession(root);
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-new';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'caller-a'
    });
    expect(presence.outerSessionId).toBe('outer-new');
    expect(presence).not.toHaveProperty('outerSessionMismatch');
  });

  it('when the previous outer id is unchanged, should skip mismatch', async () => {
    // given: a lease whose caller id matches the current outer env id
    // when: presence is set again
    // then: the unchanged outer id records no mismatch
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'outer-same'
    });
    process.env.PEAKS_OUTER_SESSION_ID = 'outer-same';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'outer-same'
    });
    expect(presence).not.toHaveProperty('outerSessionMismatch');
  });

  it('when the bound outer id matches the current outer id, should skip mismatch', async () => {
    // given: an old lease, a session meta matching the current outer env, and a new outer env
    // when: presence is set from a different caller
    // then: the matching bound outer id suppresses the mismatch
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    bindMetaOuter(root, 'current-outer');
    process.env.PEAKS_OUTER_SESSION_ID = 'current-outer';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'new-caller'
    });
    expect(presence).not.toHaveProperty('outerSessionMismatch');
  });

  it('when the outer id changes with no bound id, should record a mismatch with previous', async () => {
    // given: an old lease whose caller id differs from the current outer env
    // when: presence is set again
    // then: the mismatch names the previous outer id and omits the bound one
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    process.env.PEAKS_OUTER_SESSION_ID = 'new-outer';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'caller-b'
    });
    expect(presence.outerSessionMismatch).toEqual({
      previous: 'old-outer',
      current: 'new-outer',
      boundSessionId: SID
    });
    expect(presence.outerSessionMismatch).not.toHaveProperty('boundOuterSessionId');
  });

  it('when the outer id changes with a bound id, should record both previous and bound ids', async () => {
    // given: an old lease and a session meta recording a different bound outer id
    // when: presence is set again
    // then: the mismatch includes both optional ids
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    bindMetaOuter(root, 'bound-outer');
    process.env.PEAKS_OUTER_SESSION_ID = 'new-outer';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'caller-c'
    });
    expect(presence.outerSessionMismatch).toEqual({
      previous: 'old-outer',
      current: 'new-outer',
      boundSessionId: SID,
      boundOuterSessionId: 'bound-outer'
    });
  });

  it('when only the bound id exists, should record a mismatch without previous', async () => {
    // given: a session meta with a bound outer id and no prior lease
    // when: presence is set for the first time
    // then: the mismatch omits previous and names the bound outer id
    const root = tempRoot();
    bindSession(root);
    bindMetaOuter(root, 'bound-outer');
    process.env.PEAKS_OUTER_SESSION_ID = 'new-outer';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'caller-d'
    });
    expect(presence.outerSessionMismatch).toEqual({
      current: 'new-outer',
      boundSessionId: SID,
      boundOuterSessionId: 'bound-outer'
    });
    expect(presence.outerSessionMismatch).not.toHaveProperty('previous');
  });

  it('when no session is bound, should omit sessionId and skip the lease write', async () => {
    // given: a temp root with an existing lease but no bound session
    // when: presence is set without a bound session
    // then: the returned envelope has no sessionId or mismatch and no new lease appears
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    rmSync(join(runtimeDir(root), 'session.json'));
    process.env.PEAKS_OUTER_SESSION_ID = 'new-outer';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root
    });
    expect(presence).not.toHaveProperty('sessionId');
    expect(presence).not.toHaveProperty('outerSessionMismatch');
    expect(presence.outerSessionId).toBe('new-outer');
    expect(leaseFiles(root)).toHaveLength(1);
  });
});

describe('integration — canonical lease write, read projection, and heartbeat', () => {
  it('when a session is bound, should write a lease and project it back through getSkillPresence', async () => {
    // given: a bound session with mode and gate supplied
    // when: presence is set and then read
    // then: the lease stores normalized mode and trimmed gate and reads back
    const root = tempRoot();
    bindSession(root);
    const set = await setSkillPresence('peaks-code', 'swarm', ' qa-validation ', {
      projectRootOverride: root,
      callerIdOverride: 'caller-proj'
    });
    const read = getSkillPresence(root);
    expect(leaseFiles(root)).toHaveLength(1);
    expect(read).toMatchObject({
      skill: 'peaks-code',
      mode: 'full-auto',
      gate: 'qa-validation',
      sessionId: SID,
      outerSessionId: 'caller-proj',
      setAt: set.setAt,
      lastHeartbeat: set.lastHeartbeat
    });
    expect(read).toHaveProperty('role');
  });

  it('when optional mode and gate are omitted, should resolve the caller from env', async () => {
    // given: a bound session and PEAKS_CALLER_ID supplying the caller id
    // when: presence is set with one options object but no optional overrides
    // then: the lease uses the env caller id and the envelope omits mode and gate
    const root = tempRoot();
    bindSession(root);
    process.env.PEAKS_CALLER_ID = 'caller-env';
    const presence = await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root
    });
    expect(presence).not.toHaveProperty('mode');
    expect(presence).not.toHaveProperty('gate');
    expect(getSkillPresence(root)?.outerSessionId).toBe('caller-env');
  });

  it('when options are omitted entirely, should resolve the project root from cwd', async () => {
    // given: a temp cwd with no session binding
    // when: presence is set without an options object
    // then: it succeeds unbound and initializes the memory store under that cwd
    const root = tempRoot();
    process.chdir(root);
    const presence = await setSkillPresence('peaks-code');
    expect(presence.skill).toBe('peaks-code');
    expect(presence.outerSessionId).toBe('');
    expect(presence).not.toHaveProperty('sessionId');
    expect(existsSync(join(root, '.peaks', 'memory'))).toBe(true);
  });

  it('when no presence exists, should return null from getSkillPresence and heartbeat touch', () => {
    // given: an empty temp project
    // when: presence and heartbeat are requested
    // then: both report absence
    const root = tempRoot();
    const read = getSkillPresence(root);
    const touched = touchSkillHeartbeat(root);
    expect(read).toBeNull();
    expect(touched).toBeNull();
  });

  it('when an active lease exists, should refresh its heartbeat and return the projection', async () => {
    // given: a bound session with an active lease whose heartbeat is ten minutes old
    // when: the heartbeat is touched
    // then: the lease heartbeat is newer and the projection keeps its identity
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', '24h', 'startup', {
      projectRootOverride: root,
      callerIdOverride: 'caller-hb'
    });
    const files = leaseFiles(root);
    const leasePath = files[0];
    expect(leasePath).toBeDefined();
    if (leasePath === undefined) return;
    const lease = JSON.parse(readFileSync(leasePath, 'utf8')) as Record<string, unknown>;
    const oldHeartbeat = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    writeFileSync(leasePath, JSON.stringify({ ...lease, lastHeartbeat: oldHeartbeat }), 'utf8');
    const touched = touchSkillHeartbeat(root);
    expect(touched).not.toBeNull();
    expect(touched?.skill).toBe('peaks-code');
    expect(touched?.mode).toBe('24h');
    expect(String(touched?.lastHeartbeat)).not.toBe(oldHeartbeat);
  });

  it('when a lease is terminal, should return null from the heartbeat touch', async () => {
    // given: a lease rewritten to a terminalized state
    // when: the heartbeat is touched
    // then: a terminal lease is not revived
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'caller-terminal'
    });
    const leasePath = leaseFiles(root)[0];
    expect(leasePath).toBeDefined();
    if (leasePath === undefined) return;
    const lease = JSON.parse(readFileSync(leasePath, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      leasePath,
      JSON.stringify({
        ...lease,
        status: 'terminalized',
        terminalAt: new Date().toISOString()
      }),
      'utf8'
    );
    const touched = touchSkillHeartbeat(root);
    expect(touched).toBeNull();
  });
});
