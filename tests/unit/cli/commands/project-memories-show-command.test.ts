// tests/unit/cli/commands/project-memories-show-command.test.ts
//
// `peaks project memories:show <name>`: compact vs pretty bodies, stale
// threshold handling (default / override / include-stale), missing memory and
// error envelopes against a temp project root.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const staleHook = vi.hoisted(() => ({
  override: null as null | ((options?: { includeStale?: boolean }) => unknown)
}));

vi.mock('../../../../src/shared/stale-policy.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/shared/stale-policy.js')>();
  return {
    ...actual,
    applyStalePolicy: ((entries: unknown[], options?: { includeStale?: boolean }) => {
      if (staleHook.override !== null) return staleHook.override(options);
      return actual.applyStalePolicy(entries as never, options as never);
    }) as typeof actual.applyStalePolicy
  };
});

import { registerProjectMemoriesShowCommand } from '../../../../src/cli/commands/project-memories-show-command.js';

declareDimensions('tests/unit/cli/commands/project-memories-show-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const DAY_MS = 86_400_000;
const MEMORY_BODY = ['# Alpha Title', '', 'alpha line one', '', '', '', 'alpha line two'].join(
  '\n'
);

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-memories-show-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  staleHook.override = null;
  cleanupTmpWorkspace();
});

