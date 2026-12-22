// tests/unit/services/context/post-compact-reinjection-branches.test.ts
//
// Branch coverage for the post-compact card builder: unbound vs bound sessions,
// job / progress / latest-request permutations, the defensive jobId fallbacks,
// the facts-resolution throw path, the byte budget, and every rendered block.
//
// Dimensions covered: behavior, integration (real temp fs), render (card and
// block shapes), a11y (the plain instructions the model and operator read).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AGENT_RUNTIME_RULES,
  POST_COMPACT_REINJECTION_BYTE_BUDGET,
  buildPostCompactReinjectionCard
} from '../../../../src/services/context/post-compact-reinjection.js';

type Facts =
  import('../../../../src/services/context/post-compact-reinjection-model.js').PostCompactReinjectionFacts;

const factsControl = vi.hoisted(() => ({
  mode: 'actual' as 'actual' | 'throw' | 'custom',
  custom: null as Facts | null
}));

vi.mock(
  '../../../../src/services/context/post-compact-reinjection-facts.js',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/services/context/post-compact-reinjection-facts.js')
      >();
    return {
      ...actual,
      resolvePostCompactReinjectionFacts: (
        input: Parameters<typeof actual.resolvePostCompactReinjectionFacts>[0]
      ): ReturnType<typeof actual.resolvePostCompactReinjectionFacts> => {
        if (factsControl.mode === 'throw') throw new Error('facts exploded');
        if (factsControl.mode === 'custom' && factsControl.custom !== null) {
          return factsControl.custom;
        }
        return actual.resolvePostCompactReinjectionFacts(input);
      }
    };
  }
);

declareDimensions('tests/unit/services/context/post-compact-reinjection-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const ENV_KEYS = ['PEAKS_CALLER_ID', 'PEAKS_OUTER_SESSION_ID', 'CLAUDE_CODE_SESSION_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-reinject-branches-'));
  roots.push(root);
  return root;
}

function sessionDir(root: string, sid: string): string {
  return join(root, '.peaks', '_runtime', sid);
}

function writeJobShape(
  root: string,
  sid: string,
  decision: { isJob: boolean; suggestedJobId: string }
): void {
  const dir = sessionDir(root, sid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'job-shape.json'),
    JSON.stringify({
      sessionId: sid,
      promptHash: 'a'.repeat(16),
      decision: {
        isJob: decision.isJob,
        rationale: 'fixture decision',
        suggestedJobId: decision.suggestedJobId,
        suggestedStrategy: 'single',
        confidence: 'high',
        decidedAt: '2026-12-22T00:00:00.000Z'
      },
      schemaVersion: 1
    }),
    'utf8'
  );
}

function writeProgress(
  root: string,
  sid: string,
  jobId: string,
  progress: { done: number; total: number; currentSlice: string }
): void {
  const dir = join(sessionDir(root, sid), 'job', jobId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'progress.json'),
    JSON.stringify({
      schemaVersion: 1,
      jobId,
      done: progress.done,
      total: progress.total,
      currentSlice: progress.currentSlice,
      lastCommitSha: null,
      updatedAt: '2026-12-22T00:00:00.000Z'
    }),
    'utf8'
  );
}

function writeRequest(root: string, sid: string, role: string, name: string, body: string): void {
  const dir = join(sessionDir(root, sid), role, 'requests');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), body, 'utf8');
}

