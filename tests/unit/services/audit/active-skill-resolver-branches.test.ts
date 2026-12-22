// tests/unit/services/audit/active-skill-resolver-branches.test.ts
//
// Branch behaviour of the hook enforcer resolver: env override, session
// degradation (missing, malformed, unsafe, absent directory, directory-is-file),
// canonical lease filtering/projection/read fallback, legacy file fallback
// gating and normalization, and the two presence-query helpers.
//
// Dimensions covered: behavior, integration, render, a11y.
// The a11y dimension covers structured resolution shapes and degradation
// results asserted as data; there is no terminal or UI surface here.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  hasLeaseForCaller,
  hasPeaksLeaseInSession,
  resolveActiveSkillForCaller
} from '../../../../src/services/audit/enforcers/active-skill-resolver.js';
import { leaseFilePath } from '../../../../src/services/skills/presence-lease-store.js';
import { setPresenceLease } from '../../../../src/services/skills/presence-lease-service.js';

declareDimensions('tests/unit/services/audit/active-skill-resolver-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const SESSION = '2026-10-10-session-resolver';
let savedEnv: string | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resolver-branches-'));
  roots.push(root);
  return root;
}

function runtimeDir(root: string): string {
  return join(root, '.peaks', '_runtime');
}

function sessionDir(root: string): string {
  return join(runtimeDir(root), SESSION);
}

function writeSessionFile(root: string, sessionId = SESSION): void {
  const runtime = runtimeDir(root);
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'session.json'),
    JSON.stringify({ sessionId, createdAt: new Date().toISOString(), projectRoot: root }),
    'utf8'
  );
}

function makeProject(createSessionDir = true): string {
  const root = makeRoot();
  writeSessionFile(root);
  if (createSessionDir) mkdirSync(sessionDir(root), { recursive: true });
  return root;
}

function writeLease(
  root: string,
  callerId: string,
  opts: { skill?: string; mode?: string; now?: string } = {}
): void {
  setPresenceLease({
    projectRoot: root,
    sessionId: SESSION,
    callerId,
    workflowId: callerId,
    graphRef: `graphs/${callerId}.json`,
    skill: opts.skill ?? 'peaks-code',
    ...(opts.mode !== undefined ? { mode: opts.mode } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {})
  });
}

function patchLease(root: string, callerId: string, patch: Record<string, unknown>): void {
  const file = leaseFilePath(root, SESSION, callerId, callerId);
  const current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...current, ...patch }, null, 2), 'utf8');
}

function writeRawLease(root: string, fileName: string, lease: Record<string, unknown>): void {
  const dir = join(sessionDir(root), 'leases');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, fileName),
    JSON.stringify({
      callerId: 'caller-a',
      workflowId: 'caller-a',
      graphRef: 'graphs/caller-a.json',
      skill: 'peaks-code',
      depth: 0,
      startedAt: '2026-10-10T00:00:00.000Z',
      lastHeartbeat: '2026-10-10T00:00:00.000Z',
      status: 'running',
      schemaVersion: 1,
      ...lease
    }),
    'utf8'
  );
}

function writeLegacyFile(root: string, name: string, content: string): void {
  const dir = sessionDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, 'utf8');
}

beforeEach(() => {
  savedEnv = process.env.PEAKS_ACTIVE_SKILL;
  delete process.env.PEAKS_ACTIVE_SKILL;
});

