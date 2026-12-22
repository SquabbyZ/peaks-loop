// tests/unit/services/code/emit-handoff-branches.test.ts
//
// Branch coverage for the emit-handoff verdict tree beyond the main suite:
// malformed job-shape records, unreadable and malformed job ledgers, skipped
// slices, every malformed memory-index shape, backslash source artifacts,
// and a reasoned override over an unreadable index.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — the CLI owns the stderr/envelope rendering; this service returns verdicts.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  evaluateEmitHandoff,
  JOB_COMPLETED_NO_SEDIMENT,
  JOB_NOT_INITIALIZED,
  JOB_REMAINING_BLOCKED
} from '../../../../src/services/code/emit-handoff.js';
import { writeJobShapeDecision } from '../../../../src/services/code/job-shape-decision.js';

declareDimensions(
  'tests/unit/services/code/emit-handoff-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'the CLI command renders stderr and exit codes; this service returns verdict records'
    }
  ]
);

const SESSION_ID = '2026-12-23-session-handoff';
const JOB_ID = 'handoff-branches-job';
const OTHER_JOB_ID = 'handoff-other-job';
const FIXED_NOW = new Date('2026-12-23T10:00:00.000Z');
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-handoff-branches-'));
  roots.push(root);
  return root;
}

function sessionDir(root: string): string {
  return join(root, '.peaks', '_runtime', SESSION_ID);
}

function writeDecision(root: string, isJob: boolean, suggestedJobId = JOB_ID): void {
  writeJobShapeDecision(
    root,
    SESSION_ID,
    {
      isJob,
      rationale: 'emit-handoff branch test rationale',
      suggestedJobId,
      suggestedStrategy: 'single',
      confidence: 'high',
      prompt: 'emit-handoff branch test prompt'
    },
    { now: () => FIXED_NOW, force: true }
  );
}

function ledgerDir(root: string, jobId = JOB_ID): string {
  return join(sessionDir(root), 'job', jobId);
}

function writeRawLedger(root: string, body: string, jobId = JOB_ID): void {
  const dir = ledgerDir(root, jobId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), body, 'utf8');
}

function writeLedger(
  root: string,
  statuses: readonly (string | undefined)[],
  jobId = JOB_ID
): void {
  const slices = statuses.map((status) => (status === undefined ? { id: 'slice-x' } : { status }));
  writeRawLedger(root, JSON.stringify({ jobId, slices }), jobId);
}

function writeRawMemory(root: string, body: string): void {
  const dir = join(root, '.peaks', 'memory');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.json'), body, 'utf8');
}

describe('(behavior) job-shape and ledger refusal branches', () => {
  it('when the job-shape file is malformed JSON or schema-invalid, should treat it as undecided', () => {
    // given: one session with broken JSON and one with an invalid decision object
    // when: emit-handoff is evaluated for both
    // then: both degrade to a non-Job allow verdict
    const badJson = makeRoot();
    mkdirSync(sessionDir(badJson), { recursive: true });
    writeFileSync(join(sessionDir(badJson), 'job-shape.json'), '{broken', 'utf8');

    const badSchema = makeRoot();
    mkdirSync(sessionDir(badSchema), { recursive: true });
    writeFileSync(
      join(sessionDir(badSchema), 'job-shape.json'),
      JSON.stringify({ sessionId: SESSION_ID, schemaVersion: 1, decision: { isJob: 'yes' } }),
      'utf8'
    );

    const first = evaluateEmitHandoff({ projectRoot: badJson, sessionId: SESSION_ID });
    const second = evaluateEmitHandoff({ projectRoot: badSchema, sessionId: SESSION_ID });

    expect(first).toEqual({ kind: 'allow-not-job' });
    expect(second).toEqual({ kind: 'allow-not-job' });
  });

  it('when an explicit jobId is supplied, should read the ledger under that id', () => {
    // given: a decision suggesting one job id and a ledger written under another
    // when: the handoff is evaluated with the explicit jobId
    // then: the explicit ledger is read and its one remaining slice blocks
    const root = makeRoot();
    writeDecision(root, true, JOB_ID);
    writeLedger(root, ['pending', 'done'], OTHER_JOB_ID);

    const verdict = evaluateEmitHandoff({
      projectRoot: root,
      sessionId: SESSION_ID,
      jobId: OTHER_JOB_ID
    });

    expect(verdict).toEqual({
      kind: 'block-remaining',
      code: JOB_REMAINING_BLOCKED,
      jobId: OTHER_JOB_ID,
      remaining: 1
    });
  });

  it('when the ledger is unreadable, malformed JSON or lacks a slices array, should refuse as uninitialized', () => {
    // given: three roots with a directory, broken JSON and an object without slices
    // when: emit-handoff is evaluated for each
    // then: an unusable ledger is refused as not initialized
    const asDir = makeRoot();
    writeDecision(asDir, true);
    mkdirSync(join(ledgerDir(asDir), 'state.json'), { recursive: true });

    const badJson = makeRoot();
    writeDecision(badJson, true);
    writeRawLedger(badJson, '{not json');

    const noSlices = makeRoot();
    writeDecision(noSlices, true);
    writeRawLedger(noSlices, JSON.stringify({ jobId: JOB_ID }));

    for (const root of [asDir, badJson, noSlices]) {
      const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

      expect(verdict).toMatchObject({
        kind: 'block-not-initialized',
        code: JOB_NOT_INITIALIZED,
        jobId: JOB_ID
      });
    }
  });

  it('when every slice is done or skipped, should count zero remaining and reach sediment', () => {
    // given: a completed ledger with done and skipped entries plus an empty memory index
    // when: the handoff is evaluated
    // then: no slices remain and the empty store reads as none
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done', 'skipped']);
    writeRawMemory(root, JSON.stringify({ hot: {}, warm: {} }));

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toEqual({
      kind: 'block-no-sediment',
      code: JOB_COMPLETED_NO_SEDIMENT,
      jobId: JOB_ID,
      sedimentState: 'none'
    });
  });

  it('when a slice entry has no status, should count it as remaining', () => {
    // given: a ledger with a done slice and one slice lacking a status
    // when: the handoff is evaluated
    // then: the status-less slice counts as remaining
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done', undefined]);

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toEqual({
      kind: 'block-remaining',
      code: JOB_REMAINING_BLOCKED,
      jobId: JOB_ID,
      remaining: 1
    });
  });
});

