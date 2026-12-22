// tests/unit/cli/commands/comments-commands.test.ts
//
// `peaks comments audit` and `peaks comments prune` through the registered
// subcommands: kind filtering, limit capping, next-action rendering, dry-run
// and apply pruning, mixed-line-ending skips, invalid-kind refusals and the
// audit failure catch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/comments-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  auditThrows: null as Error | null
}));

vi.mock('../../../../src/services/comments/comment-audit.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/comments/comment-audit.js')>();
  return {
    ...actual,
    auditComments: (options: Parameters<typeof actual.auditComments>[0]) => {
      if (control.auditThrows !== null) throw control.auditThrows;
      return actual.auditComments(options);
    }
  };
});

import { registerCommentsCommands } from '../../../../src/cli/commands/comments-commands.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions: string[];
};

type SampleComment = {
  findings: Array<{ kind: string }>;
  files: Array<{ file: string }>;
  ledgerPath?: string;
  actions?: unknown[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

const SAMPLE_SOURCE = [
  '// Slice 2026-01-01-example added this',
  '// see `src/missing-file.ts` for details',
  'export const value = 1;'
].join('\n');

beforeEach(() => {
  ws = useTmpWorkspace('peaks-comments-cmd-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.auditThrows = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  cleanupTmpWorkspace();
});

function writeAt(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function seedSample(root: string, name = 'src/sample.ts'): string {
  writeAt(root, name, SAMPLE_SOURCE);
  return join(root, name);
}

async function runComments(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerCommentsCommands(program, io);
  await program.parseAsync(['comments', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.stdout.join('\n')) as Envelope;
}

describe('(behavior) audit reporting and filters', () => {
  it('when a project has both finding kinds, should report totals and remediation actions', async () => {
    // given: a temp project with one narrative line and one dead reference
    // when: comments audit runs with --json
    // then: both totals are 1 and the next actions include the fix hint
    seedSample(ws.path);

    const captured = await runComments(['audit', '--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('comments.audit');
    expect(envelope.data).toMatchObject({
      scannedFiles: 1,
      askedFiles: 1,
      deadReferences: 1,
      narrative: 1,
      commentLines: 2
    });
    expect((envelope.data as SampleComment).findings).toHaveLength(2);
    expect(envelope.nextActions).toContain(
      'dead-reference: 1 comment line(s) cite a path that resolves nowhere.'
    );
    expect(envelope.nextActions.some((line) => line.includes('Fix the citation'))).toBe(true);
    expect(envelope.nextActions.at(-1)).toContain('Worst files first');
    expect(process.exitCode).toBe(0);
  });

  it('when audit is narrowed to narrative, should report zero dead references', async () => {
    // given: a temp project with one dead reference and one narrative comment
    // when: comments audit runs with --kind narrative
    // then: the dead-reference total is zero and the fix hint is omitted
    seedSample(ws.path);

    const captured = await runComments([
      'audit',
      '--project',
      ws.path,
      '--kind',
      'narrative',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ deadReferences: 0, narrative: 1 });
    expect((envelope.data as SampleComment).findings.every((f) => f.kind === 'narrative')).toBe(
      true
    );
    expect(envelope.nextActions.some((line) => line.includes('Fix the citation'))).toBe(false);
  });

  it('when --limit is numeric or invalid, should cap findings only for the numeric value', async () => {
    // given: a project with two findings
    // when: audit runs with --limit 1 and then --limit abc
    // then: numeric limit caps findings while totals stay intact, invalid limit is ignored
    seedSample(ws.path);

    const limited = await runComments(['audit', '--project', ws.path, '--limit', '1', '--json']);
    const ignored = await runComments(['audit', '--project', ws.path, '--limit', 'abc', '--json']);

    const limitedEnvelope = envelopeOf(limited);
    expect((limitedEnvelope.data as SampleComment).findings).toHaveLength(1);
    expect(limitedEnvelope.data).toMatchObject({ deadReferences: 1, narrative: 1 });
    expect((envelopeOf(ignored).data as SampleComment).findings).toHaveLength(2);
  });

  it('when --project is omitted, should scan the current directory', async () => {
    // given: a temp workspace as cwd holding a sample source file
    // when: comments audit runs without --project
    // then: the sample findings are reported for the cwd project
    seedSample(ws.path);

    const captured = await runComments(['audit', '--json']);

    expect(envelopeOf(captured).data).toMatchObject({
      scannedFiles: 1,
      deadReferences: 1,
      narrative: 1
    });
  });
});

describe('(behavior) prune planning and apply', () => {
  it('when prune runs as a dry run, should plan both findings and leave the file untouched', async () => {
    // given: a temp project with two removable comment lines
    // when: comments prune runs without --apply
    // then: the plan is reported, the file is unchanged and a ledger is written
    const abs = seedSample(ws.path);
    const before = readFileSync(abs, 'utf8');

    const captured = await runComments(['prune', '--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('comments.prune');
    expect(envelope.data).toMatchObject({
      planned: 2,
      dropped: 2,
      stripped: 0,
      skipped: 0,
      applied: false,
      touchedFiles: ['src/sample.ts'],
      notWritten: []
    });
    expect(envelope.nextActions).toHaveLength(1);
    expect(envelope.nextActions[0]).toContain('Dry run: nothing was written');
    expect(readFileSync(abs, 'utf8')).toBe(before);
    expect(existsSync(String(envelope.data.ledgerPath))).toBe(true);
  });

  it('when prune is narrowed to one file and kind with --apply, should rewrite only that finding', async () => {
    // given: a sample file and a request to apply only the narrative prune
    // when: comments prune runs with --kind narrative --file src/sample.ts --apply
    // then: the narrative line is removed while the dead reference remains
    const abs = seedSample(ws.path);

    const captured = await runComments([
      'prune',
      '--project',
      ws.path,
      '--kind',
      'narrative',
      '--file',
      'src/sample.ts',
      '--apply',
      '--json'
    ]);

    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ planned: 1, applied: true, skipped: 0 });
    expect(envelope.nextActions[0]).toContain('Ledger:');
    const after = readFileSync(abs, 'utf8');
    expect(after).not.toContain('Slice 2026-01-01-example');
    expect(after).toContain('src/missing-file.ts');
    expect(after).toContain('export const value = 1;');
  });

  it('when a file has mixed line endings, should skip it and report not-written files', async () => {
    // given: a source file mixing CRLF and LF endings with a narrative comment
    // when: comments prune runs with --json
    // then: the file is reported as skipped and not written
    writeAt(ws.path, 'src/mixed.ts', '// Slice 2026-01-01 mixed\r\nexport const m = 1;\n');

    const captured = await runComments(['prune', '--project', ws.path, '--json']);

    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({
      planned: 1,
      skipped: 1,
      notWritten: ['src/mixed.ts'],
      touchedFiles: []
    });
    expect(envelope.nextActions.some((line) => line.includes('1 finding(s) refused'))).toBe(true);
    expect(
      envelope.nextActions.some((line) => line.includes('Files not written: src/mixed.ts'))
    ).toBe(true);
  });

  it('when prune renders without --json in the cwd project, should print data and next actions', async () => {
    // given: a temp workspace as cwd holding a sample file
    // when: comments prune runs without --json and without --project
    // then: stdout holds the data JSON and a next line, with no write performed
    seedSample(ws.path);

    const captured = await runComments(['prune']);

    const text = captured.stdout.join('\n');
    expect(text).toContain('"planned": 2');
    expect(text).toContain('next: Dry run: nothing was written');
  });
});

describe('(a11y) refusals and failure envelopes', () => {
  it('when audit receives an unsupported kind, should refuse with INVALID_KIND', async () => {
    // given: an audit invocation with a bogus --kind value
    // when: comments audit runs in JSON and then in text mode
    // then: both report INVALID_KIND and exit code becomes 1
    const jsonRun = await runComments(['audit', '--project', ws.path, '--kind', 'bogus', '--json']);

    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_KIND');
    expect(envelope.message).toContain('dead-reference, narrative');
    expect(envelope.data).toMatchObject({ provided: 'bogus' });
    expect(process.exitCode).toBe(1);

    const textRun = await runComments(['audit', '--project', ws.path, '--kind', 'bogus']);
    expect(textRun.stderrText()).toContain('INVALID_KIND:');
    expect(textRun.stdout).toEqual([]);
  });

  it('when audit throws, should report COMMENTS_AUDIT_FAILED and exit 1', async () => {
    // given: an auditComments call that throws an Error
    // when: comments audit runs with --json and then without it
    // then: both surface the failure envelope/code and set exit code 1
    control.auditThrows = new Error('boom');

    const jsonRun = await runComments(['audit', '--project', ws.path, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('COMMENTS_AUDIT_FAILED');
    expect(envelope.message).toBe('boom');
    expect(envelope.nextActions).toContain('Check --project points at a repository root.');
    expect(process.exitCode).toBe(1);

    const textRun = await runComments(['audit', '--project', ws.path]);
    expect(textRun.stderrText()).toContain('COMMENTS_AUDIT_FAILED: boom');
    expect(textRun.stdout).toEqual([]);
  });

  it('when prune receives an unsupported kind, should refuse without touching files', async () => {
    // given: a sample file and a prune invocation with a bogus --kind
    // when: comments prune runs with --json and without it
    // then: both report INVALID_KIND, exit code is 1 and the file is unchanged
    const abs = seedSample(ws.path);
    const before = readFileSync(abs, 'utf8');

    const jsonRun = await runComments([
      'prune',
      '--project',
      ws.path,
      '--kind',
      'bogus',
      '--apply',
      '--json'
    ]);
    const envelope = envelopeOf(jsonRun);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_KIND');
    expect(envelope.data).toMatchObject({ provided: 'bogus' });
    expect(process.exitCode).toBe(1);

    const textRun = await runComments(['prune', '--project', ws.path, '--kind', 'bogus']);
    expect(textRun.stderrText()).toContain('INVALID_KIND:');
    expect(readFileSync(abs, 'utf8')).toBe(before);
  });
});