afterEach(() => {
  if (savedEnv === undefined) {
    delete process.env.PEAKS_ACTIVE_SKILL;
  } else {
    process.env.PEAKS_ACTIVE_SKILL = savedEnv;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — environment override and session degradation', () => {
  it('when PEAKS_ACTIVE_SKILL is set, should return the env override before reading leases', () => {
    // given: an env override and a project that also holds a canonical lease
    // when: the active skill is resolved
    // then: the env override wins with env source and null ids
    const root = makeProject();
    writeLease(root, 'caller-a', { skill: 'peaks-code' });
    process.env.PEAKS_ACTIVE_SKILL = 'peaks-env';
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: 'peaks-env',
      callerId: null,
      sessionId: null,
      mode: null,
      source: 'env'
    });
  });

  it('when PEAKS_ACTIVE_SKILL is empty or unset, should fall through to session resolution', () => {
    // given: a project with an active session but no leases
    // when: the active skill is resolved with empty then deleted env override
    // then: both calls return none with the session id
    const root = makeProject();
    const expected = {
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    };
    process.env.PEAKS_ACTIVE_SKILL = '';
    expect(resolveActiveSkillForCaller(root)).toEqual(expected);
    delete process.env.PEAKS_ACTIVE_SKILL;
    expect(resolveActiveSkillForCaller(root)).toEqual(expected);
  });

  it('when no session binding exists or it is malformed, should return none with null session id', () => {
    // given: one project without a session file and one with malformed JSON
    // when: the active skill is resolved for each
    // then: both degrade to none with null session id
    const bare = makeRoot();
    const malformed = makeRoot();
    mkdirSync(runtimeDir(malformed), { recursive: true });
    writeFileSync(join(runtimeDir(malformed), 'session.json'), '{bad', 'utf8');
    const expected = { skill: null, callerId: null, sessionId: null, mode: null, source: 'none' };
    expect(resolveActiveSkillForCaller(bare)).toEqual(expected);
    expect(resolveActiveSkillForCaller(malformed)).toEqual(expected);
  });

  it('when the session id is an unsafe path segment, should degrade to none with null session id', () => {
    // given: a session binding whose session id contains path separators
    // when: the active skill is resolved
    // then: getSessionDir refusal is caught and reported as none with null session id
    const root = makeProject();
    writeSessionFile(root, '../escape');
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: null,
      callerId: null,
      sessionId: null,
      mode: null,
      source: 'none'
    });
  });

  it('when the session directory is absent, should report none with the resolved session id', () => {
    // given: a valid session binding whose session directory was never created
    // when: the active skill is resolved
    // then: none carries the session id and no skill
    const root = makeProject(false);
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    });
  });
});

