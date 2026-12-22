// tests/unit/services/session/session-resume-service-branches.test.ts
//
// Branch coverage for buildResumeContext: missing and unreadable checkpoint
// files, relative-age buckets and malformed dates, rendered markdown sections
// for empty and populated snapshots, git-status inclusion, POSIX path output
// and the injectable clock.
//
// Dimensions covered: behavior, integration, render, a11y.
// Filesystem fixtures live under os.tmpdir(); readFileSync is hooked only to
// exercise the non-Error throw branch.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const fsHooks = vi.hoisted(() => ({
  readFileSync: null as ((...args: unknown[]) => unknown) | null
}));

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    readFileSync: (...args: unknown[]) =>
      fsHooks.readFileSync
        ? fsHooks.readFileSync(...args)
        : (actual.readFileSync as unknown as (...a: unknown[]) => unknown)(...args)
  };
});

import { buildResumeContext } from '../../../../src/services/session/session-resume-service.js';
import type { CheckpointSnapshot } from '../../../../src/services/session/session-checkpoint-service.js';

declareDimensions('tests/unit/services/session/session-resume-service-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const BASE_ISO = '2026-12-23T12:00:00.000Z';
const BASE_MS = Date.parse(BASE_ISO);
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-resume-'));
  roots.push(root);
  return root;
}

function snapshot(overrides: Partial<CheckpointSnapshot> = {}): CheckpointSnapshot {
  return {
    sessionId: '2026-12-23-session-abc123',
    lastActivity: '2026-12-23T11:59:00.000Z',
    currentPlan: '',
    openQuestions: [],
    recentDecisions: [],
    recentArtifactPaths: [],
    gitStatus: '',
    skillsActive: [],
    todoState: [],
    reason: 'context-fill',
    createdAt: BASE_ISO,
    ...overrides
  };
}

function writeCheckpointFile(content: unknown): string {
  const root = tempRoot();
  const path = join(root, 'checkpoint.json');
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
  return path;
}

function atMs(ms: number): () => Date {
  return () => new Date(ms);
}

beforeEach(() => {
  fsHooks.readFileSync = null;
});

afterEach(() => {
  fsHooks.readFileSync = null;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — file guards and read failures', () => {
  it('when the checkpoint file does not exist, should throw RESUME_NOT_FOUND naming the path', () => {
    // given: a path under a temp root that was never created
    // when: buildResumeContext runs
    // then: the error carries the not-found code and the path
    const root = tempRoot();
    const missing = join(root, 'missing.json');
    expect(() => buildResumeContext({ checkpointPath: missing })).toThrow(
      `RESUME_NOT_FOUND: checkpoint file not found: ${missing}`
    );
  });

  it('when the checkpoint path is a directory, should throw RESUME_READ_FAILED with the OS message', () => {
    // given: an existing directory used as the checkpoint path
    // when: buildResumeContext runs
    // then: the Error branch of the read catch wraps the filesystem message
    const root = tempRoot();
    const dir = join(root, 'not-a-file');
    mkdirSync(dir);
    expect(() => buildResumeContext({ checkpointPath: dir })).toThrow(/^RESUME_READ_FAILED:/);
    expect(() => buildResumeContext({ checkpointPath: dir })).toThrow('RESUME_READ_FAILED');
  });

  it('when reading throws a non-Error value, should stringify it in RESUME_READ_FAILED', () => {
    // given: a real checkpoint file and a read hook that throws a plain string
    // when: buildResumeContext runs
    // then: the thrown message embeds the stringified value
    const path = writeCheckpointFile(snapshot());
    fsHooks.readFileSync = () => {
      throw 'plain read failure';
    };
    expect(() => buildResumeContext({ checkpointPath: path })).toThrow(
      'RESUME_READ_FAILED: cannot read checkpoint: plain read failure'
    );
  });
});

describe('behavior — relative age formatting buckets', () => {
  const cases: ReadonlyArray<readonly [string, number, string]> = [
    ['in the future', -1_000, 'in the future'],
    ['zero', 0, '0s ago'],
    ['seconds', 30_000, '30s ago'],
    ['just under a minute', 59_999, '59s ago'],
    ['one minute', 60_000, '1m ago'],
    ['minutes', 59 * 60_000 + 59_000, '59m ago'],
    ['one hour', 60 * 60_000, '1h ago'],
    ['hours', 23 * 60 * 60_000 + 59 * 60_000, '23h ago'],
    ['one day', 24 * 60 * 60_000, '1d ago'],
    ['days', 29 * 24 * 60 * 60_000, '29d ago'],
    ['one month', 30 * 24 * 60 * 60_000, '1mo ago'],
    ['many months', 90 * 24 * 60 * 60_000, '3mo ago']
  ];

  it('when the checkpoint age falls in each bucket, should render the matching label and age', () => {
    // given: a checkpoint at a fixed instant and an injected clock offset per case
    // when: buildResumeContext runs for every offset
    // then: the relative label follows the bucket boundaries and ageMs equals the offset
    const path = writeCheckpointFile(snapshot());
    for (const [name, delta, expected] of cases) {
      const result = buildResumeContext({
        checkpointPath: path,
        now: atMs(BASE_MS + delta)
      });
      expect(result.relativeAgeLabel, name).toBe(expected);
      expect(result.checkpointAgeMs, name).toBe(delta);
      expect(result.markdown, name).toContain(`- Relative age: **${expected}**`);
    }
  });
});

