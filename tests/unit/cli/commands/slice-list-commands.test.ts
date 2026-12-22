// tests/unit/cli/commands/slice-list-commands.test.ts
//
// `peaks slice ls` through the registered Commander tree: decomposition
// listing, picked-file merging, stale threshold, filters, pagination and
// table rendering, against temp project roots.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

import { registerSliceListCommand } from '../../../../src/cli/commands/slice-list-commands.js';

declareDimensions('tests/unit/cli/commands/slice-list-commands.test.ts', [
  'behavior',
  'integration',
  'render',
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

type DecompositionRow = {
  rid: string;
  decompositionPath: string;
  pickedPath: string | null;
  mtime: string;
  sizeBytes: number;
  isStale: boolean;
};

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-ls-'));
  roots.push(root);
  return root;
}

function decompositionDir(root: string): string {
  return join(root, '.peaks', 'sc', 'slice-decomposition');
}

function writeEntry(root: string, name: string, ageDays: number, body = '{}'): string {
  const dir = decompositionDir(root);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, body, 'utf8');
  const when = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000);
  utimesSync(file, when, when);
  return file;
}

function makeFixture(): string {
  const root = makeRoot();
  writeEntry(root, 'picked-rid.json', 1, JSON.stringify({ rid: 'picked-rid' }));
  writeEntry(root, 'picked-rid-picked.json', 1, JSON.stringify({ picked: true }));
  writeEntry(root, 'fresh.json', 5, JSON.stringify({ rid: 'fresh', units: [1, 2] }));
  writeEntry(root, 'orphan-picked-rid-picked.json', 45, JSON.stringify({ picked: true }));
  writeEntry(root, 'notes.txt', 1, 'stray non-json');
  return root;
}

