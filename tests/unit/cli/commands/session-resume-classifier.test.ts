// tests/unit/cli/commands/session-resume-classifier.test.ts
//
// `peaks session resume --session-id <sid> --json` used to refuse with
// `NO_CHECKPOINTS` whenever the session had zero checkpoints, so a consumer
// (peaks-resume) had no classification and fell back to a test fixture. The
// workspace already owns the canonical classifier: `classifyResume` reads the
// artifact tree and is checkpoint-independent.
//
// The command now returns that classification with `source: "classifier"` on
// the no-checkpoint path, keeps the checkpoint-shaped payload (now labelled
// `source: "checkpoints"`) when a checkpoint exists, and turns a classifier
// throw into the named `CLASSIFIER_FAILED` error instead of a silent null.
//
// Dimensions:
//   - integration: a real on-disk session tree read by the real classifier
//   - behavior:    the branch taken (checkpoint vs classifier vs failure)
//   - render:      the `--json` envelope shape on each branch
//   - a11y:        the exit code and the human-readable classifier line

import { Command } from 'commander';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest, type TmpWorkspace } from '../../_setup/tmp-workspace.js';
import { registerSessionResumeCommand } from '~/src/cli/commands/session-resume-command';
import { parseCliEnvelopeWith } from '~/src/cli/cli-envelope';

declareDimensions('tests/unit/cli/commands/session-resume-classifier.test.ts', [
  'integration',
  'behavior',
  'render',
  'a11y'
]);

const getWs = withTmpWorkspacePerTest('peaks-session-resume-');
const SESSION_ID = '2026-12-04-session-resume-cls';
const RID = '2026-12-04-session-resume-classifier';

const CLASSIFIER_PAYLOAD = z.object({
  source: z.literal('classifier'),
  classification: z.object({
    kind: z.string(),
    point: z.string().nullable(),
    state: z.string().nullable(),
    missingArtifacts: z.array(z.string()),
    warnings: z.array(z.string()),
    abandonedRequestCount: z.number(),
    usedLegacyPath: z.boolean()
  })
});

const CHECKPOINT_PAYLOAD = z.object({
  source: z.literal('checkpoints'),
  sourcePath: z.string(),
  relativeAgeLabel: z.string(),
  checkpointAgeMs: z.number().nullable(),
  markdown: z.string(),
  snapshot: z.object({ sessionId: z.string() })
});

const FAILURE_PAYLOAD = z.object({ ok: z.literal(false), error: z.string() });

/** `.peaks/_runtime/<sid>/` — the canonical session root both paths read. */
function sessionDir(ws: TmpWorkspace): string {
  return join(ws.path, '.peaks', '_runtime', SESSION_ID);
}

function writeSessionArtifact(ws: TmpWorkspace, relativePath: string, body: string): void {
  const absolute = join(sessionDir(ws), relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, body, 'utf8');
}

/**
 * A slice at the QA gate: the verdict is issued and its report exists, so the
 * only remaining artifact is `txt/handoff.md` — which is deliberately absent.
 */
function writeQaVerdictTree(ws: TmpWorkspace): void {
  writeSessionArtifact(
    ws,
    `qa/requests/${RID}.md`,
    ['# QA request', '', '## Status', '', '- state: verdict-issued', ''].join('\n')
  );
  writeSessionArtifact(
    ws,
    `qa/test-reports/${RID}.md`,
    '# Test execution report\n\n## Test execution\n\nall pass\n'
  );
}

/** One checkpoint JSON, the shape `peaks session checkpoint` writes. */
function writeCheckpoint(ws: TmpWorkspace): void {
  writeSessionArtifact(
    ws,
    'checkpoints/2026-12-04T00-00-00-000Z.json',
    JSON.stringify(
      {
        sessionId: SESSION_ID,
        lastActivity: '2026-12-04T00:00:00.000Z',
        currentPlan: 'finish the slice',
        openQuestions: [],
        recentDecisions: [],
        recentArtifactPaths: [],
        gitStatus: '',
        skillsActive: [],
        todoState: [],
        reason: 'periodic',
        createdAt: '2026-12-04T00:00:00.000Z'
      },
      null,
      2
    ) + '\n'
  );
}

/** `rd/requests` as a FILE makes `readdirSync` throw — a real classifier failure. */
function writeUnreadableRequests(ws: TmpWorkspace): void {
  const blocking = join(sessionDir(ws), 'rd', 'requests');
  mkdirSync(dirname(blocking), { recursive: true });
  writeFileSync(blocking, 'not a directory\n', 'utf8');
}