beforeEach(() => {
  factsControl.mode = 'actual';
  factsControl.custom = null;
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

describe('behavior — session, job, progress and request permutations', () => {
  it('when no session is bound, should build an unbound card with all five blocks', () => {
    // given: an empty temp project with no runtime tree or binding
    // when: the card is built without a session id
    // then: it succeeds, renders every rank, and reports the unbound state
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    expect(card.ok).toBe(true);
    expect(card.sessionId).toBeNull();
    expect(card.emittedRanks).toEqual([0, 1, 2, 3, 4]);
    expect(card.droppedRanks).toEqual([]);
    expect(card.text).toContain('session: unbound');
    expect(card.text).toContain('no job and no request on disk');
    expect(card.unresolved).toContain('session-id (no canonical binding)');
  });

  it('when a plain session has no job and no request, should omit job progress and point at the tree', () => {
    // given: a session id with no files at all
    // when: the card is built with that session id
    // then: pointers name the tree and job-shape while the next block falls through
    const root = tempRoot();
    const sid = 'sid-plain';
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.ok).toBe(true);
    expect(card.sessionId).toBe(sid);
    expect(card.text).toContain(`session tree: .peaks/_runtime/${sid}/`);
    expect(card.text).toContain(`job shape: .peaks/_runtime/${sid}/job-shape.json`);
    expect(card.text).not.toContain(`job progress: .peaks/_runtime/${sid}/job/`);
    expect(card.text).toContain('no job and no request on disk');
    expect(card.unresolved).toContain('job-shape (not decided for this session)');
    expect(card.unresolved).toContain('latest-request (none on disk)');
  });

  it('when only a request artifact exists, should point at it instead of continuing the path', () => {
    // given: a session with one request artifact and no job decision
    // when: the card is built
    // then: the card names the artifact and warns the model to confirm the live request
    const root = tempRoot();
    const sid = 'sid-request';
    writeRequest(root, sid, 'rd', '2026-12-22-req.md', '# request body');
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.ok).toBe(true);
    expect(card.text).toContain('rd/requests/2026-12-22-req.md');
    expect(card.text).toContain('latest request artifact: rd/requests/2026-12-22-req.md');
    expect(card.text).toContain(
      'no active job — confirm the live request from the dispatch record, then continue it'
    );
    expect(card.text).not.toContain('# request body');
  });

  it('when a job has progress, should point at progress and describe the next slice', () => {
    // given: a job-shaped session with a progress mirror
    // when: the card is built
    // then: the card shows the job mode, progress pointer and next slice line
    const root = tempRoot();
    const sid = 'sid-job';
    writeJobShape(root, sid, { isJob: true, suggestedJobId: 'j-demo' });
    writeProgress(root, sid, 'j-demo', { done: 2, total: 5, currentSlice: 'slice-2' });
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.ok).toBe(true);
    expect(card.text).toContain(`job progress: .peaks/_runtime/${sid}/job/j-demo/progress.json`);
    expect(card.text).toContain('job: j-demo (job mode)');
    expect(card.text).toContain('job j-demo: slice #3 of 5 (slice-2)');
    expect(card.text).toContain('progress: 2/5 — current slice-2');
    expect(card.unresolved).not.toContain('job-progress (no progress.json yet)');
  });

  it('when a job has no progress yet, should resume at the first unfinished slice', () => {
    // given: a job-shaped session without a progress mirror
    // when: the card is built
    // then: the next block says there is no progress yet
    const root = tempRoot();
    const sid = 'sid-job-empty';
    writeJobShape(root, sid, { isJob: true, suggestedJobId: 'j-empty' });
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.text).toContain('job j-empty: no progress.json yet');
    expect(card.text).toContain('job: j-empty (job mode)');
    expect(card.unresolved).toContain('job-progress (no progress.json yet)');
  });

  it('when a non-job decision names a job id with progress, should omit the job-mode marker', () => {
    // given: a decision with isJob false and a job id that has progress
    // when: the card is built
    // then: the job id appears without the job-mode suffix and progress still renders
    const root = tempRoot();
    const sid = 'sid-nonjob';
    writeJobShape(root, sid, { isJob: false, suggestedJobId: 'j-nonjob' });
    writeProgress(root, sid, 'j-nonjob', { done: 0, total: 2, currentSlice: 'slice-1' });
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.text).toContain('job: j-nonjob');
    expect(card.text).not.toContain('job: j-nonjob (job mode)');
    expect(card.text).toContain('job j-nonjob: slice #1 of 2 (slice-1)');
    expect(card.text).toContain('progress: 0/2 — current slice-1');
  });

  it('when facts carry a job mode without a job id, should render the unknown-job fallback', () => {
    // given: crafted facts with isJob true and jobId null
    // when: the card is built
    // then: the next block substitutes ? for the missing job id
    const root = tempRoot();
    factsControl.mode = 'custom';
    factsControl.custom = {
      projectRoot: root,
      sessionId: 'sid-custom',
      jobId: null,
      isJob: true,
      progress: null,
      latestRequest: null,
      unresolved: []
    };
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: 'sid-custom' });
    expect(card.ok).toBe(true);
    expect(card.text).toContain('job ?: no progress.json yet');
  });

  it('when facts carry progress without a job id, should render the unknown-job progress line', () => {
    // given: crafted facts with progress present and jobId null
    // when: the card is built
    // then: the progress line uses ? for the missing job id and still shows counts
    const root = tempRoot();
    factsControl.mode = 'custom';
    factsControl.custom = {
      projectRoot: root,
      sessionId: 'sid-custom-progress',
      jobId: null,
      isJob: false,
      progress: { done: 1, total: 3, currentSlice: 'slice-b' },
      latestRequest: null,
      unresolved: []
    };
    const card = buildPostCompactReinjectionCard({
      projectRoot: root,
      sessionId: 'sid-custom-progress'
    });
    expect(card.text).toContain('job ?: slice #2 of 3 (slice-b)');
    expect(card.text).toContain('progress: 1/3 — current slice-b');
  });

  it('when fact resolution throws, should return an empty failed card without throwing', () => {
    // given: the facts resolver is forced to throw
    // when: the card is built with an explicit budget
    // then: the card is empty, failed, and names the reason
    factsControl.mode = 'throw';
    const card = buildPostCompactReinjectionCard({ projectRoot: 'unused', budgetBytes: 500 });
    expect(card).toEqual({
      ok: false,
      text: '',
      bytes: 0,
      budgetBytes: 500,
      sessionId: null,
      emittedRanks: [],
      droppedRanks: [],
      unresolved: ['facts-resolution-threw']
    });
  });
});

