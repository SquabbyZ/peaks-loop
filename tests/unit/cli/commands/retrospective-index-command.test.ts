// tests/unit/cli/commands/retrospective-index-command.test.ts
//
// `peaks retrospective index`: listing with and without an index, warnings,
// project-root fallback, the `--pick` success path (including the line
// formatter/parser round-trip), the real missing-fzf refusal, and generic
// failure envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  pickError: null as unknown,
  fakePick: false,
  parsedCount: 0,
  lastMeta: null as null | Record<string, unknown>,
  lastFzfBin: undefined as string | undefined,
  lastMulti: undefined as boolean | undefined,
  lastPrompt: undefined as string | undefined,
  lastFormatted: [] as string[],
  outputPath: ''
}));

vi.mock('../../../../src/services/fuzzy-matching/fzf-pick-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/fuzzy-matching/fzf-pick-service.js')
    >();
  const fake = async (options: {
    items: readonly unknown[];
    formatLine: (item: unknown) => string;
    parseLine: (line: string) => unknown | null;
    outputPath: string;
    meta: Record<string, unknown>;
    fzfBin?: string;
    multi?: boolean;
    prompt?: string;
  }): Promise<{ picked: readonly unknown[]; outputPath: string; fzfVersion: string }> => {
    if (control.pickError !== null) throw control.pickError;
    if (!control.fakePick) {
      return actual.pickFromList(options as unknown as Parameters<typeof actual.pickFromList>[0]);
    }
    control.lastMeta = options.meta;
    control.lastFzfBin = options.fzfBin;
    control.lastMulti = options.multi;
    control.lastPrompt = options.prompt;
    control.outputPath = options.outputPath;
    const entries = options.items as Array<{ id: string }>;
    control.lastFormatted = entries.map((entry) => options.formatLine(entry));
    const first = entries[0] as { id: string };
    const parsed = [
      options.parseLine(options.formatLine(first)),
      options.parseLine('missing-id | feature | nope | shipped'),
      options.parseLine(' | empty | nope | shipped'),
      options.parseLine('retro-2')
    ];
    control.parsedCount = parsed.filter((item) => item !== null).length;
    const picked = parsed.filter((item) => item !== null).slice(0, 1);
    return { picked, outputPath: options.outputPath, fzfVersion: '0.50.0' };
  };
  return {
    ...actual,
    pickFromList: fake as unknown as typeof actual.pickFromList
  };
});

import {
  registerRetrospectiveIndexCommand,
  runRetrospectiveIndexAction
} from '../../../../src/cli/commands/retrospective-index-command.js';
import type { RetrospectiveEntry } from '../../../../src/services/retrospective/retrospective-index.js';

declareDimensions('tests/unit/cli/commands/retrospective-index-command.test.ts', [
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
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-retro-index-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.pickError = null;
  control.fakePick = false;
  control.parsedCount = 0;
  control.lastMeta = null;
  control.lastFzfBin = undefined;
  control.lastMulti = undefined;
  control.lastPrompt = undefined;
  control.lastFormatted = [];
  control.outputPath = '';
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.pickError = null;
  control.fakePick = false;
  cleanupTmpWorkspace();
});

