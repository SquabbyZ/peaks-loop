// tests/unit/cli/commands/memory-rotate-command.test.ts
//
// `runMemoryRotate` — the `peaks memory rotate` handler: mutually exclusive
// dry-run/apply flags, the preview/excluded/tier-D notices, the apply archive
// path, the empty-plan refusal exit code and the failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { runMemoryRotate } from '../../../../src/cli/commands/memory-rotate-command.js';

declareDimensions('tests/unit/cli/commands/memory-rotate-command.test.ts', [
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

type RotateData = {
  apply: boolean;
  candidates: Array<{ name: string; action: string }>;
  archived: string[];
  excluded: Array<{ name: string; reason: string }>;
  refused: boolean;
  refusalReasons: string[];
};

let ws: string;
let savedExitCode: string | number | null | undefined;

function memoryFile(name: string, kind: string, updatedAt: string, extra: string[] = []): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${name} description`,
    'metadata:',
    `  type: ${kind}`,
    `  updatedAt: ${updatedAt}`,
    ...extra,
    '---',
    '',
    `Body for ${name}.`,
    ''
  ].join('\n');
}

function makeRotateProject(name: string): { project: string; memoryDir: string } {
  const project = join(ws, name);
  const memoryDir = join(project, '.peaks', 'memory');
  mkdirSync(memoryDir, { recursive: true });
  mkdirSync(join(project, 'src'), { recursive: true });
  mkdirSync(join(project, 'skills'), { recursive: true });
  return { project, memoryDir };
}

async function runRotate(
  options: Parameters<typeof runMemoryRotate>[1]
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  await runMemoryRotate(io, options);
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'peaks-memory-rotate-cmd-'));
  savedExitCode = process.exitCode;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(ws, { recursive: true, force: true });
});

describe('(behavior) memory rotate flag validation', () => {
  it('when both --dry-run and --apply are passed, should refuse INVALID_MEMORY_ROTATE_FLAGS', async () => {
    // given: a project with an empty memory directory
    // when: runMemoryRotate receives dryRun and apply both true
    // then: the refusal exits 1 and no archive directory is created
    const { project } = makeRotateProject('flags');

    const run = await runRotate({ project, dryRun: true, apply: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.rotate',
      code: 'INVALID_MEMORY_ROTATE_FLAGS',
      message: 'Use either --dry-run or --apply, not both',
      data: {},
      nextActions: [
        'Run without --apply to preview the rotation plan, or pass --apply to archive tier-C candidates'
      ]
    });
    expect(existsSync(join(project, '.peaks', 'memory', 'archived'))).toBe(false);
  });
});

describe('(render) memory rotate notices', () => {
  it('when dry-run plans archive, exclusion and tier-D rows, should emit all three notices', async () => {
    // given: an old lesson candidate, a pinned old memory and an explicit tier-D memory
    // when: runMemoryRotate previews with dryRun true
    // then: the report lists the candidates/exclusions and the next actions name each notice
    const { project, memoryDir } = makeRotateProject('preview');
    writeFileSync(
      join(memoryDir, 'old-lesson.md'),
      memoryFile('old-lesson', 'lesson', '2025-01-01'),
      'utf8'
    );
    writeFileSync(
      join(memoryDir, 'old-pinned.md'),
      memoryFile('old-pinned', 'lesson', '2025-01-01'),
      'utf8'
    );
    writeFileSync(
      join(memoryDir, 'ephemeral.md'),
      memoryFile('ephemeral', 'lesson', '2025-01-01', ['  tier: D']),
      'utf8'
    );
    writeFileSync(join(memoryDir, 'MEMORY.md'), '[old-pinned](old-pinned.md)\n', 'utf8');

    const run = await runRotate({ project, dryRun: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    expect(run.envelope.command).toBe('memory.rotate');
    const data = run.envelope.data as unknown as RotateData;
    expect(data.apply).toBe(false);
    expect(data.candidates.map((entry) => `${entry.name}:${entry.action}`).sort()).toEqual([
      'ephemeral:delete-candidate',
      'old-lesson:archive'
    ]);
    expect(data.archived).toEqual([]);
    expect(data.excluded.map((entry) => entry.name)).toEqual(['old-pinned']);
    expect(run.envelope.nextActions).toEqual([
      'Preview only — re-run with --apply to move the tier-C candidates into archived/.',
      '1 candidate(s) excluded by a safety gate (see `excluded`).',
      '1 tier-D file(s) are delete-candidates only; peaks never deletes them — remove by hand if you are sure.'
    ]);
    expect(existsSync(join(memoryDir, 'old-lesson.md'))).toBe(true);
  });
});

describe('(integration) memory rotate apply archives tier-C files', () => {
  it('when apply is true with one archive candidate, should move it into archived/', async () => {
    // given: an old lesson memory that no source file references
    // when: runMemoryRotate runs with apply true
    // then: the file moves into archived/ and nextActions stays empty
    const { project, memoryDir } = makeRotateProject('apply-ok');
    const source = join(memoryDir, 'old-lesson.md');
    writeFileSync(source, memoryFile('old-lesson', 'lesson', '2025-01-01'), 'utf8');

    const run = await runRotate({ project, apply: true, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as RotateData;
    expect(data.apply).toBe(true);
    expect(data.archived).toEqual([join(memoryDir, 'archived', 'old-lesson.md')]);
    expect(run.envelope.nextActions).toEqual([]);
    expect(existsSync(source)).toBe(false);
    expect(existsSync(join(memoryDir, 'archived', 'old-lesson.md'))).toBe(true);
  });

  it('when apply has an empty plan, should refuse and exit 1', async () => {
    // given: a project whose memory directory has no rotatable candidates
    // when: runMemoryRotate runs with apply true
    // then: the report is marked refused, names the empty plan and exits 1
    const { project } = makeRotateProject('apply-empty');

    const run = await runRotate({ project, apply: true, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope.ok).toBe(true);
    const data = run.envelope.data as unknown as RotateData;
    expect(data.refused).toBe(true);
    expect(data.refusalReasons).toEqual([
      'no rotation candidates; refusing to apply an empty plan'
    ]);
    expect(run.envelope.nextActions).toEqual([
      'Refused to apply: no rotation candidates; refusing to apply an empty plan'
    ]);
  });
});

describe('(behavior) memory rotate failure envelope', () => {
  it('when the project root does not exist, should emit a failure envelope and exit 1', async () => {
    // given: a project path that does not exist on disk
    // when: runMemoryRotate resolves the memory directory
    // then: the failure envelope carries projectRoot and a suggestion, with exit code 1
    const missingProject = join(ws, 'missing-project');

    const run = await runRotate({ project: missingProject, json: true });

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'memory.rotate',
      data: { projectRoot: missingProject },
      nextActions: ['Check that the project has a readable .peaks/memory directory']
    });
    expect(run.envelope.code).toBeTruthy();
    expect(run.envelope.message).toBeTruthy();
  });
});

describe('(a11y) memory rotate human-readable output', () => {
  it('when --json is omitted, should print the report data and preview next action', async () => {
    // given: an old lesson memory that would be archived
    // when: runMemoryRotate previews without json
    // then: stdout carries the report JSON followed by the preview next-action line
    const { project, memoryDir } = makeRotateProject('text');
    writeFileSync(
      join(memoryDir, 'old-lesson.md'),
      memoryFile('old-lesson', 'lesson', '2025-01-01'),
      'utf8'
    );
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();

    await runMemoryRotate(io, { project, dryRun: true });

    expect(typeof process.exitCode === 'number' ? process.exitCode : 0).toBe(0);
    expect(captured.text()).toContain('"apply": false');
    expect(captured.text()).toContain(
      'next: Preview only — re-run with --apply to move the tier-C candidates into archived/.'
    );
  });
});
