// tests/unit/cli/commands/retrospective-show-command.test.ts
//
// `peaks retrospective show <id>`: compact and pretty body synthesis from
// artifacts, missing-artifact warnings, the three failure suggestion families
// (index missing / id not found / artifact missing), generic failure handling
// and the registered Commander options.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  override: null as null | (() => unknown)
}));

vi.mock('../../../../src/services/retrospective/retrospective-show.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/retrospective/retrospective-show.js')
    >();
  return {
    ...actual,
    showRetrospective: (
      options: Parameters<typeof actual.showRetrospective>[0]
    ): ReturnType<typeof actual.showRetrospective> => {
      if (control.override !== null) {
        return control.override() as ReturnType<typeof actual.showRetrospective>;
      }
      return actual.showRetrospective(options);
    }
  };
});

import {
  registerRetrospectiveShowCommand,
  runRetrospectiveShowAction
} from '../../../../src/cli/commands/retrospective-show-command.js';
import type { RetrospectiveEntry } from '../../../../src/services/retrospective/retrospective-index.js';

declareDimensions('tests/unit/cli/commands/retrospective-show-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

const ws = withTmpWorkspacePerTest('peaks-retro-show-');
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.override = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.override = null;
});

function entry(overrides: Partial<RetrospectiveEntry>): RetrospectiveEntry {
  return {
    id: 'retro-1',
    sessionId: 'sess-1',
    type: 'feature',
    title: 'Terminal discovery',
    summary: 'Added cross-terminal discovery.',
    outcome: 'shipped',
    keyDecisions: ['decide one'],
    lessonsLearned: 2,
    artifactPaths: ['notes/a.md'],
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

function writeIndex(entries: RetrospectiveEntry[]): string {
  const root = ws().path;
  const dir = join(root, '.peaks', 'retrospective');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({ version: 1, updatedAt: '2026-12-20T00:00:00.000Z', entries }),
    'utf8'
  );
  return root;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function runShow(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerRetrospectiveShowCommand(program, io);
  await program.parseAsync(['show', ...args], { from: 'user' });
  return captured;
}

describe('(render) show success envelopes through the service', () => {
  it('when a compact show has a present artifact, should synthesize the compact body', () => {
    // given: an indexed entry with a sliceId whose artifact exists on disk
    // when: retrospective.show runs with --json
    // then: the envelope carries the entry fields and the compact body
    const root = writeIndex([entry({ sliceId: 'slice-1' })]);
    mkdirSync(join(root, 'notes'), { recursive: true });
    writeFileSync(join(root, 'notes', 'a.md'), '# Artifact A\n\nhello concise\n', 'utf8');
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('retrospective.show');
    expect(envelope.warnings).toEqual([]);
    expect(envelope.data).toMatchObject({
      id: 'retro-1',
      sessionId: 'sess-1',
      sliceId: 'slice-1',
      type: 'feature',
      title: 'Terminal discovery',
      summary: 'Added cross-terminal discovery.',
      outcome: 'shipped',
      keyDecisions: ['decide one'],
      lessonsLearned: 2,
      artifactPaths: ['notes/a.md'],
      updatedAt: '2026-12-20T10:00:00.000Z',
      format: 'compact'
    });
    const body = String(envelope.data['body']);
    expect(body).toContain('# Terminal discovery');
    expect(body).toContain('## notes/a.md');
    expect(body).toContain('hello concise');
  });

  it('when an entry has no sliceId and no artifacts, should pretty-print with a summary warning', () => {
    // given: an entry without sliceId and an empty artifactPaths list
    // when: show runs with --pretty and --json
    // then: sliceId is null, the body is the summary-only fallback and a warning explains why
    const root = writeIndex([
      entry({
        artifactPaths: [],
        keyDecisions: [],
        summary: ''
      })
    ]);
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, pretty: true, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['sliceId']).toBeNull();
    expect(envelope.data['format']).toBe('pretty');
    expect(envelope.warnings).toEqual([
      'entry has no artifactPaths; body is the index summary only'
    ]);
    expect(String(envelope.data['body'])).toContain('# Terminal discovery');
    expect(String(envelope.data['body'])).not.toContain('_No artifacts available');
  });

  it('when a referenced artifact is missing on disk, should keep the success envelope and warn', async () => {
    // given: a pretty show whose artifactPaths names a file that does not exist
    // when: show runs through the registered `show` command
    // then: the envelope is ok, the warning names the missing path, and the body is the fallback
    const root = writeIndex([entry({ artifactPaths: ['missing.md'] })]);
    const captured = await runShow(['retro-1', '--project', root, '--pretty', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['format']).toBe('pretty');
    expect(envelope.warnings).toEqual(['artifact missing on disk: missing.md']);
    expect(String(envelope.data['body'])).toContain('_No artifacts available');
  });
});

describe('(behavior) show failures through the real service', () => {
  it('when the index is missing, should report INDEX_MISSING with its build suggestion', () => {
    // given: a project root with no retrospective index
    // when: show runs with JSON output
    // then: the failure names INDEX_MISSING, sets exit 1 and suggests building the index
    const root = ws().path;
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INDEX_MISSING');
    expect(envelope.nextActions).toEqual([
      'Build a retrospective index.json in .peaks/retrospective/'
    ]);
    expect(envelope.data).toEqual({ id: 'retro-1', projectRoot: root });
    expect('missingArtifacts' in envelope.data).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it('when the id is not in the index, should report NOT_FOUND with the index suggestion', () => {
    // given: an index that does not contain the requested id
    // when: show runs in human (non-JSON) mode
    // then: stderr names the code and suggestion while stdout stays empty
    const root = writeIndex([entry({ id: 'other' })]);
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root });

    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('NOT_FOUND: retrospective entry not found: retro-1');
    expect(captured.stderrText()).toContain(
      '- Run `peaks retrospective index --json` to see available ids'
    );
    expect(process.exitCode).toBe(1);
  });

  it('when the id is blank, should report INVALID_REQUEST with no suggestions', () => {
    // given: an existing index and a whitespace-only id
    // when: show runs with JSON output
    // then: no suggestion family matches and the data carries no missingArtifacts
    const root = writeIndex([entry({})]);
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, '   ', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_REQUEST');
    expect(envelope.nextActions).toEqual([]);
    expect(envelope.data).toEqual({ id: '   ', projectRoot: root });
    expect(process.exitCode).toBe(1);
  });

  it('when --project is omitted, should resolve the project root from cwd', async () => {
    // given: a retrospective index in the current working directory
    // when: show runs through Commander without --project
    // then: the entry is found in the cwd project
    const root = writeIndex([entry({})]);
    expect(root).toBe(ws().path);
    const captured = await runShow(['retro-1', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data['id']).toBe('retro-1');
    expect(process.exitCode).toBe(0);
  });
});

describe('(a11y) synthetic failure envelopes and caught errors', () => {
  it('when the service reports ARTIFACT_MISSING, should suggest restoring the artifact', () => {
    // given: the service returning ARTIFACT_MISSING with a missingArtifacts list
    // when: show runs
    // then: the suggestion names the restore step and the data carries the missing paths
    const root = ws().path;
    control.override = () => ({
      ok: false,
      code: 'ARTIFACT_MISSING',
      message: 'artifact gone',
      projectRoot: root,
      missingArtifacts: ['notes/a.md']
    });
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('ARTIFACT_MISSING');
    expect(envelope.nextActions).toEqual([
      'Restore the missing artifact at the path listed under missingArtifacts'
    ]);
    expect(envelope.data).toMatchObject({ missingArtifacts: ['notes/a.md'] });
    expect(process.exitCode).toBe(1);
  });

  it('when a non-artifact failure also carries missingArtifacts, should add both suggestions', () => {
    // given: the service returning NOT_FOUND together with a missingArtifacts list
    // when: show runs
    // then: both the index suggestion and the restore suggestion are emitted
    const root = ws().path;
    control.override = () => ({
      ok: false,
      code: 'NOT_FOUND',
      message: 'not there',
      projectRoot: root,
      missingArtifacts: ['b.md']
    });
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.nextActions).toEqual([
      'Run `peaks retrospective index --json` to see available ids',
      'Restore the missing artifact at the path listed under missingArtifacts'
    ]);
    expect(envelope.data).toMatchObject({ missingArtifacts: ['b.md'] });
  });

  it('when the show service throws, should report RETROSPECTIVE_SHOW_FAILED and exit 1', () => {
    // given: the show service throwing a plain Error
    // when: show runs with JSON output
    // then: the catch envelope names the failure and its next action
    const root = ws().path;
    control.override = () => {
      throw new Error('show exploded');
    };
    const { io, captured } = makeCapturedIo();

    runRetrospectiveShowAction(io, 'retro-1', { project: root, json: true });

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('RETROSPECTIVE_SHOW_FAILED');
    expect(envelope.message).toBe('show exploded');
    expect(envelope.nextActions).toEqual(['Check the project path and id']);
    expect(envelope.data).toEqual({ id: 'retro-1', projectRoot: root });
    expect(process.exitCode).toBe(1);
  });
});