async function runSliceLs(
  args: readonly string[],
  options: { readonly json?: boolean } = { json: true }
): Promise<{
  stdout: string;
  stderr: string;
  rawStdout: string;
  exitCode: number;
  envelope: Envelope;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const slice = program.command('slice');
  registerSliceListCommand(slice, io);
  const rawChunks: string[] = [];
  const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    rawChunks.push(String(chunk));
    return true;
  }) as unknown as typeof process.stdout.write);
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  try {
    await program.parseAsync(['slice', 'ls', ...args], { from: 'user' });
  } finally {
    writeSpy.mockRestore();
  }
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  process.exitCode = previousExitCode;
  const stdout = captured.text();
  const parsed = JSON.parse(captured.stdout[captured.stdout.length - 1] ?? '{}') as Envelope;
  void options;
  return {
    stdout,
    stderr: captured.stderrText(),
    rawStdout: rawChunks.join(''),
    exitCode,
    envelope: parsed
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('(behavior) slice ls listing and filters', () => {
  it('when the decomposition directory is missing, should report an empty listing', async () => {
    // given: a temp project root without .peaks/sc/slice-decomposition
    // when: slice ls runs with --json
    // then: the envelope succeeds with zero scanned rows and exit 0
    const root = makeRoot();
    const result = await runSliceLs(['--project', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({ ok: true, command: 'slice.ls' });
    expect(result.envelope.data).toEqual({
      rids: [],
      truncated: false,
      totalBeforeFilter: 0,
      totalScanned: 0
    });
    expect(result.envelope.nextActions).toEqual([]);
  });

  it('when artifacts exist, should merge picked files and sort by mtime descending', async () => {
    // given: a fixture with a picked base, a plain base, and a picked-only orphan
    // when: slice ls runs with --json
    // then: rows are newest first with picked paths, sizes and stale flags resolved
    const result = await runSliceLs(['--project', makeFixture(), '--json']);
    expect(result.exitCode).toBe(0);
    const rows = result.envelope.data['rids'] as DecompositionRow[];
    expect(rows.map((row) => row.rid)).toEqual(['picked-rid', 'fresh', 'orphan-picked-rid']);
    const picked = rows[0];
    expect(picked?.pickedPath).toContain('picked-rid-picked.json');
    expect(picked?.decompositionPath).toContain('picked-rid.json');
    expect(picked?.sizeBytes).toBeGreaterThan(0);
    expect(picked?.isStale).toBe(false);
    const fresh = rows[1];
    expect(fresh?.pickedPath).toBeNull();
    expect(fresh?.isStale).toBe(false);
    const orphan = rows[2];
    expect(orphan?.decompositionPath).toBe('');
    expect(orphan?.pickedPath).toContain('orphan-picked-rid-picked.json');
    expect(orphan?.sizeBytes).toBe(0);
    expect(orphan?.isStale).toBe(true);
    expect(result.envelope.data['totalScanned']).toBe(3);
    expect(result.envelope.data['totalBeforeFilter']).toBe(3);
    expect(result.envelope.nextActions).toEqual([
      'Some entries are stale (>30d). Use `peaks slice cleanup` to remove them.'
    ]);
  });

  it('when --stale-only is passed, should keep only stale rows', async () => {
    // given: a fixture with fresh and 45-day-old entries
    // when: slice ls runs with --stale-only and --json
    // then: only the stale orphan remains and counts reflect the filter
    const result = await runSliceLs(['--project', makeFixture(), '--stale-only', '--json']);
    const rows = result.envelope.data['rids'] as DecompositionRow[];
    expect(rows.map((row) => row.rid)).toEqual(['orphan-picked-rid']);
    expect(result.envelope.data['totalBeforeFilter']).toBe(1);
    expect(result.envelope.data['totalScanned']).toBe(3);
  });

  it('when --rid is passed, should match a case-insensitive substring', async () => {
    // given: a fixture with mixed-case rid names
    // when: slice ls runs with --rid PICKED and --json
    // then: only the rid containing the substring is returned
    const result = await runSliceLs(['--project', makeFixture(), '--rid', 'PICKED', '--json']);
    const rows = result.envelope.data['rids'] as DecompositionRow[];
    expect(rows.map((row) => row.rid)).toEqual(['picked-rid', 'orphan-picked-rid']);
  });

  it('when both --rid and --stale-only are passed, should apply both filters', async () => {
    // given: the main fixture
    // when: slice ls filters by rid fresh and stale-only together
    // then: no row satisfies both filters
    const result = await runSliceLs([
      '--project',
      makeFixture(),
      '--rid',
      'fresh',
      '--stale-only',
      '--json'
    ]);
    expect(result.envelope.data['rids']).toEqual([]);
    expect(result.envelope.data['totalBeforeFilter']).toBe(0);
  });

  it('when rows exceed --limit, should truncate and explain how to see more', async () => {
    // given: three rows and --limit 1
    // when: slice ls runs with --json
    // then: one row is returned with truncated true and a truncation next action
    const result = await runSliceLs(['--project', makeFixture(), '--limit', '1', '--json']);
    expect((result.envelope.data['rids'] as DecompositionRow[]).length).toBe(1);
    expect(result.envelope.data['truncated']).toBe(true);
    expect(result.envelope.data['totalBeforeFilter']).toBe(3);
    expect(result.envelope.nextActions).toEqual([
      'Result truncated to 1 rows; pass --limit <n> to see more.'
    ]);
  });

  it('when --limit is zero or negative, should clamp the page size to one', async () => {
    // given: three rows and a zero limit
    // when: slice ls runs with --limit 0
    // then: one row is still returned and reported as truncated to one
    const result = await runSliceLs(['--project', makeFixture(), '--limit', '0', '--json']);
    expect((result.envelope.data['rids'] as DecompositionRow[]).length).toBe(1);
    expect(result.envelope.data['truncated']).toBe(true);
    expect(result.envelope.nextActions[0]).toBe(
      'Result truncated to 1 rows; pass --limit <n> to see more.'
    );
  });

  it('when --limit exceeds the maximum, should cap without truncating a small directory', async () => {
    // given: three rows and --limit 9999
    // when: slice ls runs with --json
    // then: all rows are returned and truncated stays false
    const result = await runSliceLs(['--project', makeFixture(), '--limit', '9999', '--json']);
    expect((result.envelope.data['rids'] as DecompositionRow[]).length).toBe(3);
    expect(result.envelope.data['truncated']).toBe(false);
  });
});

describe('(integration) filesystem edge cases', () => {
  it('when two rows share the same mtime, should keep both rows', async () => {
    // given: two decomposition files written with identical mtimes
    // when: slice ls runs with --json
    // then: the equal-mtime sort branch keeps both rows
    const root = makeRoot();
    writeEntry(root, 'same-a.json', 10);
    writeEntry(root, 'same-b.json', 10);
    const result = await runSliceLs(['--project', root, '--json']);
    const rids = (result.envelope.data['rids'] as DecompositionRow[]).map((row) => row.rid).sort();
    expect(rids).toEqual(['same-a', 'same-b']);
  });

  it('when the decomposition path is a file instead of a directory, should fail with SLICE_LS_FAILED', async () => {
    // given: .peaks/sc/slice-decomposition exists as a regular file
    // when: slice ls runs with --json
    // then: the envelope fails with SLICE_LS_FAILED and exit code 1
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', 'sc'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'sc', 'slice-decomposition'), 'not a dir', 'utf8');
    const result = await runSliceLs(['--project', root, '--json']);
    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      command: 'slice.ls',
      code: 'SLICE_LS_FAILED'
    });
    expect(result.envelope.data).toEqual({ projectRoot: root });
  });
});

describe('(render) table output', () => {
  it('when table mode runs on populated rows, should print headers, row flags and separator', async () => {
    // given: the main fixture with picked, fresh and orphan stale rows
    // when: slice ls runs without --json
    // then: the plaintext table shows YES/NO flags and stale markers
    const result = await runSliceLs(['--project', makeFixture()], { json: false });
    expect(result.exitCode).toBe(0);
    const lines = result.rawStdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^RID\s+MTIME\s+SIZE\s+PICKEDSTALE$/);
    expect(lines[1]).toBe('-'.repeat(76));
    const pickedRow = lines.find((line) => line.startsWith('picked-rid'));
    expect(pickedRow).toContain('yes   no');
    const freshRow = lines.find((line) => line.startsWith('fresh'));
    expect(freshRow).toContain('no    no');
    const orphanRow = lines.find((line) => line.startsWith('orphan-picked-rid'));
    expect(orphanRow).toContain('yes   yes');
  });

  it('when table mode is truncated, should print the remaining-count hint', async () => {
    // given: three rows and --limit 1 in table mode
    // when: slice ls runs without --json
    // then: the table ends with the more-rows hint
    const result = await runSliceLs(['--project', makeFixture(), '--limit', '1'], { json: false });
    expect(result.rawStdout).toContain('... (2 more, --limit to see more)');
  });

  it('when table mode finds no entries, should print the empty marker', async () => {
    // given: an existing but empty slice-decomposition directory
    // when: slice ls runs without --json
    // then: the table announces that no decompositions were found
    const root = makeRoot();
    mkdirSync(decompositionDir(root), { recursive: true });
    const result = await runSliceLs(['--project', root], { json: false });
    expect(result.rawStdout).toContain('(no slice decompositions found)');
  });
});

describe('(a11y) human-facing failure output', () => {
  it('when the listing fails without --json, should print the failure code on stderr', async () => {
    // given: a decomposition path that is a regular file
    // when: slice ls runs without --json
    // then: stderr carries SLICE_LS_FAILED and the process exits 1
    const root = makeRoot();
    mkdirSync(join(root, '.peaks', 'sc'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'sc', 'slice-decomposition'), 'not a dir', 'utf8');
    const result = await runSliceLs(['--project', root], { json: false });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('SLICE_LS_FAILED:');
    expect(result.stderr).toContain('Verify the project path is a peaks repo');
  });
});