function memoryContent(name: string): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${name} title`,
    'kind: lesson',
    '---',
    '',
    MEMORY_BODY,
    ''
  ].join('\n');
}

function writeMemory(name: string, ageDays = 0): string {
  const memoryDir = join(ws.path, '.peaks', 'memory');
  mkdirSync(memoryDir, { recursive: true });
  const filePath = join(memoryDir, `${name}.md`);
  writeFileSync(filePath, memoryContent(name), 'utf8');
  if (ageDays > 0) {
    const old = new Date(Date.now() - ageDays * DAY_MS - 60_000);
    utimesSync(filePath, old, old);
  }
  return filePath;
}

type ShowEnvelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: {
    name: string;
    title: string;
    kind: string;
    sourcePath: string;
    updatedAt: string;
    ageDays: number;
    stale: boolean;
    body: string;
    format: 'compact' | 'pretty';
    bodyBytes: number;
  };
  nextActions?: string[];
};

async function runShow(
  name: string,
  args: readonly string[] = []
): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: ShowEnvelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerProjectMemoriesShowCommand(program, io);
  await program.parseAsync(['memories:show', name, '--project', ws.path, ...args], {
    from: 'user'
  });
  const text = captured.stdout.join('\n');
  let envelope: ShowEnvelope = { ok: false, command: '' };
  const start = text.indexOf('{');
  if (start >= 0) {
    try {
      envelope = JSON.parse(text.slice(start)) as ShowEnvelope;
    } catch {
      envelope = { ok: false, command: '' };
    }
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('Scenario: behavior — memory lookup, compact and pretty bodies', () => {
  it('when a fresh memory is requested with --json, should return the compact body and metadata', async () => {
    // given: a fresh memory file with a stretch of blank lines in its body
    // when: memories:show runs with --json
    // then: the envelope reports compact format and a compressed body
    writeMemory('alpha');
    const { exitCode, envelope } = await runShow('alpha', ['--json']);
    expect(exitCode).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('project.memories:show');
    expect(envelope.data).toMatchObject({
      name: 'alpha',
      title: 'alpha title',
      kind: 'lesson',
      stale: false,
      ageDays: 0,
      format: 'compact'
    });
    expect(envelope.data?.body).not.toContain('\n\n\n\n');
    expect(envelope.data?.bodyBytes).toBe(Buffer.byteLength(envelope.data?.body ?? '', 'utf8'));
    expect(envelope.data?.sourcePath.endsWith('alpha.md')).toBe(true);
  });

  it('when --pretty is passed, should return the on-disk body verbatim', async () => {
    // given: a fresh memory whose body carries a four-newline run
    // when: memories:show runs with --pretty --json
    // then: format is pretty and the body preserves the original blank run
    writeMemory('alpha');
    const { envelope } = await runShow('alpha', ['--pretty', '--json']);
    expect(envelope.data?.format).toBe('pretty');
    expect(envelope.data?.body).toBe(MEMORY_BODY);
    expect(envelope.data?.body).toContain('\n\n\n\n');
  });
});

describe('Scenario: behavior — stale policy', () => {
  it('when a memory is older than 30 days, should refuse with MEMORY_STALE and the age', async () => {
    // given: a memory modified 45 days ago
    // when: memories:show runs with the default threshold
    // then: it fails with MEMORY_STALE naming the age and threshold
    writeMemory('stale-one', 45);
    const { exitCode, envelope } = await runShow('stale-one', ['--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'MEMORY_STALE',
      data: { name: 'stale-one', thresholdDays: 30 }
    });
    expect((envelope.data as unknown as { ageDays: number }).ageDays).toBeGreaterThanOrEqual(44);
    expect(envelope.message).toContain('is stale');
  });

  it('when --include-stale is passed, should return the stale memory with stale true', async () => {
    // given: a memory modified 45 days ago
    // when: memories:show runs with --include-stale --json
    // then: the memory is returned and flagged stale with its age
    writeMemory('stale-one', 45);
    const { exitCode, envelope } = await runShow('stale-one', ['--include-stale', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ name: 'stale-one', stale: true, format: 'compact' });
    expect(envelope.data?.ageDays).toBeGreaterThanOrEqual(44);
  });

  it('when --stale-days raises the threshold above the age, should treat the memory as fresh', async () => {
    // given: a memory modified 45 days ago and --stale-days 60
    // when: memories:show runs with --json
    // then: the memory is returned with stale false and its age preserved
    writeMemory('stale-one', 45);
    const { exitCode, envelope } = await runShow('stale-one', ['--stale-days', '60', '--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ name: 'stale-one', stale: false });
    expect(envelope.data?.ageDays).toBeGreaterThanOrEqual(44);
  });

  it('when --stale-days is zero or non-numeric, should fall back to the 30-day default', async () => {
    // given: a 45-day-old memory and invalid stale thresholds
    // when: memories:show runs with --stale-days 0 and --stale-days abc
    // then: both refuse with thresholdDays 30
    writeMemory('stale-one', 45);
    const zero = await runShow('stale-one', ['--stale-days', '0', '--json']);
    expect(zero.envelope.code).toBe('MEMORY_STALE');
    expect((zero.envelope.data as unknown as { thresholdDays: number }).thresholdDays).toBe(30);
    process.exitCode = 0;
    const nan = await runShow('stale-one', ['--stale-days', 'abc', '--json']);
    expect(nan.envelope.code).toBe('MEMORY_STALE');
    expect((nan.envelope.data as unknown as { thresholdDays: number }).thresholdDays).toBe(30);
  });

  it('when the stale policy returns no entries with a zero drop count, should report ageDays 0', async () => {
    // given: a policy result with no entries and droppedCount 0
    // when: memories:show runs with --json
    // then: the stale refusal reports ageDays 0 defensively
    writeMemory('alpha');
    staleHook.override = () => ({ entries: [], droppedCount: 0, totalCount: 1 });
    const { exitCode, envelope } = await runShow('alpha', ['--json']);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('MEMORY_STALE');
    expect((envelope.data as unknown as { ageDays: number }).ageDays).toBe(0);
  });

  it('when the stale policy drops an entry without exposing it with includeStale, should fall back to ageDays 0', async () => {
    // given: a policy that drops one entry and later returns a hole for includeStale
    // when: memories:show runs with --json
    // then: the refusal reports ageDays 0 instead of throwing
    writeMemory('alpha');
    staleHook.override = (options) =>
      options?.includeStale === true
        ? { entries: [undefined], droppedCount: 0, totalCount: 1 }
        : { entries: [], droppedCount: 1, totalCount: 1 };
    const { exitCode, envelope } = await runShow('alpha', ['--json']);
    expect(exitCode).toBe(1);
    expect(envelope.code).toBe('MEMORY_STALE');
    expect((envelope.data as unknown as { ageDays: number }).ageDays).toBe(0);
  });

  it('when the policy returns an undefined entry, should fall back to ageDays 0 and stale false', async () => {
    // given: a policy result whose first entry slot is undefined
    // when: memories:show runs with --json
    // then: the payload defensively reports ageDays 0 and stale false
    writeMemory('alpha');
    staleHook.override = () => ({ entries: [undefined], droppedCount: 0, totalCount: 1 });
    const { exitCode, envelope } = await runShow('alpha', ['--json']);
    expect(exitCode).toBe(0);
    expect(envelope.data).toMatchObject({ ageDays: 0, stale: false });
  });
});

describe('Scenario: render — plain output', () => {
  it('when --json is omitted, should print the data object to stdout with no stderr', async () => {
    // given: a fresh memory
    // when: memories:show runs without --json
    // then: stdout carries the JSON data and stderr is empty
    writeMemory('alpha');
    const { stdout, stderr, exitCode } = await runShow('alpha');
    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout.join('\n')).toContain('"name": "alpha"');
    expect(stdout.join('\n')).toContain('"format": "compact"');
  });
});

describe('Scenario: a11y — missing memory and failure envelopes', () => {
  it('when the memory name is unknown, should fail MEMORY_NOT_FOUND with exit 1', async () => {
    // given: an empty project memory store
    // when: memories:show requests a missing name with --json
    // then: it returns MEMORY_NOT_FOUND naming the memory and project root
    const { exitCode, envelope } = await runShow('ghost', ['--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'MEMORY_NOT_FOUND',
      data: { name: 'ghost', projectRoot: ws.path }
    });
  });

  it('when a missing memory is requested without --json, should report the failure on stderr', async () => {
    // given: an empty project memory store
    // when: memories:show requests a missing name without --json
    // then: stderr names MEMORY_NOT_FOUND and its next action
    const { stdout, stderr, exitCode } = await runShow('ghost');
    expect(exitCode).toBe(1);
    expect(stdout).toEqual([]);
    expect(stderr.join('\n')).toContain('MEMORY_NOT_FOUND');
    expect(stderr.join('\n')).toContain('- Run `peaks project memories --json`');
  });

  it('when reading the memory store throws, should catch and report PROJECT_MEMORY_SHOW_FAILED', async () => {
    // given: `.peaks/memory` is a regular file so directory scanning fails
    // when: memories:show runs with --json
    // then: the failure envelope is PROJECT_MEMORY_SHOW_FAILED and exit code is 1
    mkdirSync(join(ws.path, '.peaks'), { recursive: true });
    writeFileSync(join(ws.path, '.peaks', 'memory'), 'not a directory', 'utf8');
    const { exitCode, envelope } = await runShow('alpha', ['--json']);
    expect(exitCode).toBe(1);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'PROJECT_MEMORY_SHOW_FAILED',
      data: { name: 'alpha', projectRoot: ws.path }
    });
    expect(envelope.message).toBeTruthy();
  });
});