describe('behavior — canonical lease projection and filtering', () => {
  it('when a running canonical lease carries swarm mode, should normalize it to full-auto', () => {
    // given: a canonical lease with status running and mode swarm
    // when: the active skill is resolved
    // then: it returns the canonical skill with normalized full-auto mode
    const root = makeProject();
    writeLease(root, 'caller-a', { skill: 'peaks-code', mode: 'swarm' });
    patchLease(root, 'caller-a', { status: 'running' });
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: 'peaks-code',
      callerId: 'caller-a',
      sessionId: SESSION,
      mode: 'full-auto',
      source: 'canonical'
    });
  });

  it('when a canonical lease has no mode, should return null mode', () => {
    // given: a canonical preparing lease written without a mode field
    // when: the active skill is resolved
    // then: the projection carries mode null
    const root = makeProject();
    writeLease(root, 'caller-a', { skill: 'peaks-code' });
    const resolved = resolveActiveSkillForCaller(root);
    expect(resolved.mode).toBeNull();
    expect(resolved.skill).toBe('peaks-code');
    expect(resolved.source).toBe('canonical');
  });

  it('when leases are terminalized or carry empty or non-string skills, should skip them', () => {
    // given: a terminalized lease, an empty-skill lease and a numeric-skill lease
    // when: the active skill is resolved
    // then: no lease qualifies and none is returned with the session id
    const root = makeProject();
    writeLease(root, 'caller-done', { skill: 'peaks-done' });
    patchLease(root, 'caller-done', { status: 'terminalized' });
    writeRawLease(root, 'presence-empty-empty.json', {
      callerId: 'empty',
      workflowId: 'empty',
      skill: ''
    });
    writeRawLease(root, 'presence-num-num.json', {
      callerId: 'num',
      workflowId: 'num',
      skill: 123
    });
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    });
  });

  it('when a fresher lease cannot be read back, should fall through to the next valid lease', () => {
    // given: a newer lease whose fields point at a missing file and an older valid lease
    // when: the active skill is resolved
    // then: the unreadable lease is skipped and the valid canonical lease is returned
    const root = makeProject();
    writeLease(root, 'caller-valid', { skill: 'peaks-valid', now: '2026-10-10T00:00:00.000Z' });
    writeRawLease(root, 'presence-broken-broken.json', {
      callerId: 'ghost',
      workflowId: 'ghost',
      graphRef: 'graphs/ghost.json',
      skill: 'peaks-broken',
      status: 'running',
      startedAt: '2026-10-10T09:00:00.000Z',
      lastHeartbeat: '2026-10-10T09:00:00.000Z'
    });
    const resolved = resolveActiveSkillForCaller(root);
    expect(resolved.skill).toBe('peaks-valid');
    expect(resolved.callerId).toBe('caller-valid');
    expect(resolved.source).toBe('canonical');
  });

  it('when the read lease projection has an empty or non-string skill, should ignore it', () => {
    // given: two projects where an alias lease resolves to a target file with an invalid skill
    // when: the active skill is resolved for each
    // then: both projections fail the skill check and degrade to none
    const emptySkillRoot = makeProject();
    writeRawLease(emptySkillRoot, 'presence-alias-alias.json', {
      callerId: 'target',
      workflowId: 'target',
      graphRef: 'graphs/target.json',
      skill: 'peaks-list',
      status: 'running'
    });
    writeRawLease(emptySkillRoot, 'presence-target-target.json', {
      callerId: 'target',
      workflowId: 'target',
      graphRef: 'graphs/target.json',
      skill: '',
      status: 'running'
    });
    writeRawLease(emptySkillRoot, 'presence-broken-broken.json', {
      callerId: 'target',
      workflowId: 'target',
      graphRef: 'graphs/target.json',
      skill: '',
      status: 'running'
    });
    const numericSkillRoot = makeProject();
    writeRawLease(numericSkillRoot, 'presence-alias-alias.json', {
      callerId: 'target',
      workflowId: 'target',
      graphRef: 'graphs/target.json',
      skill: 'peaks-list',
      status: 'running'
    });
    writeRawLease(numericSkillRoot, 'presence-target-target.json', {
      callerId: 'target',
      workflowId: 'target',
      graphRef: 'graphs/target.json',
      skill: 42,
      status: 'running'
    });
    const expected = {
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    };
    expect(resolveActiveSkillForCaller(emptySkillRoot)).toEqual(expected);
    expect(resolveActiveSkillForCaller(numericSkillRoot)).toEqual(expected);
  });

  it('when a callerId filter is supplied, should only accept matching leases and ignore empty filters', () => {
    // given: one canonical lease for caller-a
    // when: the resolver is called with mismatched, matching, empty, null and absent filters
    // then: only the mismatched filter yields none
    const root = makeProject();
    writeLease(root, 'caller-a', { skill: 'peaks-a' });
    expect(resolveActiveSkillForCaller(root, { callerId: 'caller-b' }).source).toBe('none');
    expect(resolveActiveSkillForCaller(root, { callerId: 'caller-a' }).skill).toBe('peaks-a');
    expect(resolveActiveSkillForCaller(root, { callerId: '' }).skill).toBe('peaks-a');
    expect(resolveActiveSkillForCaller(root, { callerId: null }).skill).toBe('peaks-a');
    expect(resolveActiveSkillForCaller(root, { legacyPresence: false }).skill).toBe('peaks-a');
    expect(resolveActiveSkillForCaller(root).skill).toBe('peaks-a');
  });

  it('when listing leases throws, should degrade to none and make queries return false', () => {
    // given: a leases path that is a file so readdirSync throws
    // when: the resolver and both presence queries run
    // then: the resolver catches the throw and both queries fail closed
    const root = makeProject();
    writeFileSync(join(sessionDir(root), 'leases'), 'not a directory', 'utf8');
    expect(resolveActiveSkillForCaller(root)).toEqual({
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    });
    expect(hasPeaksLeaseInSession(root)).toBe(false);
    expect(hasLeaseForCaller(root, 'caller-a')).toBe(false);
  });

  it('when the session directory path is a file, should catch readdirSync and return none', () => {
    // given: a session binding whose session directory path is occupied by a file
    // when: legacy resolution is requested
    // then: the legacy directory read fails soft and none is returned
    const root = makeProject(false);
    writeFileSync(sessionDir(root), 'file instead of directory', 'utf8');
    expect(resolveActiveSkillForCaller(root, { legacyPresence: true })).toEqual({
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    });
  });
});