describe('(behavior) memory-index shape branches', () => {
  it('when the memory index file is a directory, should fail soft to unknown sediment', () => {
    // given: a directory occupying the canonical index path
    // when: the handoff is evaluated
    // then: an unreadable index refuses with unknown sediment state
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done']);
    mkdirSync(join(root, '.peaks', 'memory', 'index.json'), { recursive: true });

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toMatchObject({ kind: 'block-no-sediment', sedimentState: 'unknown' });
  });

  it('when the index has malformed buckets or non-record entries, should refuse as unknown', () => {
    // given: JSON values that deviate from the hot/warm list-of-records shape
    // when: each body is served as the memory index
    // then: every shape deviation reads as cannot tell
    const bodies = [
      'null',
      JSON.stringify({ hot: { rule: [] } }),
      JSON.stringify({ hot: { rule: 'not-a-list' }, warm: {} }),
      JSON.stringify({ hot: { rule: [null] }, warm: {} })
    ];

    for (const body of bodies) {
      const root = makeRoot();
      writeDecision(root, true);
      writeLedger(root, ['done']);
      writeRawMemory(root, body);

      const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

      expect(verdict).toMatchObject({
        kind: 'block-no-sediment',
        code: JOB_COMPLETED_NO_SEDIMENT,
        sedimentState: 'unknown'
      });
    }
  });

  it('when an entry has a non-string sourceArtifact, should ignore it and report none', () => {
    // given: an index entry whose sourceArtifact is a number
    // when: the handoff is evaluated
    // then: the entry is not this session's sediment, so the state is none
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done']);
    writeRawMemory(root, JSON.stringify({ hot: { rule: [{ sourceArtifact: 123 }] }, warm: {} }));

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toMatchObject({ kind: 'block-no-sediment', sedimentState: 'none' });
  });

  it('when a sourceArtifact uses backslashes, should normalise and detect this session', () => {
    // given: a Windows-style sourceArtifact under this session's runtime dir
    // when: the handoff is evaluated
    // then: backslash normalisation identifies the session's sediment
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done']);
    writeRawMemory(
      root,
      JSON.stringify({
        hot: {},
        warm: {
          lesson: [{ sourceArtifact: `.peaks\\_runtime\\${SESSION_ID}\\txt\\handoff.md` }]
        }
      })
    );

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toEqual({ kind: 'allow-done', remaining: 0 });
  });

  it('when the index is unreadable but a reason is approved, should allow with unknown state', () => {
    // given: a malformed memory index and a non-blank no-sediment reason
    // when: the handoff is evaluated with the override reason
    // then: the reason is trimmed and the unknown state is recorded
    const root = makeRoot();
    writeDecision(root, true);
    writeLedger(root, ['done']);
    writeRawMemory(root, '[]');

    const verdict = evaluateEmitHandoff({
      projectRoot: root,
      sessionId: SESSION_ID,
      forceNoSedimentReason: '  accepted by the user  '
    });

    expect(verdict).toEqual({
      kind: 'allow-forced-no-sediment',
      remaining: 0,
      reason: 'accepted by the user',
      sedimentState: 'unknown'
    });
  });
});

describe('(render) verdict record fields', () => {
  it('when a non-job decision exists, should expose only allow-not-job', () => {
    // given: a recorded decision with isJob false
    // when: the handoff is evaluated
    // then: the allow-not-job verdict carries no extra fields
    const root = makeRoot();
    writeDecision(root, false);

    const verdict = evaluateEmitHandoff({ projectRoot: root, sessionId: SESSION_ID });

    expect(verdict).toEqual({ kind: 'allow-not-job' });
    expect(Object.keys(verdict)).toEqual(['kind']);
  });
});