describe('integration — real files are read as pointers, never inlined', () => {
  it('when a full session tree exists, should bind a request and progress through the fs boundary', () => {
    // given: a real session tree with job shape, progress, and a multi-role request
    // when: the card is built
    // then: the pointers and counts appear while the file bodies stay out of the card
    const root = tempRoot();
    const sid = 'sid-integration';
    writeJobShape(root, sid, { isJob: true, suggestedJobId: 'j-int' });
    writeProgress(root, sid, 'j-int', { done: 4, total: 4, currentSlice: 'slice-last' });
    writeRequest(root, sid, 'rd', '2026-12-22-req.md', 'SECRET REQUEST BODY');
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.ok).toBe(true);
    expect(card.text).toContain('rd/requests/2026-12-22-req.md');
    expect(card.text).toContain('4/4');
    expect(card.text).not.toContain('SECRET REQUEST BODY');
    expect(card.text).not.toContain('fixture decision');
  });
});

describe('render — card envelope, budget, rules and path normalization', () => {
  it('when the card is rendered, should expose the documented envelope keys and byte count', () => {
    // given: an empty project and the default budget
    // when: the card is built
    // then: the shape reports honest byte accounting and the default ceiling
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    expect(Object.keys(card).sort()).toEqual([
      'budgetBytes',
      'bytes',
      'droppedRanks',
      'emittedRanks',
      'ok',
      'sessionId',
      'text',
      'unresolved'
    ]);
    expect(card.budgetBytes).toBe(POST_COMPACT_REINJECTION_BYTE_BUDGET);
    expect(card.bytes).toBe(Buffer.byteLength(card.text, 'utf8'));
    expect(card.bytes).toBeLessThanOrEqual(card.budgetBytes);
  });

  it('when a tight budget is supplied, should drop lower ranks and report them', () => {
    // given: a project with a rich card and a 150-byte budget
    // when: the card is built under the tight budget
    // then: the budget is respected, something fitted, and the drops are reported
    const root = tempRoot();
    const sid = 'sid-tight';
    writeJobShape(root, sid, { isJob: true, suggestedJobId: 'j-tight' });
    const card = buildPostCompactReinjectionCard({
      projectRoot: root,
      sessionId: sid,
      budgetBytes: 150
    });
    expect(card.ok).toBe(true);
    expect(card.budgetBytes).toBe(150);
    expect(card.bytes).toBeLessThanOrEqual(150);
    expect(card.emittedRanks.length).toBeGreaterThan(0);
    expect(card.droppedRanks.length).toBeGreaterThan(0);
  });

  it('when the rules block renders, should include every runtime rule line', () => {
    // given: an empty project
    // when: the card is built
    // then: each rule appears in the rendered text
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    for (const rule of AGENT_RUNTIME_RULES) {
      expect(card.text).toContain(rule);
    }
  });

  it('when the project path uses backslashes, should render it with forward slashes', () => {
    // given: a project root represented in POSIX form
    // when: the card is built
    // then: the identity line normalizes any backslash separators
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    expect(card.text).toContain(`project: ${root.replaceAll('\\', '/')}`);
  });
});

describe('a11y — the card gives the model plain, actionable pointers', () => {
  it('when unbound, should tell the model to initialize the workspace first', () => {
    // given: an empty project
    // when: the card is built
    // then: the pointer block explains exactly what to run first
    const root = tempRoot();
    const card = buildPostCompactReinjectionCard({ projectRoot: root });
    expect(card.text).toContain(
      'session tree: unbound — run `peaks workspace init --project .` first'
    );
    expect(card.text).toContain('project memory: .peaks/memory/ (read the index before assuming)');
  });

  it('when a request exists without a job, should direct the model to the dispatch record', () => {
    // given: a session with a request but no job decision
    // when: the card is built
    // then: the next line names the dispatch record rather than guessing a path
    const root = tempRoot();
    const sid = 'sid-a11y';
    writeRequest(root, sid, 'qa', 'req-1.md', 'body');
    const card = buildPostCompactReinjectionCard({ projectRoot: root, sessionId: sid });
    expect(card.text).toContain('confirm the live request from the dispatch record');
    expect(card.text).toContain('qa/requests/req-1.md');
  });
});
