// tests/unit/services/code/post-compact-detector-branch.test.ts
//
// Branch coverage for the post-compact auto-resume detector: session/runtime
// refusal paths, checkpoint discovery (missing/unreadable/stale/multiple),
// active-skill and presence-mode resolution, probe construction and the log
// line formatter.
//
// Dimensions covered:
//   - behavior:    every probe reason and optional probe field
//   - render:      the one-line auto-decisions formatter
//   - integration: temp runtime directories, checkpoint mtimes and metrics emit
//   - a11y:        refusal warnings naming observed skill/presence failures

import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { PostCompactResumeProbe } from '../../../../src/services/code/post-compact-detector.js';

const presenceState = vi.hoisted(() => ({
  skill: null as string | null,
  mode: null as 'full-auto' | 'assisted' | 'strict' | '24h' | null,
  fail: null as unknown,
  calls: 0
}));

vi.mock('../../../../src/services/skills/skill-presence-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/skills/skill-presence-service.js')
    >();
  return {
    ...actual,
    getSkillPresence: () => {
      presenceState.calls += 1;
      if (presenceState.fail !== null) throw presenceState.fail;
      if (presenceState.skill === null) return null;
      return {
        skill: presenceState.skill,
        ...(presenceState.mode !== null ? { mode: presenceState.mode } : {}),
        setAt: '2026-06-15T00:00:00.000Z'
      };
    }
  };
});

const { detectPostCompactResume, formatPostCompactResumeLogLine } =
  await import('../../../../src/services/code/post-compact-detector.js');

declareDimensions('tests/unit/services/code/post-compact-detector-branch.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const NOW = new Date('2026-06-15T12:00:00.000Z');
const TODAY_A = new Date('2026-06-15T08:00:00.000Z');
const TODAY_B = new Date('2026-06-15T18:00:00.000Z');
const YESTERDAY = new Date('2026-06-14T23:00:00.000Z');

const roots: string[] = [];

function makeProject(prefix = 'post-compact-branch-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function runtimeOf(root: string, sid: string): string {
  return join(root, '.peaks', '_runtime', sid);
}

function checkpointsOf(root: string, sid: string): string {
  return join(runtimeOf(root, sid), 'checkpoints');
}

function writeCheckpoint(
  root: string,
  sid: string,
  name: string,
  body: unknown,
  mtime: Date
): string {
  const dir = checkpointsOf(root, sid);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  utimesSync(path, mtime, mtime);
  return path;
}

beforeEach(() => {
  presenceState.skill = null;
  presenceState.mode = null;
  presenceState.fail = null;
  presenceState.calls = 0;
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

describe('detectPostCompactResume — refusals before resume', () => {
  it('when sessionId is empty or whitespace, should report sid-unbound', async () => {
    // given: empty and whitespace-only session ids
    // when:  the detector runs
    // then:  both short-circuit with sid-unbound and no warnings
    const root = makeProject();
    for (const sessionId of ['', '   ']) {
      const probe = await detectPostCompactResume({ projectRoot: root, sessionId });
      expect(probe.shouldAutoResume).toBe(false);
      expect(probe.reason).toBe('sid-unbound');
      expect(probe.warnings).toEqual([]);
    }
  });

  it('when the session id is unsafe or the runtime directory is missing, should report runtime-dir-missing', async () => {
    // given: an unsafe id and a safe id whose runtime dir was never created
    // when:  the detector runs
    // then:  both resolve to runtime-dir-missing
    const root = makeProject();
    const unsafe = await detectPostCompactResume({ projectRoot: root, sessionId: '../escape' });
    expect(unsafe.reason).toBe('runtime-dir-missing');
    mkdirSync(runtimeOf(root, 's1'), { recursive: true });
    const missing = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's2',
      activeSkill: 'peaks-code'
    });
    expect(missing.reason).toBe('runtime-dir-missing');
  });

  it('when checkpoints are absent, stale or unreadable, should report no-checkpoint-today', async () => {
    // given: a runtime dir with no checkpoints, then a txt, a directory .json and a stale checkpoint
    // when:  the detector runs
    // then:  both cases produce no-checkpoint-today with empty warnings
    const root = makeProject();
    mkdirSync(runtimeOf(root, 's1'), { recursive: true });
    const absent = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code'
    });
    expect(absent.reason).toBe('no-checkpoint-today');
    expect(absent.warnings).toEqual([]);

    const dir = checkpointsOf(root, 's1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'notes.txt'), 'ignored', 'utf8');
    mkdirSync(join(dir, 'bad.json'), { recursive: true });
    writeCheckpoint(root, 's1', 'old.json', { mode: 'full-auto' }, YESTERDAY);
    const stale = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(stale.reason).toBe('no-checkpoint-today');
    expect(stale.warnings).toEqual([]);
  });
});