/**
 * The command writes straight to `process.stdout` / `process.stderr` (it has
 * no `io` seam), so both streams are captured for the assertion.
 */
async function runResume(
  argv: readonly string[]
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  });
  try {
    const program = new Command();
    registerSessionResumeCommand(program, makeCapturedIo().io);
    await program.parseAsync(['resume', ...argv], { from: 'user' });
    return { stdout: out.join(''), stderr: err.join('') };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe('(integration) the no-checkpoint path reads the artifact tree', () => {
  it('when the tree is at the QA gate with no handoff, should classify txt-handoff', async () => {
    // given: zero checkpoints and a verdict-issued QA tree without txt/handoff.md
    // when: resume resolves the session by id
    // then: the classifier names the missing handoff instead of refusing
    const ws = getWs();
    writeQaVerdictTree(ws);

    const { stdout } = await runResume([
      '--session-id',
      SESSION_ID,
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = parseCliEnvelopeWith(stdout.trim(), CLASSIFIER_PAYLOAD);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.source).toBe('classifier');
    expect(envelope.data.classification.kind).toBe('resume');
    expect(envelope.data.classification.point).toBe('txt-handoff');
    expect(envelope.data.classification.missingArtifacts).toContain('txt/handoff.md');
  });
});

describe('(behavior) the checkpoint path keeps its old behaviour', () => {
  it('when a checkpoint exists, should still return the checkpoint context', async () => {
    // given: a session with one checkpoint JSON on disk
    // when: resume resolves the latest checkpoint for the id
    // then: the checkpoint payload is returned and labelled as such
    const ws = getWs();
    writeCheckpoint(ws);

    const { stdout } = await runResume([
      '--session-id',
      SESSION_ID,
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = parseCliEnvelopeWith(stdout.trim(), CHECKPOINT_PAYLOAD);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.source).toBe('checkpoints');
    expect(envelope.data.snapshot.sessionId).toBe(SESSION_ID);
    expect(envelope.data.markdown).toContain('Resume context (from checkpoint)');
  });

  it('when the classifier throws, should return the named CLASSIFIER_FAILED error', async () => {
    // given: no checkpoints and an artifact tree whose requests dir cannot be read
    // when: resume falls back to the classifier
    // then: the failure is a named code, not a classification or a silent null
    const ws = getWs();
    writeUnreadableRequests(ws);

    const { stdout } = await runResume([
      '--session-id',
      SESSION_ID,
      '--project',
      ws.path,
      '--json'
    ]);

    const failure = FAILURE_PAYLOAD.parse(JSON.parse(stdout.trim()));
    expect(failure.ok).toBe(false);
    expect(failure.error.startsWith('CLASSIFIER_FAILED:')).toBe(true);
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) the JSON envelope names its source', () => {
  it('when no checkpoint exists, should carry every classification field under source classifier', async () => {
    // given: a bare session directory with no checkpoint and no artifacts
    // when: resume resolves the session by id
    // then: the full classifier result is carried, including the empty case
    const ws = getWs();
    mkdirSync(sessionDir(ws), { recursive: true });

    const { stdout } = await runResume([
      '--session-id',
      SESSION_ID,
      '--project',
      ws.path,
      '--json'
    ]);

    const envelope = parseCliEnvelopeWith(stdout.trim(), CLASSIFIER_PAYLOAD);
    expect(envelope.data.classification).toMatchObject({
      kind: 'fresh',
      point: null,
      state: null,
      missingArtifacts: [],
      usedLegacyPath: false
    });
  });
});

describe('(a11y) the human surface stays informative', () => {
  it('when no checkpoint exists, should print the classifier verdict and not fail', async () => {
    // given: a verdict-issued QA tree and no checkpoint
    // when: resume runs without --json
    // then: the verdict is human-readable and the exit code is a success
    const ws = getWs();
    writeQaVerdictTree(ws);

    const { stdout, stderr } = await runResume(['--session-id', SESSION_ID, '--project', ws.path]);

    expect(stdout).toContain('resume classification (classifier)');
    expect(stdout).toContain('kind=resume');
    expect(stdout).toContain('point=txt-handoff');
    expect(stderr).toBe('');
    expect(process.exitCode).toBeUndefined();
  });
});
