// tests/unit/skills/usage-writer.test.ts
//
// The write path, proved on a real temp project: an active-skill change appends
// one `explicit` event, a confirmed plan appends one `plan-confirmed` event per
// distinct node lane, a draft/cancelled/stuck/returned plan appends nothing, a
// repeated set appends nothing, and an unwritable store never fails the
// presence write it travelled with.
//
// Dimensions:
//   - behavior:    which presence change records what
//   - render:      the event JSON a line carries
//   - integration: a real bound session, a real lease, the real store file
//   - a11y:        the presence envelope the operator sees, unchanged

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { setSkillPresence } from '../../../src/services/skills/skill-presence-service.js';
import {
  recordPresenceUsageBestEffort,
  usageLogPath
} from '../../../src/services/skills/usage-log.js';
import type { UsageEvent } from '../../../src/services/skills/usage-log.js';

declareDimensions('tests/unit/skills/usage-writer.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SESSION_ID = 'session-usage-writer';
const CALLER_ID = 'caller-usage-writer';
const NOW = '2026-12-08T00:00:00Z';

const projects: string[] = [];

afterEach(() => {
  for (const project of projects.splice(0)) rmSync(project, { recursive: true, force: true });
});

/** A fresh temp project root. */
function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-usage-writer-'));
  projects.push(root);
  return root;
}

/** Write the project-global binding the way `peaks workspace init` does. */
function bindSession(root: string): void {
  const runtimeDir = join(root, '.peaks', '_runtime');
  mkdirSync(join(runtimeDir, SESSION_ID), { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId: SESSION_ID, createdAt: NOW, projectRoot: root }, null, 2),
    'utf8'
  );
}

/** The events on disk, in append order. */
function readEvents(root: string): UsageEvent[] {
  const file = usageLogPath(root);
  if (!existsSync(file) || !statSync(file).isFile()) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as UsageEvent);
}

/** Write a plan artifact and return its project-relative path. */
function writePlan(root: string, plan: Record<string, unknown>): string {
  const relative = `.peaks/_runtime/${SESSION_ID}/sc/plan-rid-plan.json`;
  const absolute = join(root, ...relative.split('/'));
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, JSON.stringify(plan), 'utf8');
  return relative;
}

/** A plan fixture; `overrides` replace top-level keys only. */
function plan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'confirmed',
    confirmation: { text: '选第一条' },
    nodes: [{ laneId: 'peaks-idea' }, { laneId: 'peaks-code' }, { laneId: 'peaks-code' }],
    ...overrides
  };
}

describe('(behavior) which presence change records what', () => {
  it('when an explicit named pick changes the active skill, should append one explicit event', () => {
    // given: a previous skill that differs from the new one and no handoff marker
    // when: the presence usage is recorded
    // then: one explicit event for the new skill is on disk
    const root = project();
    recordPresenceUsageBestEffort({
      projectRoot: root,
      skill: 'peaks-code',
      previousSkill: 'peaks-solo',
      now: NOW
    });
    const events = readEvents(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      v: 1,
      at: NOW,
      lane: 'peaks-code',
      kind: 'explicit'
    });
  });

  it('when a single-lane handoff is recorded, should append nothing', () => {
    // given: a planner handoff with no confirmed plan
    // when: the presence usage is recorded
    // then: the store stays empty
    const root = project();
    recordPresenceUsageBestEffort({
      projectRoot: root,
      skill: 'peaks-idea',
      previousSkill: 'peaks-compose',
      now: NOW,
      viaHandoff: true
    });
    expect(readEvents(root)).toEqual([]);
  });

  it('when the active skill is set again, should append nothing', () => {
    // given: the same skill already active
    // when: the presence usage is recorded twice
    // then: no event is written
    const root = project();
    const input = {
      projectRoot: root,
      skill: 'peaks-code',
      previousSkill: 'peaks-code',
      now: NOW
    };
    recordPresenceUsageBestEffort(input);
    recordPresenceUsageBestEffort(input);
    expect(readEvents(root)).toEqual([]);
  });

  it('when a confirmed plan is handed off, should append one event per distinct lane', () => {
    // given: a confirmed plan whose nodes name three lanes, one twice
    // when: the handoff records the plan
    // then: two distinct plan-confirmed events are on disk
    const root = project();
    const viaPlanPath = writePlan(root, plan());
    recordPresenceUsageBestEffort({
      projectRoot: root,
      skill: 'peaks-idea',
      previousSkill: null,
      now: NOW,
      viaPlanPath
    });
    const events = readEvents(root);
    expect(events.map((event) => event.lane).sort()).toEqual(['peaks-code', 'peaks-idea']);
    expect(events.every((event) => event.kind === 'plan-confirmed')).toBe(true);
  });

  it('when a plan is not confirmed, should append nothing', () => {
    // given: each non-confirmed status, a confirmed plan without the person's words, and a missing plan
    // when: the handoff records each in turn
    // then: none of them writes an event
    for (const status of ['draft', 'cancelled', 'stuck', 'returned']) {
      const root = project();
      recordPresenceUsageBestEffort({
        projectRoot: root,
        skill: 'peaks-code',
        previousSkill: null,
        now: NOW,
        viaPlanPath: writePlan(root, plan({ status }))
      });
      expect(readEvents(root)).toEqual([]);
    }
    const unconfirmed = project();
    recordPresenceUsageBestEffort({
      projectRoot: unconfirmed,
      skill: 'peaks-code',
      previousSkill: null,
      now: NOW,
      viaPlanPath: writePlan(unconfirmed, plan({ confirmation: null }))
    });
    expect(readEvents(unconfirmed)).toEqual([]);
    const missing = project();
    recordPresenceUsageBestEffort({
      projectRoot: missing,
      skill: 'peaks-code',
      previousSkill: null,
      now: NOW,
      viaPlanPath: `.peaks/_runtime/${SESSION_ID}/sc/missing.json`
    });
    expect(readEvents(missing)).toEqual([]);
  });

  it('when the store cannot be written, should not throw', () => {
    // given: a `usage.jsonl` path that is a directory, so append fails
    // when: the usage is recorded
    // then: nothing escapes the best-effort append
    const root = project();
    mkdirSync(usageLogPath(root), { recursive: true });
    expect(() =>
      recordPresenceUsageBestEffort({
        projectRoot: root,
        skill: 'peaks-code',
        previousSkill: null,
        now: NOW
      })
    ).not.toThrow();
  });

  it('when the existing store has a malformed line, should append beside it and keep it', () => {
    // given: a store whose first line is malformed
    // when: one event is recorded
    // then: the malformed line is untouched and a valid event follows it
    const root = project();
    const file = usageLogPath(root);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{"broken"\n', 'utf8');
    recordPresenceUsageBestEffort({
      projectRoot: root,
      skill: 'peaks-code',
      previousSkill: null,
      now: NOW
    });
    const lines = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line.length > 0);
    expect(lines[0]).toBe('{"broken"');
    expect(lines[1]).toBeDefined();
    expect(JSON.parse(lines[1]!)).toMatchObject({ lane: 'peaks-code', kind: 'explicit' });
  });
});