describe('detectPostCompactResume — checkpoint selection and resume facts', () => {
  it('when one fresh checkpoint has mode and facts, should auto-resume and emit an event', async () => {
    // given: today's checkpoint carrying currentPlan, openQuestions and recentDecisions
    // when:  the detector runs
    // then:  the success probe carries every fact and observability receives the event
    const root = makeProject();
    const path = writeCheckpoint(
      root,
      's1',
      'cp.json',
      {
        mode: 'full-auto',
        currentPlan: 'ship the branch',
        openQuestions: ['q1'],
        recentDecisions: ['d1']
      },
      TODAY_A
    );
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(probe).toMatchObject({
      shouldAutoResume: true,
      reason: 'post-compact-match',
      mode: 'full-auto',
      checkpointPath: path,
      checkpointMtime: TODAY_A.toISOString(),
      task: 'ship the branch',
      openQuestions: ['q1'],
      recentDecisions: ['d1'],
      warnings: []
    });
    expect(existsSync(join(runtimeOf(root, 's1'), 'metrics', 'slices.jsonl'))).toBe(true);
  });

  it('when a fresh checkpoint has only a mode, should omit optional resume facts', async () => {
    // given: today's checkpoint with only mode set
    // when:  the detector runs
    // then:  task/openQuestions/recentDecisions are absent from the probe
    const root = makeProject();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'assisted' }, TODAY_A);
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(probe.shouldAutoResume).toBe(true);
    expect(probe.mode).toBe('assisted');
    expect('task' in probe).toBe(false);
    expect('openQuestions' in probe).toBe(false);
    expect('recentDecisions' in probe).toBe(false);
  });

  it('when multiple fresh checkpoints tie for newest, should refuse as ambiguous', async () => {
    // given: two today checkpoints with identical mtimes
    // when:  the detector runs
    // then:  the ambiguity warning names the count
    const root = makeProject();
    writeCheckpoint(root, 's1', 'a.json', { mode: 'full-auto' }, TODAY_A);
    writeCheckpoint(root, 's1', 'b.json', { mode: 'full-auto' }, TODAY_A);
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(probe.shouldAutoResume).toBe(false);
    expect(probe.reason).toBe('multiple-checkpoints-ambiguous');
    expect(probe.warnings).toEqual(["2 sessions have today's checkpoint; ambiguous"]);
  });

  it('when multiple fresh checkpoints have different mtimes, should pick the newest', async () => {
    // given: an older and a newer checkpoint from today
    // when:  the detector runs
    // then:  the newest checkpoint drives the resume
    const root = makeProject();
    writeCheckpoint(root, 's1', 'old-today.json', { mode: 'full-auto' }, TODAY_A);
    const newest = writeCheckpoint(root, 's1', 'new-today.json', { mode: 'full-auto' }, TODAY_B);
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(probe.shouldAutoResume).toBe(true);
    expect(probe.checkpointPath).toBe(newest);
    expect(probe.warnings).toEqual([]);
  });

  it('when now is omitted, should use the real clock for today detection', async () => {
    // given: a checkpoint whose mtime is the current instant
    // when:  the detector runs without an injected clock
    // then:  it still matches as today
    const root = makeProject();
    const now = new Date();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'full-auto' }, now);
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code'
    });
    expect(probe.shouldAutoResume).toBe(true);
  });
});