function entry(overrides: Partial<RetrospectiveEntry>): RetrospectiveEntry {
  return {
    id: 'retro-1',
    sessionId: 'sess-1',
    type: 'feature',
    title: 'Terminal discovery',
    summary: 'Added cross-terminal discovery.',
    outcome: 'shipped',
    keyDecisions: [],
    lessonsLearned: 1,
    artifactPaths: [],
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

function writeIndex(entries: RetrospectiveEntry[]): void {
  const dir = join(ws.path, '.peaks', 'retrospective');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({ version: 1, updatedAt: '2026-12-20T00:00:00.000Z', entries }),
    'utf8'
  );
}

function defaultEntries(): RetrospectiveEntry[] {
  return [
    entry({ id: 'retro-1' }),
    entry({
      id: 'retro-2',
      sessionId: 'sess-2',
      type: 'bugfix',
      title: 'Terminal lock fix',
      summary: 'Fixed terminal lock bug.',
      outcome: 'blocked',
      updatedAt: '2026-12-19T10:00:00.000Z'
    })
  ];
}

async function runIndex(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerRetrospectiveIndexCommand(program, io);
  await program.parseAsync(['index', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(render) listing branches through the registered command', () => {
  it('when --project is passed, should list the indexed entries sorted by updatedAt', async () => {
    // given: a temp project holding two retrospective entries
    // when: retrospective index runs through Commander with --json
    // then: the envelope is ok with both entries, newest first, and no warnings
    writeIndex(defaultEntries());
    const captured = await runIndex(['--project', ws.path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('retrospective.index');
    expect(envelope.warnings).toEqual([]);
    const data = envelope.data as {
      total: number;
      source: string | null;
      entries: Array<{ id: string }>;
    };
    expect(data.total).toBe(2);
    expect(data.source).toBe('index.json');
    expect(data.entries.map((item) => item.id)).toEqual(['retro-1', 'retro-2']);
    expect('picked' in data).toBe(false);
  });

  it('when the index is missing, should report the migration warning', async () => {
    // given: a temp project with no retrospective index
    // when: retrospective index runs with JSON output
    // then: the warning names the migrate command and the entries list is empty
    const { io, captured } = makeCapturedIo();
    await runRetrospectiveIndexAction(io, { project: ws.path, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.warnings).toHaveLength(1);
    expect(envelope.warnings[0]).toContain('peaks retrospective migrate --apply');
    expect(envelope.data).toMatchObject({ total: 0, source: null, entries: [] });
  });

  it('when --project is omitted, should resolve the index from the cwd', async () => {
    // given: a temp workspace as cwd holding the retrospective index
    // when: retrospective index runs directly without --project
    // then: the entries are loaded from the cwd project
    writeIndex(defaultEntries());
    const { io, captured } = makeCapturedIo();
    await runRetrospectiveIndexAction(io, { json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.total).toBe(2);
  });
});

describe('(behavior) --pick selection and formatter/parser handling', () => {
  it('when --pick selects once, should report the picked entry and output path', async () => {
    // given: an index and a fake fzf returning the first formatted line plus unparseable lines
    // when: retrospective index runs directly with --pick and JSON output
    // then: the picked list keeps only the resolvable entries and the meta round-trips
    writeIndex(defaultEntries());
    control.fakePick = true;
    const { io, captured } = makeCapturedIo();
    await runRetrospectiveIndexAction(io, { pick: true, project: ws.path, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.picked).toEqual([defaultEntries()[0]]);
    expect(envelope.data.fzfVersion).toBe('0.50.0');
    expect(String(envelope.data.pickedOutputPath)).toBe(
      join(resolve(ws.path), '.peaks', 'retrospective', 'picked.json')
    );
    expect(control.lastMeta).toEqual({ totalCandidates: 2, source: 'index.json' });
    expect(control.lastMulti).toBe(true);
    expect(control.lastPrompt).toBe('retrospective> ');
    expect(control.lastFzfBin).toBeUndefined();
    expect(control.lastFormatted).toHaveLength(2);
    expect(control.lastFormatted[0]).toContain('retro-1 | feature | Terminal discovery | shipped');
    expect(control.parsedCount).toBe(2);
  });

  it('when --pick is combined with --fzf-bin through Commander, should forward the binary', async () => {
    // given: an index and a fake fzf plus a custom binary path
    // when: retrospective index runs through Commander with --pick --fzf-bin
    // then: the override reaches the picker and the envelope includes the picked fields
    writeIndex(defaultEntries());
    control.fakePick = true;
    const captured = await runIndex([
      '--project',
      ws.path,
      '--pick',
      '--fzf-bin',
      'custom-fzf',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(control.lastFzfBin).toBe('custom-fzf');
    expect(envelope.data.picked).toHaveLength(1);
    expect(control.parsedCount).toBe(2);
    expect('pickedOutputPath' in envelope.data).toBe(true);
  });
});

describe('(a11y) picker failures and envelope codes', () => {
  it('when the fzf binary is missing, should report FZF_UNAVAILABLE with exit 127', async () => {
    // given: an index and a binary path that does not exist
    // when: retrospective index runs with --pick and --fzf-bin
    // then: the refusal code is FZF_UNAVAILABLE and the exit code is 127
    writeIndex(defaultEntries());
    const missingBin = join(ws.path, 'definitely-no-such-fzf-binary');
    const { io, captured } = makeCapturedIo();
    await runRetrospectiveIndexAction(io, {
      pick: true,
      fzfBin: missingBin,
      project: ws.path,
      json: true
    });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('FZF_UNAVAILABLE');
    expect(envelope.nextActions[0]).toContain('brew install fzf');
    expect(process.exitCode).toBe(127);
  });

  it('when the picker throws a non-fzf error, should report RETROSPECTIVE_INDEX_FAILED with exit 1', async () => {
    // given: an index and pickFromList throwing a plain Error
    // when: retrospective index runs with --pick in JSON and then text mode
    // then: both report the generic failure code and exit 1
    writeIndex(defaultEntries());
    control.pickError = new Error('pick exploded');
    const jsonRun = makeCapturedIo();
    await runRetrospectiveIndexAction(jsonRun.io, {
      pick: true,
      project: ws.path,
      json: true
    });
    const envelope = envelopeOf(jsonRun.captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('RETROSPECTIVE_INDEX_FAILED');
    expect(envelope.message).toBe('pick exploded');
    expect(envelope.nextActions).toEqual([
      'Check the project path and .peaks/retrospective/index.json'
    ]);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    const textRun = makeCapturedIo();
    await runRetrospectiveIndexAction(textRun.io, { pick: true, project: ws.path });
    expect(textRun.captured.stderrText()).toContain('RETROSPECTIVE_INDEX_FAILED: pick exploded');
    expect(textRun.captured.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});
