// tests/unit/cli/commands/memory-ingest-command.test.ts
//
// `runMemoryIngest` — the `peaks memory ingest` handler: mutually exclusive
// dry-run/apply flags, preview notices for imports, conflicts and unclassified
// files, the apply write path, the default IDE source dir and the failure
// envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';
import { runMemoryIngest } from '../../../../src/cli/commands/memory-ingest-command.js';

declareDimensions('tests/unit/cli/commands/memory-ingest-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type IngestData = {
  apply: boolean;
  sourceExists: boolean;
  imported: Array<{ name: string }>;
  conflicts: Array<{ name: string }>;
  needsClassification: Array<{ name: string }>;
  writtenFiles: string[];
  warnings: string[];
};

let ws: string;
let savedExitCode: string | number | null | undefined;

function validMemory(name: string): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${name} description`,
    'metadata:',
    '  type: project',
    '---',
    '',
    `Body for ${name}.`,
    ''
  ].join('\n');
}

function unclassifiedMemory(name: string): string {
  return ['---', `name: ${name}`, 'description: no kind here', '---', '', 'Body.', ''].join('\n');
}

function makeSourceDir(): string {
  const dir = join(ws, 'ide-memory');
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function runIngest(
  options: Parameters<typeof runMemoryIngest>[1]
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  await runMemoryIngest(io, options);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-memory-ingest-cmd-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(behavior) memory ingest flag validation', () => {
  it('when both --dry-run and --apply are passed, should refuse INVALID_MEMORY_INGEST_FLAGS', async () => {
    // given: a source directory containing one valid memory
    // when: runMemoryIngest receives dryRun and apply both true
    // then: the refusal exits 1 and writes nothing to .peaks/memory
    const sourceDir = makeSourceDir();
    writeFileSync(join(sourceDir, 'valid.md'), validMemory('valid'), 'utf8');
    const project = join(ws, 'project');
    mkdirSync(project, { recursive: true });

    const run = await runIngest({
      project,
      sourceDir,
      dryRun: true,
      apply: true,
      json: true
    });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.ingest',
      code: 'INVALID_MEMORY_INGEST_FLAGS',
      message: 'Use either --dry-run or --apply, not both',
      data: {},
      nextActions: [
        'Run without --apply to preview imports, or pass --apply to write them into .peaks/memory'
      ]
    });
    expect(existsSync(join(project, '.peaks', 'memory', 'valid.md'))).toBe(false);
  });
});

describe('(render) memory ingest preview notices', () => {
  it('when dry-run finds imports, conflicts and unclassified files, should emit all three notices', async () => {
    // given: a source with one valid, one conflicting and one unclassified memory
    // when: runMemoryIngest previews with dryRun true
    // then: the report counts each bucket and the next actions name all three notices
    const sourceDir = makeSourceDir();
    writeFileSync(join(sourceDir, 'fresh.md'), validMemory('fresh'), 'utf8');
    writeFileSync(join(sourceDir, 'conflict.md'), validMemory('conflict'), 'utf8');
    writeFileSync(join(sourceDir, 'loose.md'), unclassifiedMemory('loose'), 'utf8');
    const project = join(ws, 'project');
    const memoryDir = join(project, '.peaks', 'memory');
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(join(memoryDir, 'conflict.md'), 'existing different content', 'utf8');

    const run = await runIngest({ project, sourceDir, dryRun: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('memory.ingest');
    const data = run.envelope.data as unknown as IngestData;
    expect(data.apply).toBe(false);
    expect(data.sourceExists).toBe(true);
    expect(data.imported.map((entry) => entry.name)).toEqual(['fresh']);
    expect(data.conflicts.map((entry) => entry.name)).toEqual(['conflict']);
    expect(data.needsClassification.map((entry) => entry.name)).toEqual(['loose']);
    expect(data.writtenFiles).toEqual([]);
    expect(run.envelope.nextActions).toEqual([
      'Preview only — re-run with --apply to write these memories into .peaks/memory.',
      '1 conflict(s) left both copies in place; resolve them by hand.',
      '1 file(s) could not be classified; add `metadata.type` to the source before re-running.'
    ]);
    expect(existsSync(join(memoryDir, 'fresh.md'))).toBe(false);
  });
});

describe('(integration) memory ingest apply writes normalized files', () => {
  it('when apply is true, should write the normalized memory and omit the preview notice', async () => {
    // given: a source directory with one valid memory and a fresh project root
    // when: runMemoryIngest runs with apply true
    // then: the target file is written, writtenFiles lists it and nextActions is empty
    const sourceDir = makeSourceDir();
    writeFileSync(join(sourceDir, 'fresh.md'), validMemory('fresh'), 'utf8');
    const project = join(ws, 'project');
    mkdirSync(project, { recursive: true });

    const run = await runIngest({ project, sourceDir, apply: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as IngestData;
    expect(data.apply).toBe(true);
    expect(data.imported.map((entry) => entry.name)).toEqual(['fresh']);
    expect(data.writtenFiles).toEqual([join(project, '.peaks', 'memory', 'fresh.md')]);
    expect(run.envelope.nextActions).toEqual([]);
    const written = readFileSync(join(project, '.peaks', 'memory', 'fresh.md'), 'utf8');
    expect(written).toContain('type: project');
    expect(written).toContain('Body for fresh.');
  });
});

describe('(behavior) memory ingest default source dir and failures', () => {
  it('when sourceDir is omitted, should resolve the default IDE dir under home and warn', async () => {
    // given: a fake home with no .claude project memory directory
    // when: runMemoryIngest runs without sourceDir
    // then: the report is a source-missing warning with no next actions
    const fakeHome = join(ws, 'home');
    mkdirSync(fakeHome, { recursive: true });
    withEnv('HOME', fakeHome);
    withEnv('USERPROFILE', fakeHome);
    const project = join(ws, 'project');
    mkdirSync(project, { recursive: true });

    const run = await runIngest({ project, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as IngestData;
    expect(data.sourceExists).toBe(false);
    expect(data.warnings).toHaveLength(1);
    expect(data.warnings[0]).toContain('No IDE-side memory directory at');
    expect(run.envelope.nextActions).toEqual([]);
  });

  it('when the project root does not exist, should emit a failure envelope and exit 1', async () => {
    // given: a project path that does not exist on disk
    // when: runMemoryIngest resolves the project memory directory
    // then: the failure envelope carries projectRoot and the suggestion, with exit code 1
    const missingProject = join(ws, 'missing-project');

    const run = await runIngest({ project: missingProject, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.ingest',
      data: { projectRoot: missingProject },
      nextActions: ['Check the --source-dir path and that .peaks/memory is writable']
    });
    expect(run.envelope.code).toBeTruthy();
    expect(run.envelope.message).toBeTruthy();
  });
});

describe('(a11y) memory ingest human-readable output', () => {
  it('when --json is omitted, should print the report data and preview next action', async () => {
    // given: a source with one valid memory
    // when: runMemoryIngest runs without json
    // then: stdout carries the report JSON followed by the next action line
    const sourceDir = makeSourceDir();
    writeFileSync(join(sourceDir, 'fresh.md'), validMemory('fresh'), 'utf8');
    const project = join(ws, 'project');
    mkdirSync(project, { recursive: true });
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();

    await runMemoryIngest(io, { project, sourceDir });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(0);
    expect(captured.text()).toContain('"apply": false');
    expect(captured.text()).toContain(
      'next: Preview only — re-run with --apply to write these memories into .peaks/memory.'
    );
  });
});