describe('detectPostCompactResume — mode field and active skill checks', () => {
  it('when the checkpoint has no mode field, should refuse with no-mode-field', async () => {
    // given: a fresh checkpoint without a mode
    // when:  the detector runs
    // then:  the refusal names the checkpoint path and mtime
    const root = makeProject();
    const path = writeCheckpoint(root, 's1', 'cp.json', { currentPlan: 'x' }, TODAY_A);
    const probe = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(probe.reason).toBe('no-mode-field');
    expect(probe.checkpointPath).toBe(path);
    expect(probe.checkpointMtime).toBe(TODAY_A.toISOString());
    expect(probe.warnings).toEqual([]);
  });

  it('when the active skill mismatches or is unset, should refuse with the observed name', async () => {
    // given: an explicit wrong skill, a presence-derived wrong skill and no presence
    // when:  the detector runs for each
    // then:  each warning names the observed skill or unset
    const root = makeProject();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'full-auto' }, TODAY_A);
    const explicit = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-rd',
      now: () => NOW
    });
    expect(explicit.reason).toBe('active-skill-mismatch');
    expect(explicit.warnings[0]).toContain('peaks-rd');

    presenceState.skill = 'peaks-rd';
    const fromPresence = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      now: () => NOW
    });
    expect(fromPresence.reason).toBe('active-skill-mismatch');
    expect(fromPresence.warnings[0]).toContain('peaks-rd');

    presenceState.skill = null;
    const unset = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      now: () => NOW
    });
    expect(unset.reason).toBe('active-skill-mismatch');
    expect(unset.warnings).toEqual(['active skill "unset" is not peaks-code']);
  });

  it('when reading the active skill hits an fs miss, should treat it as unset; other errors should surface', async () => {
    // given: a getSkillPresence that throws ENOENT, then a TypeError
    // when:  the detector runs without an activeSkill override
    // then:  ENOENT becomes active-skill-mismatch while TypeError rejects
    const root = makeProject();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'full-auto' }, TODAY_A);
    presenceState.fail = Object.assign(new Error('missing presence'), { code: 'ENOENT' });
    const missed = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      now: () => NOW
    });
    expect(missed.reason).toBe('active-skill-mismatch');
    expect(missed.warnings).toEqual(['active skill "unset" is not peaks-code']);
    presenceState.fail = new TypeError('unexpected presence bug');
    await expect(
      detectPostCompactResume({ projectRoot: root, sessionId: 's1', now: () => NOW })
    ).rejects.toThrow(TypeError);
  });

  it('when checkpoint mode is not a code mode, should resolve from override or presence', async () => {
    // given: an unknown checkpoint mode plus either a presence mode override or presence mode
    // when:  the detector runs
    // then:  the override wins first, else the valid presence mode is used
    const root = makeProject();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'legacy' }, TODAY_A);
    const override = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      presenceModeOverride: '24h',
      now: () => NOW
    });
    expect(override.shouldAutoResume).toBe(true);
    expect(override.mode).toBe('24h');

    presenceState.skill = 'peaks-code';
    presenceState.mode = 'assisted';
    presenceState.calls = 0;
    const fromPresence = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      now: () => NOW
    });
    expect(fromPresence.shouldAutoResume).toBe(true);
    expect(fromPresence.mode).toBe('assisted');
    expect(presenceState.calls).toBeGreaterThanOrEqual(2);
  });

  it('when presence mode cannot resolve, should return no-mode-field with any presence warning', async () => {
    // given: invalid checkpoint mode and presence returning no mode, throwing Error, or throwing a string
    // when:  the detector runs for each
    // then:  no-mode-field is returned and warnings record presence read failures
    const root = makeProject();
    writeCheckpoint(root, 's1', 'cp.json', { mode: 'legacy' }, TODAY_A);
    presenceState.skill = 'peaks-code';
    presenceState.mode = null;
    const noMode = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(noMode.reason).toBe('no-mode-field');
    expect(noMode.warnings).toEqual([]);

    presenceState.fail = new Error('presence boom');
    const errored = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(errored.reason).toBe('no-mode-field');
    expect(errored.warnings).toEqual(['presence read failed: presence boom']);

    presenceState.fail = 'raw failure';
    const stringErr = await detectPostCompactResume({
      projectRoot: root,
      sessionId: 's1',
      activeSkill: 'peaks-code',
      now: () => NOW
    });
    expect(stringErr.reason).toBe('no-mode-field');
    expect(stringErr.warnings).toEqual(['presence read failed: raw failure']);
  });
});

describe('formatPostCompactResumeLogLine', () => {
  it('when the probe skipped, should format the reason only', () => {
    // given: a non-resume probe
    // when:  the log line is formatted
    // then:  it names skip and the reason
    const probe: PostCompactResumeProbe = {
      shouldAutoResume: false,
      reason: 'no-checkpoint-today',
      warnings: []
    };
    expect(formatPostCompactResumeLogLine(probe)).toBe(
      'post-compact skip: reason=no-checkpoint-today'
    );
  });

  it('when the probe resumed, should include task, mode and checkpoint or fallbacks', () => {
    // given: a full resume probe and a resume probe missing optional fields
    // when:  each log line is formatted
    // then:  present values appear and absent ones fall back to unknown/unspecified
    const full: PostCompactResumeProbe = {
      shouldAutoResume: true,
      reason: 'post-compact-match',
      mode: 'full-auto',
      checkpointPath: 'a/cp.json',
      task: 'finish work',
      warnings: []
    };
    expect(formatPostCompactResumeLogLine(full)).toBe(
      'post-compact resume: finish work mode=full-auto checkpoint=a/cp.json'
    );
    const sparse: PostCompactResumeProbe = {
      shouldAutoResume: true,
      reason: 'post-compact-match',
      warnings: []
    };
    expect(formatPostCompactResumeLogLine(sparse)).toBe(
      'post-compact resume: unspecified mode=unknown checkpoint=unknown'
    );
  });
});