describe('behavior — legacy lease fallback', () => {
  it('when legacyPresence is not true, should ignore legacy files until opted in', () => {
    // given: a legacy active-skill file without a mode field
    // when: the resolver runs with default, false and true legacyPresence settings
    // then: only the opted-in call reads the legacy file
    const root = makeProject();
    writeLegacyFile(root, 'active-skill-caller-a.json', JSON.stringify({ skill: 'peaks-legacy' }));
    expect(resolveActiveSkillForCaller(root).source).toBe('none');
    expect(resolveActiveSkillForCaller(root, { legacyPresence: false }).source).toBe('none');
    expect(resolveActiveSkillForCaller(root, { legacyPresence: true })).toEqual({
      skill: 'peaks-legacy',
      callerId: 'caller-a',
      sessionId: SESSION,
      mode: null,
      source: 'file'
    });
  });

  it('when legacy entries are malformed or wrongly shaped, should skip them all', () => {
    // given: a legacy directory with non-matching names, a directory entry, malformed JSON and bad shapes
    // when: legacy resolution runs
    // then: every entry is skipped and none is returned
    const root = makeProject();
    const dir = sessionDir(root);
    writeFileSync(join(dir, 'notes.txt'), 'x', 'utf8');
    writeFileSync(join(dir, 'other.json'), '{}', 'utf8');
    writeFileSync(join(dir, 'active-skill-ignore.txt'), 'x', 'utf8');
    mkdirSync(join(dir, 'active-skill-dir.json'), { recursive: true });
    writeFileSync(join(dir, 'active-skill-bad.json'), '{bad', 'utf8');
    writeFileSync(join(dir, 'active-skill-empty.json'), JSON.stringify({ skill: '' }), 'utf8');
    writeFileSync(join(dir, 'active-skill-num.json'), JSON.stringify({ skill: 42 }), 'utf8');
    expect(resolveActiveSkillForCaller(root, { legacyPresence: true })).toEqual({
      skill: null,
      callerId: null,
      sessionId: SESSION,
      mode: null,
      source: 'none'
    });
  });

  it('when a legacy file is valid, should return caller, session and normalized mode', () => {
    // given: a valid legacy file carrying a known mode token
    // when: legacy resolution runs
    // then: the file projection carries the filename caller id and the mode token
    const root = makeProject();
    writeLegacyFile(
      root,
      'active-skill-good.json',
      JSON.stringify({ skill: 'peaks-good', mode: 'assisted' })
    );
    expect(resolveActiveSkillForCaller(root, { legacyPresence: true })).toEqual({
      skill: 'peaks-good',
      callerId: 'good',
      sessionId: SESSION,
      mode: 'assisted',
      source: 'file'
    });
  });

  it('when a legacy file carries swarm or unknown modes, should normalize or null them', () => {
    // given: two projects with legacy files carrying swarm and an unknown mode
    // when: legacy resolution runs for each
    // then: swarm maps to full-auto and the unknown mode becomes null
    const swarmRoot = makeProject();
    writeLegacyFile(
      swarmRoot,
      'active-skill-swarm.json',
      JSON.stringify({ skill: 'peaks-swarm', mode: 'swarm' })
    );
    const mysteryRoot = makeProject();
    writeLegacyFile(
      mysteryRoot,
      'active-skill-mystery.json',
      JSON.stringify({ skill: 'peaks-mystery', mode: 'mystery' })
    );
    expect(resolveActiveSkillForCaller(swarmRoot, { legacyPresence: true }).mode).toBe('full-auto');
    expect(resolveActiveSkillForCaller(mysteryRoot, { legacyPresence: true }).mode).toBeNull();
  });
});
