// tests/unit/services/skills/skill-presence-service-rotation.test.ts
//
// Branch coverage for `clearStalePresenceOnRotation`: every refusal reason, the
// rotated-out matching path, legacy-slot cleanup success and failure, and the
// null rotated-out arm. All filesystem work happens under a temp project root.
//
// Dimensions covered: behavior, render, a11y; integration is omitted because
// the rotation tests only use real temp fs fixtures through the public API and
// the canonical write path is covered by the sibling branches file.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  clearStalePresenceOnRotation,
  setSkillPresence
} from '../../../../src/services/skills/skill-presence-service.js';

declareDimensions(
  'tests/unit/services/skills/skill-presence-service-rotation.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'rotation clear outcomes are exercised through real temp fixtures in the sibling branches file'
    }
  ]
);

const SID = 'sid-presence-rotation';
const ENV_KEYS = [
  'PEAKS_CALLER_ID',
  'PEAKS_SESSION_ID',
  'PEAKS_OUTER_SESSION_ID',
  'CLAUDE_CODE_SESSION_ID'
] as const;
const savedEnv: Record<string, string | undefined> = {};
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-presence-rotation-'));
  roots.push(root);
  return root;
}

function runtimeDir(root: string): string {
  return join(root, '.peaks', '_runtime');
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

function stageLegacySlot(root: string, file = 'active-skill.json'): void {
  const dir = file === 'active-skill.json' ? runtimeDir(root) : join(root, '.peaks');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), JSON.stringify({ skill: 'peaks-code' }), 'utf8');
}

beforeEach(() => {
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

describe('behavior — clearStalePresenceOnRotation outcomes', () => {
  it('when the caller supplies no intent source, should refuse before reading presence', () => {
    // given: an empty project and an undefined current outer session id
    // when: the rotation clear runs
    // then: it short-circuits with no-intent-source
    const root = tempRoot();
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: undefined,
      rotatedOutSessionId: 'old'
    });
    expect(outcome).toEqual({ cleared: false, reason: 'no-intent-source' });
  });

  it('when no presence exists, should report no-presence', () => {
    // given: an empty project and a current outer id
    // when: the rotation clear runs
    // then: nothing can be cleared
    const root = tempRoot();
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'new-outer',
      rotatedOutSessionId: 'old-outer'
    });
    expect(outcome).toEqual({ cleared: false, reason: 'no-presence' });
  });

  it('when the recorded outer matches the current outer, should report not-stale', async () => {
    // given: a lease recorded by the same outer that is still current
    // when: the rotation clear runs with current equal to recorded
    // then: the presence is left alone and reported not-stale
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'shared-outer'
    });
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'shared-outer',
      rotatedOutSessionId: null
    });
    expect(outcome).toEqual({
      cleared: false,
      reason: 'not-stale',
      recordedOuter: 'shared-outer'
    });
  });

  it('when the recorded outer belongs to another live outer, should keep it', async () => {
    // given: a lease recorded by a different live outer session
    // when: the rotation clear runs for a different rotated-out id
    // then: the other live outer's presence is preserved
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'live-outer'
    });
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'new-outer',
      rotatedOutSessionId: 'old-outer'
    });
    expect(outcome).toEqual({
      cleared: false,
      reason: 'recorded-by-different-outer',
      recordedOuter: 'live-outer'
    });
  });

  it('when rotation matches a recorded outer and a legacy slot exists, should clear it', async () => {
    // given: a lease recorded by the rotated-out outer and a legacy active-skill slot
    // when: the rotation clear runs with current different from recorded
    // then: the slot is removed and the mismatch reason is returned
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    stageLegacySlot(root);
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'new-outer',
      rotatedOutSessionId: 'old-outer'
    });
    expect(outcome).toEqual({
      cleared: true,
      reason: 'outer-session-mismatch',
      recordedOuter: 'old-outer'
    });
  });

  it('when rotation matches but no legacy slot exists, should report clear-failed', async () => {
    // given: a lease recorded by the old outer and no legacy single-slot file
    // when: the rotation clear runs
    // then: the clear attempts but reports false
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'new-outer',
      rotatedOutSessionId: 'old-outer'
    });
    expect(outcome).toEqual({
      cleared: false,
      reason: 'clear-failed',
      recordedOuter: 'old-outer'
    });
  });

  it('when rotatedOut is null and the legacy slot exists, should still clear on mismatch', async () => {
    // given: a lease recorded by an outer different from current and a legacy slot
    // when: the rotation clear runs with a null rotated-out id
    // then: the null rotated-out id skips the different-outer guard and clears
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'old-outer'
    });
    stageLegacySlot(root, '.active-skill.json');
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'new-outer',
      rotatedOutSessionId: null
    });
    expect(outcome).toEqual({
      cleared: true,
      reason: 'outer-session-mismatch',
      recordedOuter: 'old-outer'
    });
  });
});

describe('render — rotation outcome shape', () => {
  it('when not-stale is returned, should include the recorded outer id field', async () => {
    // given: a lease whose recorded outer matches the current outer string
    // when: the rotation clear runs
    // then: the envelope carries cleared, reason and recordedOuter
    const root = tempRoot();
    bindSession(root);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: 'reconnect-outer'
    });
    const outcome = clearStalePresenceOnRotation({
      projectRootOverride: root,
      currentOuterSessionId: 'reconnect-outer',
      rotatedOutSessionId: 'old-outer'
    });
    expect(outcome).toEqual({
      cleared: false,
      reason: 'not-stale',
      recordedOuter: 'reconnect-outer'
    });
  });
});

describe('a11y — rotation outcome reasons are actionable', () => {
  it('when clearing is refused, should expose reason strings the caller can show', async () => {
    // given: a project with no presence and a project with a live other outer
    // when: both rotation clear paths run
    // then: each named reason is present for the caller to surface
    const empty = tempRoot();
    const other = tempRoot();
    bindSession(other);
    await setSkillPresence('peaks-code', undefined, undefined, {
      projectRootOverride: other,
      callerIdOverride: 'live-other'
    });
    const noPresence = clearStalePresenceOnRotation({
      projectRootOverride: empty,
      currentOuterSessionId: 'new',
      rotatedOutSessionId: 'old'
    });
    const differentOuter = clearStalePresenceOnRotation({
      projectRootOverride: other,
      currentOuterSessionId: 'new',
      rotatedOutSessionId: 'old'
    });
    expect(noPresence.reason).toBe('no-presence');
    expect(differentOuter.reason).toBe('recorded-by-different-outer');
    expect(differentOuter.recordedOuter).toBe('live-other');
  });
});