describe('behavior — malformed and throwing clocks', () => {
  it('when createdAt is not a parseable date, should keep the unknown-age defaults', () => {
    // given: a snapshot whose createdAt is invalid
    // when: buildResumeContext runs
    // then: ageMs is null, the label is unknown age and the markdown carries it
    const path = writeCheckpointFile(snapshot({ createdAt: 'not-a-date' }));
    const result = buildResumeContext({ checkpointPath: path, now: atMs(BASE_MS) });
    expect(result.checkpointAgeMs).toBeNull();
    expect(result.relativeAgeLabel).toBe('unknown age');
    expect(result.markdown).toContain('- Relative age: **unknown age**');
  });

  it('when reading the date time throws, should swallow the error and keep the defaults', () => {
    // given: a valid snapshot and a Date.prototype.getTime that throws
    // when: buildResumeContext computes the relative age
    // then: the catch leaves ageMs null and the label unknown age
    const path = writeCheckpointFile(snapshot());
    vi.spyOn(Date.prototype, 'getTime').mockImplementation(() => {
      throw new Error('clock broke');
    });
    const result = buildResumeContext({
      checkpointPath: path,
      now: () => new Date(BASE_MS)
    });
    expect(result.checkpointAgeMs).toBeNull();
    expect(result.relativeAgeLabel).toBe('unknown age');
  });

  it('when no now callback is supplied, should use the system clock', () => {
    // given: a checkpoint created moments ago
    // when: buildResumeContext runs without a now option
    // then: the age is a non-negative number and the label is a relative bucket
    const path = writeCheckpointFile(snapshot({ createdAt: new Date().toISOString() }));
    const result = buildResumeContext({ checkpointPath: path });
    expect(typeof result.checkpointAgeMs).toBe('number');
    expect(result.checkpointAgeMs).toBeGreaterThanOrEqual(0);
    expect(result.relativeAgeLabel).toMatch(/^\d+(s|m|h|d|mo) ago$/);
  });
});

describe('render — markdown sections, paths and git status', () => {
  it('when every optional section is empty, should render placeholder lines and omit git status', () => {
    // given: a snapshot with empty lists, whitespace plan and whitespace git status
    // when: buildResumeContext runs
    // then: each list section shows (none), the plan shows (none) and no git heading appears
    const path = writeCheckpointFile(snapshot({ currentPlan: '    ', gitStatus: '   \n  ' }));
    const result = buildResumeContext({ checkpointPath: path, now: atMs(BASE_MS) });
    for (const title of [
      'Open questions',
      'Recent decisions',
      'Recent artifact paths',
      'Todo state',
      'Active skills'
    ]) {
      expect(result.markdown).toContain(`### ${title}\n\n_(none)_`);
    }
    expect(result.markdown).toContain('### Current plan\n\n_(none)_');
    expect(result.markdown).not.toContain('### Git status');
    expect(result.markdown).toContain('## Resume context (from checkpoint)');
  });

  it('when every optional section is populated, should render bullet lists, the plan and trimmed git status', () => {
    // given: a snapshot with every section and git status filled
    // when: buildResumeContext runs
    // then: all items, the plan and the fenced trimmed git status appear
    const path = writeCheckpointFile(
      snapshot({
        sessionId: 'sid-full',
        lastActivity: '2026-12-23T11:00:00.000Z',
        currentPlan: 'Ship the branch coverage wave',
        openQuestions: ['q1', 'q2'],
        recentDecisions: ['d1'],
        recentArtifactPaths: ['src/a.ts'],
        gitStatus: '  M src/a.ts\n?? new.ts  \n',
        skillsActive: ['peaks-code'],
        todoState: ['todo-a'],
        reason: 'user-pause'
      })
    );
    const result = buildResumeContext({ checkpointPath: path, now: atMs(BASE_MS) });
    expect(result.markdown).toContain('- Session id: `sid-full`');
    expect(result.markdown).toContain('- Reason: `user-pause`');
    expect(result.markdown).toContain('### Current plan\n\nShip the branch coverage wave');
    expect(result.markdown).toContain('### Open questions\n\n- q1\n- q2');
    expect(result.markdown).toContain('### Recent decisions\n\n- d1');
    expect(result.markdown).toContain('### Recent artifact paths\n\n- src/a.ts');
    expect(result.markdown).toContain('### Todo state\n\n- todo-a');
    expect(result.markdown).toContain('### Active skills\n\n- peaks-code');
    expect(result.markdown).toContain('### Git status\n\n```\nM src/a.ts\n?? new.ts\n```');
  });

  it('when the checkpoint path is rendered, should expose POSIX sourcePath and basename metadata', () => {
    // given: a checkpoint file under a temp root
    // when: buildResumeContext runs
    // then: sourcePath uses forward slashes and the snapshot and checkpoint path are returned
    const path = writeCheckpointFile(snapshot());
    const result = buildResumeContext({ checkpointPath: path, now: atMs(BASE_MS) });
    expect(result.sourcePath).toBe(path.replace(/\\/g, '/'));
    expect(result.sourcePath).not.toContain('\\');
    expect(result.markdown).toContain(`- Source: \`${result.sourcePath}\``);
    expect(result.markdown).toContain(`- Checkpoint basename: \`${basename(path)}\``);
    expect(result.snapshot.sessionId).toBe('2026-12-23-session-abc123');
  });
});