describe('(render) the event a line carries', () => {
  it('when an event is written, should carry exactly the four schema keys', () => {
    // given: one ordinary change
    // when: the line is read back
    // then: its keys are v, at, lane and kind and no request text is present
    const root = project();
    recordPresenceUsageBestEffort({
      projectRoot: root,
      skill: 'peaks-design',
      previousSkill: null,
      now: NOW
    });
    const event = readEvents(root)[0]!;
    expect(Object.keys(event).sort()).toEqual(['at', 'kind', 'lane', 'v']);
    expect(event).not.toHaveProperty('requestText');
    expect(event).not.toHaveProperty('sessionId');
  });
});

describe('(integration) the presence write carries the usage append', () => {
  it('when a bound session changes skill, should land the lease and one usage line', async () => {
    // given: a bound temp project and no prior presence
    // when: the canonical presence write runs
    // then: it reports the skill active and the store holds one explicit event
    const root = project();
    bindSession(root);
    const presence = await setSkillPresence('peaks-code', '24h', 'D', {
      projectRootOverride: root,
      callerIdOverride: CALLER_ID
    });
    expect(presence.skill).toBe('peaks-code');
    const events = readEvents(root);
    expect(events).toHaveLength(1);
    expect(events[0]?.lane).toBe('peaks-code');
    expect(events[0]?.kind).toBe('explicit');
  });

  it('when a second set repeats the active skill, should append no second line', async () => {
    // given: a bound project where the skill is already active
    // when: the same skill is set twice
    // then: the store holds exactly one line
    const root = project();
    bindSession(root);
    const options = { projectRootOverride: root, callerIdOverride: CALLER_ID };
    await setSkillPresence('peaks-code', '24h', 'D', options);
    await setSkillPresence('peaks-code', '24h', 'D', options);
    expect(readEvents(root)).toHaveLength(1);
  });

  it('when a single-lane handoff sets presence, should record no usage line', async () => {
    // given: a bound temp project and a handoff with no confirmed plan
    // when: the canonical presence write runs with the handoff marker
    // then: the lease lands and the store holds no line
    const root = project();
    bindSession(root);
    const presence = await setSkillPresence('peaks-idea', '24h', 'D', {
      projectRootOverride: root,
      callerIdOverride: CALLER_ID,
      viaHandoff: true
    });
    expect(presence.skill).toBe('peaks-idea');
    expect(readEvents(root)).toEqual([]);
  });

  it('when the store cannot be appended, should still write the lease and report success', async () => {
    // given: a bound project whose `usage.jsonl` is a directory
    // when: the canonical presence write runs
    // then: it resolves, the lease exists, and no error surfaces
    const root = project();
    bindSession(root);
    mkdirSync(usageLogPath(root), { recursive: true });
    const presence = await setSkillPresence('peaks-code', '24h', 'D', {
      projectRootOverride: root,
      callerIdOverride: CALLER_ID
    });
    expect(presence.skill).toBe('peaks-code');
    expect(readEvents(root)).toEqual([]);
  });
});

describe('(a11y) the operator-facing envelope', () => {
  it('when the presence write returns, should carry the presence and no usage field', async () => {
    // given: a bound temp project
    // when: the canonical presence write runs
    // then: the returned envelope names the skill and grows no usage surface
    const root = project();
    bindSession(root);
    const presence = await setSkillPresence('peaks-idea', undefined, undefined, {
      projectRootOverride: root,
      callerIdOverride: CALLER_ID
    });
    expect(presence.skill).toBe('peaks-idea');
    expect(Object.hasOwn(presence, 'usage')).toBe(false);
    expect(Object.hasOwn(presence, 'laneAffinity')).toBe(false);
  });
});
